// BQC-5.3 + WP1.2: domain code never reads the wall clock (ADR 0017), and
// routes and contexts never read process.env. Both bans are `no-restricted-syntax`
// selectors, and an Oxlint override replaces a rule's options rather than
// merging them: the process.env block once dropped the wall-clock selectors for
// every src/contexts/*/domain/** file.
//
// Drives the real oxlint.config.ts through Oxlint (scripts/oxlint-fixtures.mjs),
// so the test covers both the selectors and the files each block reaches.

import { describe, expect, it } from 'vitest'
import { lintSource } from '../../../scripts/oxlint-fixtures.mjs'

const RULE_ID = 'local/no-restricted-syntax'

const AMBIENT_READS = `export const createdAt = new Date()
export const elapsed = Date.now()
export const region = process.env.REGION
`

// lintSource throws when the fixture was not linted, so an empty list means
// the file was linted and nothing fired.
function restrictedLines(code: string, relativePath: string) {
  return lintSource(relativePath, code)
    .filter(({ ruleId }) => ruleId === RULE_ID)
    .map(({ line }) => line)
}

describe('ambient clock and configuration reads', () => {
  it('rejects wall-clock and process.env reads in context domain code', () => {
    const lines = restrictedLines(
      AMBIENT_READS,
      'src/contexts/reputation/domain/ambient-reads-fixture.ts',
    )

    expect(lines).toEqual([1, 2, 3])
  })

  it('rejects wall-clock reads in shared domain code', () => {
    const lines = restrictedLines(
      'export const createdAt = new Date()\nexport const elapsed = Date.now()\n',
      'src/shared/domain/ambient-reads-fixture.ts',
    )

    expect(lines).toEqual([1, 2])
  })

  it('rejects only process.env reads in context application code and routes', () => {
    const application = restrictedLines(
      AMBIENT_READS,
      'src/contexts/ai/application/ambient-reads-fixture.ts',
    )
    const route = restrictedLines(AMBIENT_READS, 'src/routes/ambient-reads-fixture.ts')

    expect(application).toEqual([3])
    expect(route).toEqual([3])
  })

  it('accepts time passed in as a parameter', () => {
    const lines = restrictedLines(
      'export const copy = (now: Date) => new Date(now.getTime())\n',
      'src/contexts/reputation/domain/ambient-reads-fixture.ts',
    )

    expect(lines).toEqual([])
  })

  it('exempts test files', () => {
    const lines = restrictedLines(
      AMBIENT_READS,
      'src/contexts/reputation/domain/ambient-reads-fixture.test.ts',
    )

    expect(lines).toEqual([])
  })
})
