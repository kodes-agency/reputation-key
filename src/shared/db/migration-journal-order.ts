// The journal is chronologically ordered, append-only schema history. Applied
// rows retain each file's timestamp and hash. Prerequisites can execute before
// historical files on an empty database without moving their journal entries.

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import appliedMigrationHashes from './applied-migration-hashes.json'
import legacyMigrations from './legacy-migration-hashes.json'

export type MigrationJournalEntry = Readonly<{
  idx: number
  tag: string
  when: number
  prerequisite?: boolean
}>

/** A fault in the journal: the object it concerns and what is wrong with it. */
export type MigrationJournalFault = Readonly<{ object: string; detail: string }>

/**
 * The step the hand-kept journal uses between entries. Its last `when` is
 * dated ahead of the calendar, so a real timestamp sorts BELOW it; step from
 * the previous entry instead.
 */
export const JOURNAL_WHEN_STEP_MS = 100_000_000

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../drizzle', import.meta.url))
const SQL_SUFFIX = '.sql'

/** The entries of a `_journal.json`, from its text. Throws when it has none. */
export function parseMigrationJournal(raw: string): readonly MigrationJournalEntry[] {
  const { entries } = JSON.parse(raw) as { entries?: MigrationJournalEntry[] }
  if (!Array.isArray(entries)) throw new Error('the journal has no "entries" list')
  return entries
}

