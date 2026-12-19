import { RuleTester } from 'oxlint/plugins-dev'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  LINT_BATCH_TIMEOUT_MS,
  lintSources,
  type FixtureDiagnostic,
} from '../oxlint-fixtures.mjs'
const { default: sourcePolicy } = await import(
  pathToFileURL(resolve('eslint-rules/source-policy.mjs')).href
)
const { default: fileLength }: { default: { excludeFiles: string[] }[] } = await import(
  pathToFileURL(resolve('eslint-rules/file-length.mjs')).href
)

RuleTester.describe = describe
RuleTester.it = it

const component = 'src/components/features/property/policy-fixture.tsx'
const feature = 'src/contexts/property/results/ui/policy-fixture.tsx'
const serverOnly = [{ messageId: 'serverOnly' }]
const serverImport = [{ messageId: 'serverImport' }]
const propertyServer = "import '#/contexts/property/server/properties'"

/** One case per file and code. */
const cases = (files: string[], codes: string[]) =>
  files.flatMap((filename) => codes.map((code) => ({ code, filename })))
const rejected = (files: string[], codes: string[], errors: { messageId: string }[]) =>
  cases(files, codes).map((testCase) => ({ ...testCase, errors }))

describe('source policy lint rules', () => {
  const tester = new RuleTester()

  tester.run('component-server', sourcePolicy.rules['component-server'], {
    valid: [
      ...cases(
        [component, feature],
        [
          "import type { update } from '#/contexts/property/server/properties'",
          "import { type update } from '#/contexts/property/server/properties'",
          "export type { update } from '#/contexts/property/server/properties'",
          "export { type update } from '#/contexts/property/server/properties'",
        ],
      ),
      { code: "import '#/contexts/property/server-types'", filename: component },
      ...[
        'src/components/inbox/use-reply-actions.ts',
        'src/contexts/portal/editor/ui/link-tree/use-linktree-mutations.ts',
      ].map((filename) => ({ code: propertyServer, filename })),
    ],
    invalid: [
      ...rejected(
        [component, feature],
        [
          "import { update } from '#/contexts/property/server/properties'",
          "import type { Model } from '#/contexts/property/server/properties'; import { update } from '#/contexts/property/server/properties'",
          "import * as api from '#/contexts/property/server/properties'",
          propertyServer,
          "export { update } from '#/contexts/property/server/properties'",
          "export * from '#/contexts/property/server/properties'",
          "const api = import('#/contexts/property/server/properties')",
          "const api = require('#/contexts/property/server/properties')",
        ],
        serverImport,
      ),
      // Relative server imports resolve against the importing file.
      {
        code: "import '../../server/properties'",
        filename: feature,
        errors: serverImport,
      },
      // The documented mutation hooks are named, so a sibling is not exempt.
      ...rejected(
        [
          'src/components/inbox/use-reply-actions-other.ts',
          'src/contexts/portal/editor/ui/link-tree/use-linktree-mutations-other.ts',
        ],
        [propertyServer],
        serverImport,
      ),
      ...rejected(
        ['src/components/features/portal/link-tree/use-linktree-mutations.ts'],
        ["import '#/contexts/portal/server/portal-links'"],
        serverImport,
      ),
    ],
  })

  const browserSources = [
    component,
    feature,
    'src/routes/_authenticated/policy-fixture.tsx',
  ]
  const feedSources = [
    'src/components/features/settings/policy-fixture.tsx',
    'src/contexts/feed/preferences/ui/policy-fixture.tsx',
  ]
  const observability = '#/shared/observability/browser-observability.server'

  tester.run('browser-server', sourcePolicy.rules['browser-server'], {
    valid: [
      ...cases(browserSources, ["import type { Model } from '#/shared/helper.server'"]),
      ...cases(feedSources, [
        "import { notificationUserSettingsDto } from '#/contexts/feed/preferences/contracts'",
      ]),
      // Only the named browser configuration RPC is allowed at the root route.
      {
        code: `import { getBrowserObservabilityConfigFn } from '${observability}'`,
        filename: 'src/routes/__root.tsx',
      },
    ],
    invalid: [
      ...rejected(
        browserSources,
        ["import '#/shared/helper.server'", "export * from '#/shared/helper.server.ts'"],
        serverOnly,
      ),
      ...rejected(
        feedSources,
        [
          "import { createNotificationUserSettings } from '#/contexts/feed/preferences/user-settings.server'",
          "import { muteNotificationCategory } from '../mute-category.server'",
        ],
        serverOnly,
      ),
      ...rejected(
        ['src/routes/__root.tsx'],
        [
          `import { plainHelper } from '${observability}'`,
          `import * as config from '${observability}'`,
        ],
        serverOnly,
      ),
    ],
  })

  const systemScope = "import '#/shared/db/system-scope.server'"
  tester.run('system-scope', sourcePolicy.rules['system-scope'], {
    valid: cases(
      ['src/worker/index.ts', 'src/shared/jobs/example.ts', 'scripts/ops/example.ts'],
      [systemScope],
    ),
    invalid: rejected(
      [
        feature,
        'src/contexts/reputation/server/reply.ts',
        'src/routes/api/policy-fixture.ts',
      ],
      [systemScope],
      [{ messageId: 'workerOnly' }],
    ),
  })

  tester.run('component-filename', sourcePolicy.rules['component-filename'], {
    valid: [
      'index.ts',
      'policy-fixture.tsx',
      'hooks/use-legacyName.ts',
      'policy-fixture.test.tsx',
      'policy-fixture.stories.support.tsx',
    ].map((name) => ({ code: '', filename: `src/components/${name}` })),
    invalid: [
      {
        code: '',
        filename: 'src/components/BadName.tsx',
        errors: [{ messageId: 'filename' }],
      },
    ],
  })
})

