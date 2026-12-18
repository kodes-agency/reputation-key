// The global `no-restricted-imports` block bans drizzle-orm (use repository
// ports) and React (business logic stays framework-free) in every src/** file.
// An Oxlint override replaces a rule's options rather than merging them, so
// each block that sets its own `no-restricted-imports` must carry those bans
// forward: the domain, application and shared/events blocks once dropped both,
// and the routes/components React allowance dropped the drizzle ban.
//
// Drives the real oxlint.config.ts through Oxlint (scripts/oxlint-fixtures.mjs),
// so the test covers both the patterns and the files each block reaches.

import { describe, expect, it } from 'vitest'
import { lintSource } from '../../../scripts/oxlint-fixtures.mjs'

const RULE_ID = 'local/no-restricted-imports'

const FRAMEWORK_IMPORTS = `import { eq } from 'drizzle-orm'
import { useState } from 'react'
export const refs = [eq, useState]
`

// lintSource throws when the fixture was not linted, so an empty list means
// the file was linted and nothing fired.
function restrictedLines(relativePath: string) {
  return lintSource(relativePath, FRAMEWORK_IMPORTS)
    .filter(({ ruleId }) => ruleId === RULE_ID)
    .map(({ line }) => line)
}

describe('drizzle and React import bans', () => {
  it.each([
    'src/contexts/reputation/domain/import-bans-fixture.ts',
    'src/contexts/ai/application/import-bans-fixture.ts',
    'src/shared/events/import-bans-fixture.ts',
    'src/contexts/reputation/server/import-bans-fixture.ts',
  ])('rejects both in %s', (file) => {
    expect(restrictedLines(file)).toEqual([1, 2])
  })

  it.each([
    'src/routes/import-bans-fixture.tsx',
    'src/components/import-bans-fixture.tsx',
    'src/contexts/portal/editor/ui/import-bans-fixture.tsx',
  ])('allows React but not drizzle in %s', (file) => {
    expect(restrictedLines(file)).toEqual([1])
  })

  it('allows drizzle in context infrastructure', () => {
    expect(
      restrictedLines('src/contexts/identity/infrastructure/import-bans-fixture.ts'),
    ).toEqual([])
  })

  it('exempts test files', () => {
    expect(
      restrictedLines('src/contexts/reputation/domain/import-bans-fixture.test.ts'),
    ).toEqual([])
  })
})