export function readMigrationJournal(): readonly MigrationJournalEntry[] {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- BQC-7.7 (owner: platform): repo-constant path (drizzle/), no request input; CI/operator tool
  const raw = readFileSync(join(MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8')
  return parseMigrationJournal(raw)
}

/** Tags of the migration SQL files on disk, sorted. */
export function listMigrationSqlTags(): readonly string[] {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- BQC-7.7 (owner: platform): repo-constant path (drizzle/), no request input; CI/operator tool
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(SQL_SUFFIX))
    .map((name) => name.slice(0, -SQL_SUFFIX.length))
    .sort()
}

function migrationSqlHash(tag: string): string {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- BQC-7.7 (owner: platform): tag comes from the committed drizzle journal, not request input; CI/operator tool
  const sql = readFileSync(join(MIGRATIONS_DIR, `${tag}${SQL_SUFFIX}`), 'utf8')
  return createHash('sha256').update(sql).digest('hex')
}

function fault(tag: string, detail: string): MigrationJournalFault {
  return { object: `migration ${tag}`, detail }
}

function positionFaults(
  entry: MigrationJournalEntry,
  position: number,
): readonly MigrationJournalFault[] {
  return entry.idx === position
    ? []
    : [
        fault(
          entry.tag,
          `idx ${entry.idx} is not its position ${position} in the journal`,
        ),
      ]
}

function orderFaults(
  entry: MigrationJournalEntry,
  previous: MigrationJournalEntry | undefined,
): readonly MigrationJournalFault[] {
  if (!previous || entry.when > previous.when) return []
  return [
    fault(
      entry.tag,
      `when ${entry.when} is not above ${previous.when} of ${previous.tag}, so a database that already applied ${previous.tag} skips it; ` +
        'an entry already on main stays as it is; the new entry goes last, with a when above the entry before it ' +
        `(the journal steps by ${JOURNAL_WHEN_STEP_MS})`,
    ),
  ]
}

function fileFaults(
  entries: readonly MigrationJournalEntry[],
  sqlTags: readonly string[],
): readonly MigrationJournalFault[] {
  const journalled = new Set(entries.map(({ tag }) => tag))
  const onDisk = new Set(sqlTags)
  return [
    ...entries
      .filter(({ tag }) => !onDisk.has(tag))
      .map(({ tag }) => fault(tag, `journal entry has no drizzle/${tag}.sql`)),
    ...sqlTags
      .filter((tag) => !journalled.has(tag))
      .map((tag) =>
        fault(tag, `drizzle/${tag}.sql has no journal entry, so it never runs`),
      ),
  ]
}

/**
 * Faults in the journal file itself, found with no database: an `idx` that is
 * not the entry's position, a `when` that does not rise above the entry before
 * it, a tag journalled twice, and a journal entry or SQL file with no
 * counterpart.
 */
export function validateMigrationJournal(
  entries: readonly MigrationJournalEntry[],
  sqlTags: readonly string[],
): readonly MigrationJournalFault[] {
  const perEntry = entries.flatMap((entry, position) => [
    ...positionFaults(entry, position),
    ...orderFaults(entry, entries[position - 1]),
    ...(entries.findIndex(({ tag }) => tag === entry.tag) === position
      ? []
      : [fault(entry.tag, 'tag is journalled more than once')]),
  ])
  return [...perEntry, ...fileFaults(entries, sqlTags)]
}

const ENTRY_ON_MAIN_IS_FIXED =
  'an entry already on main keeps its position, idx and when, because a deployed database has applied it as main states it'

const FIXED_FIELDS = ['idx', 'when', 'prerequisite'] as const

/** An entry still at its base position: its `idx` and `when` must not differ. */
function changedFaults(
  base: MigrationJournalEntry,
  current: MigrationJournalEntry | undefined,
): readonly MigrationJournalFault[] {
  if (!current) return []
  return FIXED_FIELDS.filter((field) => current[field] !== base[field]).map((field) =>
    fault(
      base.tag,
      `${field} is ${current[field]} here and ${base[field]} on main; ${ENTRY_ON_MAIN_IS_FIXED} — restore it`,
    ),
  )
}

/** The base entry whose position holds another tag, or nothing. */
function displacedFault(
  base: MigrationJournalEntry,
  position: number,
  entries: readonly MigrationJournalEntry[],
): MigrationJournalFault {
  const holder = entries[position]
  const stillJournalled = entries.some(({ tag }) => tag === base.tag)
  return fault(
    base.tag,
    holder && stillJournalled
      ? `is entry ${position} on main, and ${holder.tag} holds that position here; ${ENTRY_ON_MAIN_IS_FIXED} — put the new entry after it, last`
      : `is entry ${position} on main and is gone from this journal; ${ENTRY_ON_MAIN_IS_FIXED} — restore it`,
  )
}

/**
 * Faults against the journal the base branch holds (`baseEntries`). A deployed
 * database has applied those entries, and drizzle decides what to run from the
 * newest applied `when` alone. So an entry placed before them is skipped there
 * however its `when` reads, and one whose `when` is raised runs a second time.
 * Neither shows in the file on its own, nor in CI's empty database, nor in the
 * deploy runner's row count when one entry is skipped and another re-run.
 *
 * The first base entry that moved or is gone is reported once: every entry
 * after it is displaced by the same edit.
 */
export function validateJournalIsAppendOnly(
  entries: readonly MigrationJournalEntry[],
  baseEntries: readonly MigrationJournalEntry[],
): readonly MigrationJournalFault[] {
  const firstMoved = baseEntries.findIndex(
    (base, position) => entries[position]?.tag !== base.tag,
  )
  const inPlace = firstMoved === -1 ? baseEntries : baseEntries.slice(0, firstMoved)
  const moved = baseEntries[firstMoved]
  return [
    ...inPlace.flatMap((base, position) => changedFaults(base, entries[position])),
    ...(moved ? [displacedFault(moved, firstMoved, entries)] : []),
  ]
}

/** A row of `drizzle.__drizzle_migrations`, in the order the database sorts them. */
export type AppliedMigration = Readonly<{ hash: string; createdAt: number }>

type JournalCheck = 'strict' | 'deployed' | 'original-beta'
const recordedHashes: Readonly<Record<string, { tag: string; appliedHash: string }>> =
  appliedMigrationHashes

function appliedFaults(
  entry: MigrationJournalEntry,
  row: AppliedMigration | undefined,
  check: JournalCheck,
): readonly MigrationJournalFault[] {
  if (!row) return []
  const allowRecorded =
    check === 'deployed' || (check === 'original-beta' && entry.when === 1788840803209)
  const recorded = allowRecorded ? recordedHashes[String(entry.when)] : undefined
  const matchesRecorded = recorded?.tag === entry.tag && recorded.appliedHash === row.hash
  return [
    ...(row.createdAt === entry.when
      ? []
      : [fault(entry.tag, `created_at ${row.createdAt} vs journal when ${entry.when}`)]),
    ...(row.hash === migrationSqlHash(entry.tag) || matchesRecorded
      ? []
      : [fault(entry.tag, 'db hash differs from sha256 of the SQL file on disk')]),
  ]
}

/** Applied rows against the journal, position by position. */
function continuityFaults(
  entries: readonly MigrationJournalEntry[],
  applied: readonly AppliedMigration[],
  check: JournalCheck,
): readonly MigrationJournalFault[] {
  if (applied.length !== entries.length) {
    return [
      {
        object: 'drizzle.__drizzle_migrations',
        detail: `row count ${applied.length} vs journal entries ${entries.length}`,
      },
    ]
  }
  return entries.flatMap((entry, position) =>
    appliedFaults(entry, applied[position], check),
  )
}

/**
 * The committed journal's own faults or, when it has none, its continuity with
 * the rows a database applied (ordered by `created_at`, then `id`). A journal
 * that is wrong on disk is reported alone: comparing a database with it only
 * repeats the fault once for every later entry.
 */
export function collectMigrationJournalFaults(
  applied: readonly AppliedMigration[],
): readonly MigrationJournalFault[] {
  const entries = readMigrationJournal()
  const onDisk = validateMigrationJournal(entries, listMigrationSqlTags())
  return onDisk.length > 0 ? onDisk : continuityFaults(entries, applied, 'strict')
}

/** Select an expected layout using the ledger alone, before inspecting any
 * objects. No other recorded edit qualifies. Both file digests are pinned. */
export function hasOriginalBetaJournal(applied: readonly AppliedMigration[]): boolean {
  const original = appliedMigrationHashes['1788840803209']
  const disk = legacyMigrations['0001_db_constructs']
  const row = applied[1]
  if (
    original.tag !== '0001_db_constructs' ||
    disk.when !== 1788840803209 ||
    row?.createdAt !== disk.when ||
    row.hash !== original.appliedHash ||
    migrationSqlHash(original.tag) !== disk.hash
  )
    return false
  // Check every other row strictly, including any later recorded exceptions.
  const entries = readMigrationJournal()
  return (
    entries[1]?.tag === original.tag &&
    validateMigrationJournal(entries, listMigrationSqlTags()).length === 0 &&
    continuityFaults(entries, applied, 'original-beta').length === 0
  )
}

/** Operator checkpoints follow the deploy runner's exact recorded hashes. */
export function deployedMigrationJournalHead(applied: readonly AppliedMigration[]) {
  const entries = readMigrationJournal()
  if (validateMigrationJournal(entries, listMigrationSqlTags()).length) return undefined
  if (continuityFaults(entries, applied, 'deployed').length) return undefined
  return entries.at(-1)
}
