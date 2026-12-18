import { beforeAll, describe, expect, it } from 'vitest'
import {
  lintSources,
  type Fixture,
  type FixtureDiagnostic,
} from '../../../../scripts/oxlint-fixtures.mjs'

// Every fixture is linted in one Oxlint run (the first `beforeAll`), because a
// run costs about half a second. `fixture` queues one and returns its place;
// the test tables below queue theirs while the file is collected.
const queued: Fixture[] = []
let results: FixtureDiagnostic[][] = []
const fixture = (file: string, source: string) => queued.push({ file, source }) - 1
const queueEach = (files: string[], source: string) =>
  files.map((file) => [file, fixture(file, source)] as const)
const messages = (place: number) => results[place] ?? []

beforeAll(() => {
  results = lintSources(queued)
})

const boundaryRules = new Set([
  'boundaries/dependencies',
  'boundaries/no-unknown-files',
  'boundaries/no-unknown-dependencies',
])
const boundaryMessages = (place: number) =>
  messages(place).filter(({ ruleId }) => boundaryRules.has(ruleId))
const ruleIds = (place: number) => messages(place).map(({ ruleId }) => ruleId)

describe.each(['event', 'fact', 'read', 'write', 'retention'])(
  'audit %s server import boundaries',
  (module) => {
    const target = `#/contexts/feed/audit/${module}.server`
    const file = `src/contexts/feed/audit/${module}.server.ts`
    const classified = fixture(file, 'export {}\n')
    const sql = fixture(file, "import 'drizzle-orm'\n")

    it('classifies the server module', () => {
      expect(boundaryMessages(classified)).toEqual([])
    })

    it.each(
      queueEach(
        [
          'src/contexts/feed/infrastructure/audit-boundary-fixture.ts',
          'src/contexts/feed/public-api.ts',
          'src/contexts/feed/server/audit-boundary-fixture.ts',
          'src/contexts/feed/build.ts',
          'src/contexts/feed/audit/boundary-fixture.server.ts',
        ],
        `import '${target}'\n`,
      ),
    )('allows the owning context server code in %s', (_origin, place) => {
      expect(boundaryMessages(place)).toEqual([])
    })

    it.each(
      queueEach(
        [
          'src/routes/audit-boundary-fixture.ts',
          'src/components/audit-boundary-fixture.ts',
          'src/shared/jobs/retention-sweep.job.ts',
          'src/contexts/identity/infrastructure/audit-boundary-fixture.ts',
          'src/contexts/feed/feed/ui/audit-boundary-fixture.tsx',
          'src/contexts/feed/audit/ui/audit-boundary-fixture.tsx',
          'scripts/ops/audit-events.ts',
        ],
        `import '${target}'\n`,
      ),
    )('refuses a direct feature server import from %s', (_origin, place) => {
      expect(ruleIds(place)).toContain('boundaries/dependencies')
    })

    it('allows SQL in the feature server module', () => {
      expect(messages(sql)).toEqual([])
    })
  },
)

describe('audit public runtime seams', () => {
  const seams = [
    ['src/composition/retention-rules.ts', 'getAuditEventRetentionRule'],
    ['scripts/ops/audit-events.ts', 'readAuditEvents'],
  ] as const

  it.each(
    seams.map(
      ([file, name]) =>
        [
          file,
          fixture(file, `import { ${name} } from '#/contexts/feed/public-api'\n`),
        ] as const,
    ),
  )('allows access through the Feed public API in %s', (_file, place) => {
    expect(boundaryMessages(place)).toEqual([])
  })

  it.each(
    ['read', 'write'].map(
      (module) =>
        [
          module,
          fixture(
            `src/contexts/feed/audit/${module}.server.ts`,
            "import { useState } from 'react'\n",
          ),
        ] as const,
    ),
  )('keeps React out of the %s command', (_module, place) => {
    expect(ruleIds(place)).toContain('local/no-restricted-imports')
  })
})
