import { fileURLToPath } from 'node:url'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import recordedHashes from './applied-migration-hashes.json'
import type { AppliedMigration } from './migration-journal-order'
import { compareRecordedStructure } from './structure.server'

const canonical = readFileSync(new URL('./structure.sql', import.meta.url), 'utf8')
const fresh = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL('../../../drizzle', import.meta.url)),
}).map(({ folderMillis, hash }) => ({ createdAt: folderMillis, hash }))
const recordedRow = {
  createdAt: 1788840803209,
  hash: recordedHashes['1788840803209'].appliedHash,
}
const historic = fresh.map((row) =>
  row.createdAt === recordedRow.createdAt ? recordedRow : row,
)

const BTREE_GIST = `--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "btree_gist" WITH SCHEMA "public";


`
const PG_STAT_STATEMENTS = `--
-- Name: pg_stat_statements; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "public";


`
const invitation = canonical.match(
  /^CREATE TABLE "public"\."invitation" \(\n[\s\S]*?^\);$/m,
)?.[0]
if (!invitation) throw new Error('The canonical dump needs a public invitation table')
const historicInvitation = invitation.replace(
  '    "staffParticipationId" "text",\n    "propertyIds" "text"\n);',
  '    "propertyIds" "text",\n    "staffParticipationId" "text"\n);',
)
const withExtension = canonical.replace(BTREE_GIST, BTREE_GIST + PG_STAT_STATEMENTS)
const historicStructure = withExtension.replace(invitation, historicInvitation)

function patchAppliedRow(createdAt: number, patch: Partial<AppliedMigration>) {
  return historic.map((row) => (row.createdAt === createdAt ? { ...row, ...patch } : row))
}

describe('recorded database structure', () => {
  it('accepts the canonical dump for a complete fresh journal', () => {
    expect(compareRecordedStructure(canonical, canonical, fresh)).toEqual([])
  })

  it('accepts the exact historic dump for the pinned beta journal', () => {
    expect(compareRecordedStructure(canonical, historicStructure, historic)).toEqual([])
  })

  it('rejects the fresh and historic dumps under each other’s journal', () => {
    expect(
      compareRecordedStructure(canonical, historicStructure, fresh).length,
    ).toBeGreaterThan(0)
    expect(
      compareRecordedStructure(canonical, canonical, historic).length,
    ).toBeGreaterThan(0)
  })

  it.each([
    ['only the historic extension', withExtension],
    [
      'only the historic invitation columns',
      canonical.replace(invitation, historicInvitation),
    ],
    [
      'a missing extension stanza blank line',
      historicStructure.replace(
        PG_STAT_STATEMENTS,
        PG_STAT_STATEMENTS.trimEnd() + '\n\n',
      ),
    ],
    [
      'a different extension schema',
      historicStructure.replace(
        '"pg_stat_statements" WITH SCHEMA "public"',
        '"pg_stat_statements" WITH SCHEMA "drizzle"',
      ),
    ],
    [
      'unrelated SQL',
      historicStructure.replace('SET row_security = off;', 'SET row_security = on;'),
    ],
  ])('refuses the historic journal when the dump has %s', (_description, actual) => {
    expect(compareRecordedStructure(canonical, actual, historic).length).toBeGreaterThan(
      0,
    )
  })

  it('refuses a byte difference in the fresh dump', () => {
    const actual = canonical.replace(
      'SET row_security = off;',
      'SET row_security =  off;',
    )

    expect(compareRecordedStructure(canonical, actual, fresh).length).toBeGreaterThan(0)
  })

  const baselineWhen = 1788840802802
  it.each([
    [
      'an unknown constructs hash',
      patchAppliedRow(recordedRow.createdAt, { hash: '0'.repeat(64) }),
    ],
    [
      'a shifted constructs timestamp',
      patchAppliedRow(recordedRow.createdAt, { createdAt: recordedRow.createdAt + 1 }),
    ],
    [
      'the historic hash also on a different row',
      patchAppliedRow(baselineWhen, { hash: recordedRow.hash }),
    ],
    [
      'a timestamp change on a different row',
      patchAppliedRow(baselineWhen, { createdAt: baselineWhen + 1 }),
    ],
    ['a missing journal row', historic.slice(0, -1)],
    ['a duplicate journal row', [...historic, recordedRow]],
  ])(
    'refuses the historic dump when the applied journal has %s',
    (_description, applied) => {
      expect(
        compareRecordedStructure(canonical, historicStructure, applied).length,
      ).toBeGreaterThan(0)
    },
  )

  it.each([
    [
      'a missing btree_gist stanza',
      canonical.replace(BTREE_GIST, ''),
      historicStructure.replace(BTREE_GIST + PG_STAT_STATEMENTS, ''),
    ],
    [
      'a duplicated btree_gist stanza',
      canonical.replace(BTREE_GIST, BTREE_GIST.repeat(2)),
      historicStructure.replace(
        BTREE_GIST + PG_STAT_STATEMENTS,
        BTREE_GIST + PG_STAT_STATEMENTS + BTREE_GIST,
      ),
    ],
    [
      'a missing invitation table',
      canonical.replace(invitation, ''),
      historicStructure.replace(historicInvitation, ''),
    ],
    [
      'a missing final invitation column',
      canonical.replace(
        invitation,
        invitation.replace(',\n    "propertyIds" "text"', ''),
      ),
      withExtension.replace(
        invitation,
        invitation.replace(',\n    "propertyIds" "text"', ''),
      ),
    ],
    [
      'a duplicated invitation table',
      canonical.replace(invitation, `${invitation}\n\n${invitation}`),
      historicStructure.replace(
        historicInvitation,
        `${historicInvitation}\n\n${invitation}`,
      ),
    ],
  ])('refuses to derive historic structure with %s', (_description, base, actual) => {
    expect(compareRecordedStructure(base, actual, historic).length).toBeGreaterThan(0)
  })
})
