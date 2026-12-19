// The global `no-restricted-imports` block bans drizzle-orm (use repository
// ports) and React (business logic stays framework-free) in every src/** file.
// An Oxlint override replaces a rule's options rather than merging them, so
// each block that sets its own `no-restricted-imports` must carry those bans
// forward: the domain, application and shared/events blocks once dropped both,
// and the routes/components React allowance dropped the drizzle ban.
//
// Drives the real oxlint.config.ts through Oxlint (scripts/oxlint-fixtures.mjs),
// so the test covers both the patterns and the files each block reaches.

import { beforeAll, describe, expect, it } from 'vitest'
import {
  createFixtureBatch,
  LINT_BATCH_TIMEOUT_MS,
} from '../../../scripts/oxlint-fixtures.mjs'

const RULE_ID = 'local/no-restricted-imports'

const FRAMEWORK_IMPORTS = `import { eq } from 'drizzle-orm'
import { useState } from 'react'
export const refs = [eq, useState]
`

// Every fixture goes to Oxlint in one run: `fixture` queues the framework
// imports at a path while the file is collected and returns the fixture's place.
const batch = createFixtureBatch()
const fixture = (relativePath: string) => batch.queue(relativePath, FRAMEWORK_IMPORTS)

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

describe('drizzle and React import bans', () => {
  it.each(
    [
      'src/contexts/reputation/domain/import-bans-fixture.ts',
      'src/contexts/ai/application/import-bans-fixture.ts',
      'src/shared/events/import-bans-fixture.ts',
      'src/contexts/reputation/server/import-bans-fixture.ts',
    ].map((file) => [file, fixture(file)] as const),
  )('rejects both in %s', (_file, place) => {
    expect(restrictedLines(place)).toEqual([1, 2])
  })

  it.each(
    [
      'src/routes/import-bans-fixture.tsx',
      'src/components/import-bans-fixture.tsx',
      'src/contexts/portal/editor/ui/import-bans-fixture.tsx',
    ].map((file) => [file, fixture(file)] as const),
  )('allows React but not drizzle in %s', (_file, place) => {
    expect(restrictedLines(place)).toEqual([1])
  })

  const infrastructure = fixture(
    'src/contexts/identity/infrastructure/import-bans-fixture.ts',
  )
  it('allows drizzle in context infrastructure', () => {
    expect(restrictedLines(infrastructure)).toEqual([])
  })

  const testFile = fixture('src/contexts/reputation/domain/import-bans-fixture.test.ts')
  it('exempts test files', () => {
    expect(restrictedLines(testFile)).toEqual([])
  })
})
