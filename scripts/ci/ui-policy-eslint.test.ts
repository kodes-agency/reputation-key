import { beforeAll, describe, expect, it } from 'vitest'
import { createFixtureBatch, LINT_BATCH_TIMEOUT_MS } from '../oxlint-fixtures.mjs'

// Exercise the real config (oxlint.config.ts, through Oxlint), including each rule's
// scope and primitive exceptions.
const component = 'src/components/layout/policy-fixture.tsx'
const route = 'src/routes/_authenticated/policy-fixture.tsx'

// Every fixture goes to Oxlint in one run (an Oxlint run costs about half a
// second). `fixture` queues one while the file is collected, at a numbered
// sibling of the path when an earlier fixture holds it, and returns its place;
// the run is the first `beforeAll`.
const batch = createFixtureBatch()
const fixture = (code: string, filePath = component) => batch.queueFresh(filePath, code)

beforeAll(() => {
  batch.lint()
}, LINT_BATCH_TIMEOUT_MS)

// diagnostics throws when the batch was not linted, and the helper throws when
// a fixture was not linted or did not parse, so an empty list means the file
// was linted and no UI rule fired.
function violations(place: number) {
  return batch
    .diagnostics(place)
    .map(({ ruleId }) => ruleId)
    .filter((ruleId) => ruleId.startsWith('ui-pattern/'))
}

// Tailwind reads test sources too; constructing forbidden classes keeps the
// planted violations out of the application's generated stylesheet.
const smallHeight = ['h', '6'].join('-')
const palette = ['text', 'red', '500'].join('-')
const importantInk = ['text', 'negative'].join('-')

