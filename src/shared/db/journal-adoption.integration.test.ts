import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from 'pg'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { dropTestDatabase } from '#/shared/testing/drop-test-database'
import { testEnvironment } from '#/shared/testing/test-environment'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import { buildConcurrentIndex } from './concurrent-index-migration'
import {
  type ConcurrentIndexSpec,
  journalConcurrentIndex,
} from './journal-concurrent-index'
import { migrateJournal } from './migrate-journal.server'
import { readMigrationJournal } from './migration-journal-order'
import { readStructure } from './structure.server'

// A database deployed before the journal owned Better Auth's tables and the
// concurrent indexes: the pinned runtime created the auth tables, the journal
// stopped at 0132 and a separate step built the indexes. The deploy must record
// those files without recreating, dropping or rebuilding anything.

const ADOPTED_FROM = 133
// Reviewed contraction migrations after the adoption point. Each one names, in
// its migrate:contract header, the release that stopped using what it removes.
const CONTRACTIONS: ReadonlySet<string> = new Set([
  '0156_ai_operations_drop_handshake_columns',
  '0157_drop_legacy_ratings_feedback',
  '0160_drop_inbox_handling_cycle_heads',
  '0161_drop_notification_category_defaults',
  '0162_google_performance_keywords_permit_start',
])
const AUTH_TABLES = [
  'user',
  'session',
  'account',
  'verification',
  'organization',
  'member',
  'invitation',
]

let maintenance: TestLease
let name: string
let url: string
let lease: TestLease
let folder: string

const entries = readMigrationJournal()
const indexes = entries.flatMap(({ idx, tag }) => {
  if (idx < ADOPTED_FROM) return []
  const spec = journalConcurrentIndex(
    readFileSync(new URL(`../../../drizzle/${tag}.sql`, import.meta.url), 'utf8'),
  )
  return spec ? [spec] : []
})

beforeAll(async () => {
  maintenance = await acquireTestLease(getEnv().DATABASE_URL)
  name = `test_adoption_${randomUUID().replaceAll('-', '')}`
  await maintenance.pool.query(`CREATE DATABASE "${name}"`)
  const target = new URL(getEnv().DATABASE_URL)
  target.pathname = `/${name}`
  url = target.toString()
  lease = await acquireTestLease(url)
  folder = mkdtempSync(join(tmpdir(), 'journal-adoption-'))
  cpSync('drizzle', folder, { recursive: true })
  const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
    entries: { idx: number }[]
  }
  writeFileSync(
    join(folder, 'meta/_journal.json'),
    JSON.stringify({
      ...journal,
      entries: journal.entries.filter(({ idx }) => idx < ADOPTED_FROM),
    }),
  )
}, 60_000)

afterAll(async () => {
  await lease?.release()
  if (name) await dropTestDatabase(maintenance.pool, name)
  await maintenance?.release()
  if (folder) rmSync(folder, { recursive: true, force: true })
})

function run(script: string, env: Record<string, string>) {
  return execFileSync(process.execPath, ['--import', 'tsx', script], {
    env: { ...process.env, ...testEnvironment(), DATABASE_URL: url, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  }).toString('utf8')
}

function deploy() {
  return run('scripts/migrate-deploy.ts', {
    DATABASE_URL_POOLER: url,
    DEPLOY_MIGRATE: '1',
    REVIEW_PROVIDER_SUBJECT_HMAC_MIGRATOR_KEYS: `v1:${'cd'.repeat(32)}`,
  })
}

async function objectIds(adopted: readonly ConcurrentIndexSpec[]) {
  const { rows } = await lease.pool.query<{ relname: string; oid: string }>(
    'SELECT relname, oid::text FROM pg_class WHERE relname = ANY($1) ORDER BY relname',
    [[...AUTH_TABLES, ...adopted.map((spec) => spec.name)]],
  )
  return rows
}

// The separate step could only build an index whose columns the 0132 schema
// already had. An index on a column that a later journal file adds is built by
// the deploy itself, after that file; the structure check below covers it.
async function buildableAtAdoption(client: Client, spec: ConcurrentIndexSpec) {
  const { rows } = await client.query<{ present: number }>(
    `SELECT count(*)::int AS present FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND column_name = ANY($2)`,
    [spec.table, spec.columns],
  )
  return rows[0]?.present === spec.columns.length
}

it('adopts runtime-created auth tables and existing indexes without rebuilding them', async () => {
  expect(indexes).toHaveLength(20)
  run('scripts/better-auth-schema.ts', {})
  const client = new Client({ connectionString: url })
  await client.connect()
  const adopted: ConcurrentIndexSpec[] = []
  try {
    await migrateJournal(client, folder)
    for (const spec of indexes) {
      if (await buildableAtAdoption(client, spec)) adopted.push(spec)
    }
    for (const spec of adopted) {
      expect((await buildConcurrentIndex(client, spec)).ok, spec.name).toBe(true)
    }
  } finally {
    await client.end()
  }
  expect(
    indexes.filter((spec) => !adopted.includes(spec)).map((spec) => spec.name),
  ).toEqual(['ai_review_analysis_backlog_age_ready_idx'])
  await lease.pool.query(
    `INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('adopted-user', 'Adopted', 'adopted@example.com', true)`,
  )
  const before = await objectIds(adopted)
  expect(before).toHaveLength(AUTH_TABLES.length + adopted.length)

  const output = deploy()

  expect(output).toContain('"missingTables":[],"missingColumns":[]')
  expect(await objectIds(adopted)).toEqual(before)
  expect(
    (await lease.pool.query('SELECT email FROM "user" WHERE id = $1', ['adopted-user']))
      .rows,
  ).toEqual([{ email: 'adopted@example.com' }])
  const applied = await lease.pool.query<{ is_contract: boolean }>(
    'SELECT is_contract FROM drizzle.__drizzle_migrations ORDER BY created_at',
  )
  expect(applied.rows).toHaveLength(entries.length)
  // Expands only, apart from the reviewed contractions named in CONTRACTIONS:
  // every other migration leaves the previous image ready after this deploy.
  expect(
    applied.rows
      .slice(ADOPTED_FROM)
      .flatMap(({ is_contract }, offset) =>
        is_contract ? [entries[ADOPTED_FROM + offset]?.tag] : [],
      ),
  ).toEqual(
    entries
      .slice(ADOPTED_FROM)
      .flatMap(({ tag }) => (CONTRACTIONS.has(tag) ? [tag] : [])),
  )
  expect(
    await lease.pool.query('SELECT to_regclass(\'public."organizationRole"\') AS role'),
  ).toMatchObject({ rows: [{ role: null }] })
  expect(await readStructure(url)).toBe(
    readFileSync(new URL('./structure.sql', import.meta.url), 'utf8'),
  )

  deploy()
  expect(await objectIds(adopted)).toEqual(before)
}, 300_000)