// The common limit and the no-growth ceilings are `max-lines` overrides
// (eslint-rules/file-length.mjs). They are tested through the real config, so a
// file that no override reaches fails here as it would fail the lint.
const codeLines = (count: number) =>
  Array.from({ length: count }, (_, i) => `export const value${i} = ${i}`).join('\n')

// Every file goes to Oxlint in one call. A run lints a path once, so a path that
// two files share (a ceiling, and the line past it) costs a second run; a file
// whose name is only a stand-in takes a path of its own, and a file queued twice
// as the same source is queued once.
const queued: { file: string; source: string }[] = []
let results: FixtureDiagnostic[][] = []
/** Queues a file of `count` code lines and returns where its diagnostics will be. */
const queueLines = (file: string, count: number, trailer = '') => {
  const source = `${codeLines(count)}${trailer}`
  const known = queued.findIndex(
    (entry) => entry.file === file && entry.source === source,
  )
  return known === -1 ? queued.push({ file, source }) - 1 : known
}
/** `a/b.test.ts` becomes `a/b-padded.test.ts`: a path of its own, in the same folder and kind. */
const paddedPath = (file: string) => file.replace(/(?<=[^/])(\.[^/]*)$/u, '-padded$1')
const tooLong = (place: number) =>
  (results[place] ?? []).filter(({ ruleId }) => ruleId === 'max-lines').length

beforeAll(() => {
  results = lintSources(queued)
}, LINT_BATCH_TIMEOUT_MS)

describe('common file-length limit', () => {
  it.each(
    [
      component,
      feature,
      'src/components/ui/policy-fixture.tsx',
      'src/shared/example.ts',
      'src/shared/example.test.ts',
      'src/components/example.stories.tsx',
      'scripts/example.ts',
      'scripts/example.test.ts',
      'server/example.ts',
    ].map((file) => ({
      file,
      over: queueLines(file, 801),
      padded: queueLines(paddedPath(file), 800, '\n\n// comment\n/* comment */'),
    })),
  )('rejects 801 code lines in $file', ({ over, padded }) => {
    expect(tooLong(over)).toBe(1)
    expect(tooLong(padded)).toBe(0)
  })

  const baseline: Record<string, number> = JSON.parse(
    readFileSync('scripts/ci/file-length.baseline.json', 'utf8'),
  )
  it.each(
    Object.entries(baseline).map(([file, ceiling]) => ({
      file,
      ceiling,
      at: queueLines(file, ceiling),
      over: queueLines(file, ceiling + 1),
    })),
  )(
    'retains the no-growth ceiling for oversized module $file',
    ({ ceiling, at, over }) => {
      expect(ceiling).toBeGreaterThan(800)
      expect(tooLong(at)).toBe(0)
      expect(tooLong(over)).toBe(1)
    },
  )

  const free = 'src/shared/events/consumer-definitions.ts'
  // The module's old size is linted as the module itself; the two lines around
  // the common limit sit beside it, as no ceiling is named for either.
  const freeAt = (count: number) =>
    count === 1524 ? free : free.replace(/\.ts$/u, `-${count}.ts`)
  const freeCases = [800, 801, 1524].map((count) => queueLines(freeAt(count), count))
  it('uses the common limit for a module without a ceiling', () => {
    expect(baseline[free]).toBeUndefined()
    expect(freeCases.map(tooLong)).toEqual([0, 1, 1])
  })

  const [oldTest, oldCeiling] =
    Object.entries(baseline).find(([name]) => /\.(?:test|stories)\./u.test(name)) ?? []
  const testCeiling = [
    queueLines(oldTest ?? 'src/missing.test.ts', oldCeiling ?? 0),
    queueLines(oldTest ?? 'src/missing.test.ts', (oldCeiling ?? 0) + 1),
  ]
  it('keeps a no-growth ceiling for a test already over the limit', () => {
    expect(oldTest).toBeDefined()
    expect(testCeiling.map(tooLong)).toEqual([0, 1])
  })

  const generated = queueLines('src/shared/generated/example.ts', 801)
  it('excludes generated source', () => {
    expect(tooLong(generated)).toBe(0)
    // Oxlint ignores src/routeTree.gen.ts outright (ignorePatterns), so a
    // fixture there is never linted; the override also leaves it out.
    for (const override of fileLength) {
      expect(override.excludeFiles).toContain('src/routeTree.gen.ts')
    }
  })
})
