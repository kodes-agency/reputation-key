import { beforeAll, describe, expect, it } from 'vitest'
import {
  createFixtureBatch,
  LINT_BATCH_TIMEOUT_MS,
} from '../../../../scripts/oxlint-fixtures.mjs'

// Every fixture is linted in one Oxlint run (the first `beforeAll`), because a
// run costs about half a second. `fixture` queues one and returns its place;
// the tables below queue theirs while the file is collected.
const batch = createFixtureBatch()
const fixture = (file: string, source: string) => batch.queue(file, source)
const messages = (place: number) => batch.diagnostics(place)

beforeAll(() => {
  batch.lint()
}, LINT_BATCH_TIMEOUT_MS)

const AUDIT_MODULES = ['event', 'fact', 'read', 'write', 'retention']

// One run lints a path once, so an origin file imports every audit server
// module, one per line: line `n + 1` belongs to AUDIT_MODULES[n]. A diagnostic
// that names no line of an import (an unclassified file) belongs to all five.
const importsAllModules = AUDIT_MODULES.map(
  (module) => `import '#/contexts/feed/audit/${module}.server'\n`,
).join('')
const importLine = (module: string) => AUDIT_MODULES.indexOf(module) + 1
const isFileLevel = ({ ruleId }: { ruleId: string }) =>
  ruleId === 'boundaries/no-unknown-files'
const messagesAtLine = (place: number, line: number) =>
  messages(place).filter((message) => message.line === line || isFileLevel(message))

const boundaryRules = new Set([
  'boundaries/dependencies',
  'boundaries/no-unknown-files',
  'boundaries/no-unknown-dependencies',
])
const boundaryMessagesAtLine = (place: number, line: number) =>
  messagesAtLine(place, line).filter(({ ruleId }) => boundaryRules.has(ruleId))
const ruleIdsAtLine = (place: number, line: number) =>
  messagesAtLine(place, line).map(({ ruleId }) => ruleId)

const owningOrigins = [
  'src/contexts/feed/infrastructure/audit-boundary-fixture.ts',
  'src/contexts/feed/public-api.ts',
  'src/contexts/feed/server/audit-boundary-fixture.ts',
  'src/contexts/feed/build.ts',
  'src/contexts/feed/audit/boundary-fixture.server.ts',
].map((origin) => ({ origin, place: fixture(origin, importsAllModules) }))

const foreignOrigins = [
  'src/routes/audit-boundary-fixture.ts',
  'src/components/audit-boundary-fixture.ts',
  'src/shared/jobs/retention-sweep.job.ts',
  'src/contexts/identity/infrastructure/audit-boundary-fixture.ts',
  'src/contexts/feed/feed/ui/audit-boundary-fixture.tsx',
  'src/contexts/feed/audit/ui/audit-boundary-fixture.tsx',
  'scripts/ops/audit-events.ts',
].map((origin) => ({ origin, place: fixture(origin, importsAllModules) }))

// Each module's own file: line 1 takes SQL, line 2 takes React.
const moduleSource = "import 'drizzle-orm'\nimport { useState } from 'react'\n"
const SQL_LINE = 1
const REACT_LINE = 2
const modulePlaces = new Map(
  AUDIT_MODULES.map((module) => [
    module,
    fixture(`src/contexts/feed/audit/${module}.server.ts`, moduleSource),
  ]),
)
const modulePlace = (module: string) => modulePlaces.get(module) ?? -1

describe.each(AUDIT_MODULES)('audit %s server import boundaries', (module) => {
  const place = modulePlace(module)

  it('classifies the server module', () => {
    expect(messages(place).filter(isFileLevel)).toEqual([])
  })

  it.each(owningOrigins.map(({ origin, place: from }) => [origin, from] as const))(
    'allows the owning context server code in %s',
    (_origin, from) => {
      expect(boundaryMessagesAtLine(from, importLine(module))).toEqual([])
    },
  )

  it.each(foreignOrigins.map(({ origin, place: from }) => [origin, from] as const))(
    'refuses a direct feature server import from %s',
    (_origin, from) => {
      expect(ruleIdsAtLine(from, importLine(module))).toContain('boundaries/dependencies')
    },
  )

  it('allows SQL in the feature server module', () => {
    expect(messagesAtLine(place, SQL_LINE)).toEqual([])
  })
})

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
          batch.queueFresh(
            file,
            `import { ${name} } from '#/contexts/feed/public-api'\n`,
          ),
        ] as const,
    ),
  )('allows access through the Feed public API in %s', (_file, place) => {
    expect(boundaryMessagesAtLine(place, 1)).toEqual([])
  })

  it.each(['read', 'write'])('keeps React out of the %s command', (module) => {
    expect(ruleIdsAtLine(modulePlace(module), REACT_LINE)).toContain(
      'local/no-restricted-imports',
    )
  })
})