describe('retained UI lint policies', () => {
  it.each(
    [component, route].map(
      (filePath) =>
        [
          filePath,
          fixture('<button type="button">Save</button>', filePath),
          fixture('<Button>Save</Button>', filePath),
        ] as const,
    ),
  )('rejects a raw action in %s', (_filePath, raw, primitive) => {
    expect(violations(raw)).toEqual(['ui-pattern/raw-button'])
    expect(violations(primitive)).toEqual([])
  })

  it.each(
    [
      'src/contexts/identity/feedback/ui/beta-feedback-choice.tsx',
      'src/contexts/portal/look/ui/focal-point-picker.tsx',
    ].map(
      (filePath) =>
        [filePath, fixture('<button type="button">Save</button>', filePath)] as const,
    ),
  )(
    'still rejects an ordinary raw action beside a bespoke picker in %s',
    (_filePath, raw) => {
      expect(violations(raw)).toEqual(['ui-pattern/raw-button'])
    },
  )

  it.each(
    ['picker-tile', 'picker-handle'].map(
      (slot) => [slot, fixture(`<button data-slot="${slot}" />`)] as const,
    ),
  )('rejects a copied %s exception marker outside its named file', (_slot, copied) => {
    expect(violations(copied)).toEqual(['ui-pattern/raw-button'])
  })

  it.each(
    [
      'Button',
      'IconButton',
      'SubmitButton',
      'Input',
      'SelectTrigger',
      'DropdownMenuItem',
      'RowActionsItem',
      'ConfirmationTrigger',
    ].map(
      (name) =>
        [
          name,
          fixture(`<${name} className="md:${smallHeight}" />`),
          fixture(`<${name} size="sm" />`),
        ] as const,
    ),
  )('rejects a caller overriding %s control size', (_name, overridden, sized) => {
    expect(violations(overridden)).toEqual(['ui-pattern/control-size'])
    expect(violations(sized)).toEqual([])
  })

  it.each(
    [component, route].map(
      (filePath) =>
        [
          filePath,
          fixture(`const tone = "dark:${palette}/80"`, filePath),
          fixture('const tone = "text-negative"', filePath),
        ] as const,
    ),
  )('rejects a palette colour in %s', (_filePath, coloured, semantic) => {
    expect(violations(coloured)).toEqual(['ui-pattern/palette-colour'])
    expect(violations(semantic)).toEqual([])
  })

  const templateColour = fixture(`const tone = \`hover:${palette}\``)
  it('also rejects a palette colour in a template', () => {
    expect(violations(templateColour)).toEqual(['ui-pattern/palette-colour'])
  })

  it.each(
    [`!${importantInk}`, `${importantInk}!`].map(
      (ink) =>
        [
          ink,
          fixture(`<a className="${ink}">Open</a>`),
          fixture('<a className="text-negative">Open</a>'),
        ] as const,
    ),
  )('rejects important text ink: %s', (_ink, important, plain) => {
    expect(violations(important)).toEqual(['ui-pattern/important-ink'])
    expect(violations(plain)).toEqual([])
  })

  const templateInk = fixture(`const ink = \`md:!${importantInk}\``)
  it('rejects important text ink in a template', () => {
    expect(violations(templateInk)).toEqual(['ui-pattern/important-ink'])
  })

  const unavailableRedirect = fixture("throw redirect({ to: '/unavailable' })", route)
  const unavailableNotice = fixture("throw routeNotice({ title: 'Unavailable' })", route)
  it('rejects a page redirecting to the account-without-workspace state', () => {
    expect(violations(unavailableRedirect)).toEqual(['ui-pattern/unavailable-redirect'])
    expect(violations(unavailableNotice)).toEqual([])
  })

  const roleUnavailable = fixture(
    "if (!can(role, 'goal.read')) throw roleUnavailable('Goals', '/properties')",
    route,
  )
  it.each(
    [
      "if (!can(role, 'goal.read')) throw redirect({ to: '/properties' })",
      "if (!can(role, 'goal.read')) { throw redirect({ to: '/properties' }) }",
    ].map((code) => [code, fixture(code, route)] as const),
  )('rejects a silent role-denial redirect: %s', (_code, denial) => {
    expect(violations(denial)).toEqual(['ui-pattern/role-denial-redirect'])
    expect(violations(roleUnavailable)).toEqual([])
  })

  const navigation = fixture("if (!id) throw redirect({ to: '/properties' })", route)
  it('preserves a non-permission navigation redirect', () => {
    expect(violations(navigation)).toEqual([])
  })

  it.each(
    ['src/routes/_authenticated.tsx', 'src/routes/unavailable.tsx'].map(
      (filePath) =>
        [filePath, fixture("throw redirect({ to: '/unavailable' })", filePath)] as const,
    ),
  )('preserves the workspace-entry redirect in %s', (_filePath, entry) => {
    expect(violations(entry)).toEqual([])
  })

  const primitives = fixture(
    `<><button /><Button className="${smallHeight}" /></>`,
    'src/components/ui/button.tsx',
  )
  it('leaves control construction to shared primitives', () => {
    expect(violations(primitives)).toEqual([])
  })

  it.each(
    [
      'src/components/features/guest/policy-fixture.tsx',
      'src/contexts/guest/page/ui/public-portal/policy-fixture.tsx',
    ].map((file) => [file, fixture(`<button className="${palette}" />`, file)] as const),
  )(
    'preserves the guest renderer colour and raw-button exceptions in %s',
    (_file, renderer) => {
      expect(violations(renderer)).toEqual([])
    },
  )

  it.each(
    [
      'src/contexts/guest/page/ui/contact-request.tsx',
      'src/contexts/portal/workspace/ui/policy-fixture.tsx',
    ].map((file) => [file, fixture(`<button className="${palette}" />`, file)] as const),
  )(
    'holds Guest page code outside the renderer and other screens to them in %s',
    (_file, screen) => {
      expect(violations(screen)).toEqual([
        'ui-pattern/raw-button',
        'ui-pattern/palette-colour',
      ])
    },
  )

  const composite = fixture('<button />', 'src/components/ui/chart-frame.tsx')
  it('holds a shared composite beside the primitives to the raw-button rule', () => {
    expect(violations(composite)).toEqual(['ui-pattern/raw-button'])
  })

  const menuGlyph = fixture(
    `const ink = "!${importantInk}"`,
    'src/components/ui/dropdown-menu.tsx',
  )
  it('preserves the destructive menu glyph ink exception', () => {
    expect(violations(menuGlyph)).toEqual([])
  })

  it.each(
    [
      'src/components/layout/policy-fixture.test.tsx',
      'src/components/layout/policy-fixture.stories.tsx',
      'src/components/layout/__fixtures__/policy-fixture.tsx',
      'src/components/layout/policy-fixtures.tsx',
    ].map(
      (filePath) =>
        [
          filePath,
          fixture(`<button className="${palette} !${importantInk}" />`, filePath),
        ] as const,
    ),
  )('does not treat %s as product UI', (_filePath, support) => {
    expect(violations(support)).toEqual([])
  })
})
