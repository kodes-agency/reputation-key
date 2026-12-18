import { describe, expect, it } from 'vitest'
import { lintSource } from '../oxlint-fixtures.mjs'

// Exercise the real config (oxlint.config.ts, through Oxlint), including each rule's
// scope and primitive exceptions.
const component = 'src/components/layout/policy-fixture.tsx'
const route = 'src/routes/_authenticated/policy-fixture.tsx'

// lintSource throws when the fixture was not linted or did not parse, so an
// empty list means the file was linted and no UI rule fired.
function violations(code: string, filePath = component) {
  return lintSource(filePath, code)
    .map(({ ruleId }) => ruleId)
    .filter((ruleId) => ruleId.startsWith('ui-pattern/'))
}

// Tailwind reads test sources too; constructing forbidden classes keeps the
// planted violations out of the application's generated stylesheet.
const smallHeight = ['h', '6'].join('-')
const palette = ['text', 'red', '500'].join('-')
const importantInk = ['text', 'negative'].join('-')

describe('retained UI lint policies', () => {
  it.each([component, route])('rejects a raw action in %s', (filePath) => {
    expect(violations('<button type="button">Save</button>', filePath)).toEqual([
      'ui-pattern/raw-button',
    ])
    expect(violations('<Button>Save</Button>', filePath)).toEqual([])
  })

  it.each([
    'src/contexts/identity/feedback/ui/beta-feedback-choice.tsx',
    'src/contexts/portal/look/ui/focal-point-picker.tsx',
  ])('still rejects an ordinary raw action beside a bespoke picker in %s', (filePath) => {
    expect(violations('<button type="button">Save</button>', filePath)).toEqual([
      'ui-pattern/raw-button',
    ])
  })

  it.each(['picker-tile', 'picker-handle'])(
    'rejects a copied %s exception marker outside its named file',
    (slot) => {
      expect(violations(`<button data-slot="${slot}" />`)).toEqual([
        'ui-pattern/raw-button',
      ])
    },
  )

  it.each([
    'Button',
    'IconButton',
    'SubmitButton',
    'Input',
    'SelectTrigger',
    'DropdownMenuItem',
    'RowActionsItem',
    'ConfirmationTrigger',
  ])('rejects a caller overriding %s control size', (name) => {
    expect(violations(`<${name} className="md:${smallHeight}" />`)).toEqual([
      'ui-pattern/control-size',
    ])
    expect(violations(`<${name} size="sm" />`)).toEqual([])
  })

  it.each([component, route])('rejects a palette colour in %s', (filePath) => {
    expect(violations(`const tone = "dark:${palette}/80"`, filePath)).toEqual([
      'ui-pattern/palette-colour',
    ])
    expect(violations('const tone = "text-negative"', filePath)).toEqual([])
  })

  it('also rejects a palette colour in a template', () => {
    expect(violations(`const tone = \`hover:${palette}\``)).toEqual([
      'ui-pattern/palette-colour',
    ])
  })

  it.each([`!${importantInk}`, `${importantInk}!`])(
    'rejects important text ink: %s',
    (ink) => {
      expect(violations(`<a className="${ink}">Open</a>`)).toEqual([
        'ui-pattern/important-ink',
      ])
      expect(violations('<a className="text-negative">Open</a>')).toEqual([])
    },
  )

  it('rejects important text ink in a template', () => {
    expect(violations(`const ink = \`md:!${importantInk}\``)).toEqual([
      'ui-pattern/important-ink',
    ])
  })

  it('rejects a page redirecting to the account-without-workspace state', () => {
    expect(violations("throw redirect({ to: '/unavailable' })", route)).toEqual([
      'ui-pattern/unavailable-redirect',
    ])
    expect(violations("throw routeNotice({ title: 'Unavailable' })", route)).toEqual([])
  })

  it.each([
    "if (!can(role, 'goal.read')) throw redirect({ to: '/properties' })",
    "if (!can(role, 'goal.read')) { throw redirect({ to: '/properties' }) }",
  ])('rejects a silent role-denial redirect: %s', (code) => {
    expect(violations(code, route)).toEqual(['ui-pattern/role-denial-redirect'])
    expect(
      violations(
        "if (!can(role, 'goal.read')) throw roleUnavailable('Goals', '/properties')",
        route,
      ),
    ).toEqual([])
  })

  it('preserves a non-permission navigation redirect', () => {
    expect(violations("if (!id) throw redirect({ to: '/properties' })", route)).toEqual(
      [],
    )
  })

  it.each(['src/routes/_authenticated.tsx', 'src/routes/unavailable.tsx'])(
    'preserves the workspace-entry redirect in %s',
    (filePath) => {
      expect(violations("throw redirect({ to: '/unavailable' })", filePath)).toEqual([])
    },
  )

  it('leaves control construction to shared primitives', () => {
    expect(
      violations(
        `<><button /><Button className="${smallHeight}" /></>`,
        'src/components/ui/button.tsx',
      ),
    ).toEqual([])
  })

  it.each([
    'src/components/features/guest/policy-fixture.tsx',
    'src/contexts/guest/page/ui/public-portal/policy-fixture.tsx',
  ])('preserves the guest renderer colour and raw-button exceptions in %s', (file) => {
    expect(violations(`<button className="${palette}" />`, file)).toEqual([])
  })

  it.each([
    'src/contexts/guest/page/ui/contact-request.tsx',
    'src/contexts/portal/workspace/ui/policy-fixture.tsx',
  ])(
    'holds Guest page code outside the renderer and other screens to them in %s',
    (file) => {
      expect(violations(`<button className="${palette}" />`, file)).toEqual([
        'ui-pattern/raw-button',
        'ui-pattern/palette-colour',
      ])
    },
  )

  it('holds a shared composite beside the primitives to the raw-button rule', () => {
    expect(violations('<button />', 'src/components/ui/chart-frame.tsx')).toEqual([
      'ui-pattern/raw-button',
    ])
  })

  it('preserves the destructive menu glyph ink exception', () => {
    expect(
      violations(`const ink = "!${importantInk}"`, 'src/components/ui/dropdown-menu.tsx'),
    ).toEqual([])
  })

  it.each([
    'src/components/layout/policy-fixture.test.tsx',
    'src/components/layout/policy-fixture.stories.tsx',
    'src/components/layout/__fixtures__/policy-fixture.tsx',
    'src/components/layout/policy-fixtures.tsx',
  ])('does not treat %s as product UI', (filePath) => {
    expect(
      violations(`<button className="${palette} !${importantInk}" />`, filePath),
    ).toEqual([])
  })
})
