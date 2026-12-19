// BQC-5.3 + WP1.2: domain code never reads the wall clock (ADR 0017), and
// routes and contexts never read process.env. Both bans are `no-restricted-syntax`
// selectors, and an Oxlint override replaces a rule's options rather than
// merging them: the process.env block once dropped the wall-clock selectors for
// every src/contexts/*/domain/** file.
//
// Drives the real oxlint.config.ts through Oxlint (scripts/oxlint-fixtures.mjs),
// so the test covers both the selectors and the files each block reaches.

import { beforeAll, describe, expect, it } from 'vitest'
import {
  createFixtureBatch,
  LINT_BATCH_TIMEOUT_MS,
} from '../../../scripts/oxlint-fixtures.mjs'

const RULE_ID = 'local/no-restricted-syntax'

const AMBIENT_READS = `export const createdAt = new Date()
export const elapsed = Date.now()
export const region = process.env.REGION
`

// Every fixture goes to Oxlint in one run: `fixture` queues one while the file
// is collected, at a numbered sibling of the path when an earlier fixture holds
// it (the folder decides which selectors apply, not the file's name), and
// returns the fixture's place.
const batch = createFixtureBatch()
const fixture = (relativePath: string, code: string) =>
  batch.queueFresh(relativePath, code)

beforeAll(() => {
  batch.lint()
}, LINT_BATCH_TIMEOUT_MS)

// diagnostics throws when the batch was not linted, and the helper throws when
// a fixture was not linted, so an empty list means the file was linted and
// nothing fired.
function restrictedLines(place: number) {
  return batch
    .diagnostics(place)
    .filter(({ ruleId }) => ruleId === RULE_ID)
    .map(({ line }) => line)
}

describe('ambient clock and configuration reads', () => {
  const contextDomain = fixture(
    'src/contexts/reputation/domain/ambient-reads-fixture.ts',
    AMBIENT_READS,
  )
  it('rejects wall-clock and process.env reads in context domain code', () => {
    expect(restrictedLines(contextDomain)).toEqual([1, 2, 3])
  })

  const sharedDomain = fixture(
    'src/shared/domain/ambient-reads-fixture.ts',
    'export const createdAt = new Date()\nexport const elapsed = Date.now()\n',
  )
  it('rejects wall-clock reads in shared domain code', () => {
    expect(restrictedLines(sharedDomain)).toEqual([1, 2])
  })

  const application = fixture(
    'src/contexts/ai/application/ambient-reads-fixture.ts',
    AMBIENT_READS,
  )
  const route = fixture('src/routes/ambient-reads-fixture.ts', AMBIENT_READS)
  it('rejects only process.env reads in context application code and routes', () => {
    expect(restrictedLines(application)).toEqual([3])
    expect(restrictedLines(route)).toEqual([3])
  })

  const injected = fixture(
    'src/contexts/reputation/domain/ambient-reads-fixture.ts',
    'export const copy = (now: Date) => new Date(now.getTime())\n',
  )
  it('accepts time passed in as a parameter', () => {
    expect(restrictedLines(injected)).toEqual([])
  })

  // Files exempt from the double-cast ban keep their folder's selectors. The
  // config once rebuilt that by rewriting globs, and an area named `testing`
  // lost its wall-clock selectors.
  const exemptSource = `${AMBIENT_READS}export const cast = (x: number) => x as unknown as string\n`
  const exempt = Object.entries({
    'src/contexts/reputation/domain/ambient-reads-fixture.ts': [1, 2, 3, 4],
    'src/contexts/testing/domain/ambient-reads-fixture.ts': [1, 2, 3],
    'src/contexts/reputation/domain/ambient-reads-fixture.stories.ts': [1, 2, 3],
    'src/contexts/reputation/domain/__fixtures__/ambient-reads.ts': [1, 2, 3],
    'src/contexts/ai/testing/ambient-reads-fixture.ts': [3],
    'src/routes/ambient-reads-fixture.stories.tsx': [3],
    'src/shared/domain/testing/ambient-reads-fixture.ts': [1, 2],
  }).map(([file, lines]) => ({ file, lines, place: fixture(file, exemptSource) }))
  it('keeps the selectors, less the double-cast ban, for files exempt from that ban', () => {
    const lines = Object.fromEntries(
      exempt.map(({ file, place }) => [file, restrictedLines(place)]),
    )

    expect(lines).toEqual(
      Object.fromEntries(exempt.map(({ file, lines }) => [file, lines])),
    )
  })

  const testFile = fixture(
    'src/contexts/reputation/domain/ambient-reads-fixture.test.ts',
    AMBIENT_READS,
  )
  it('exempts test files', () => {
    expect(restrictedLines(testFile)).toEqual([])
  })
})
