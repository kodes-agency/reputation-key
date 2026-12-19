import { RuleTester } from 'oxlint/plugins-dev'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, it } from 'vitest'

const { default: rule } = await import(
  pathToFileURL(resolve('eslint-rules/query-state.mjs')).href
)

RuleTester.describe = describe
RuleTester.it = it

// The rule alone, over each case's own file: where it is switched on is the
// lint config's business, not this test's.
const screen = 'src/components/query-fixture.tsx'
const wholeRouterAllowedIn = [
  'src/routes/login.tsx',
  'src/components/layout/use-guarded-route-error.tsx',
]

const literal = (code: string) => ({
  code,
  filename: screen,
  errors: [{ messageId: 'literal' }],
})

describe('query-state lint rule', () => {
  new RuleTester().run('query-state', rule, {
    valid: [
      {
        name: 'accepts factory keys, generic delegates and scoped invalidation',
        filename: screen,
        code: `
      useQuery({ queryKey: portalKeys.detail(id) })
      useQuery({ queryKey })
      useActionMutation(save, { invalidateKeys: [portalKeys.detail(id)] })
      const keys = [portalKeys.detail(id)]
      useActionMutation(save, { invalidateKeys: [...keys] })
      router.invalidate({ filter: match => match.id === id })
    `,
      },
      {
        name: 'accepts a key built on an imported factory prefix',
        filename: screen,
        code: `
      import { guestKeys as keys, propertyKeys } from '#/shared/queries/query-keys'
      const { invalidateKeys } = options ?? {}
      useQuery({ queryKey: [...keys.all, 'unavailable-copy'] as const })
      useActionMutation(save, {
        invalidateKeys: [[...propertyKeys.all, 'setup']],
      })
    `,
      },
      {
        name: 'accepts scoped query factories for reads and invalidations',
        filename: screen,
        code: `
      import { createKeys } from '#/shared/queries/query-keys'
      const { identityKeys } = createKeys(scope)
      useQuery({ queryKey: identityKeys.members() })
      useActionMutation(save, { invalidateKeys: [identityKeys.merchantAiNoticeUpdate()] })
    `,
      },
      ...wholeRouterAllowedIn.map((filename) => ({
        name: `allows one whole-router invalidation in ${filename}`,
        filename,
        code: 'router.invalidate()',
      })),
    ],
    invalid: [
      ...[
        "useQuery({ queryKey: ['portals', id] })",
        "useQuery({ 'queryKey': (['portals', id] as const) })",
        "const queryKey = ['portals', id]; useQuery({ queryKey })",
        "const key = ['portals', id]; useQuery({ queryKey: key })",
        "useQuery({ queryKey: [...['portals'], id] })",
        "useActionMutation(save, { invalidateKeys: [['portals', id]] })",
        "const keys = [['portals', id]]; useActionMutation(save, { invalidateKeys: [...keys] })",
      ].map(literal),
      {
        code: 'useActionMutation(save, { invalidateKeys: [] })',
        filename: screen,
        errors: [{ messageId: 'invalidations' }],
      },
      {
        name: 'rejects whole-router invalidation on an ordinary screen',
        code: 'router.invalidate()',
        filename: screen,
        errors: [{ messageId: 'broad' }],
      },
      ...wholeRouterAllowedIn.flatMap((filename) => [
        {
          name: `allows only one whole-router invalidation in ${filename}`,
          code: 'router.invalidate(); router.invalidate()',
          filename,
          errors: [{ messageId: 'broad' }],
        },
        {
          name: `still rejects a literal key in ${filename}`,
          code: "useQuery({ queryKey: ['portals'] })",
          filename,
          errors: [{ messageId: 'literal' }],
        },
      ]),
    ],
  })
})
