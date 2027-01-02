import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from 'pg'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { isMigrationJournalMatched } from '#/shared/health/readiness'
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
const CONTRACTIONS = [
  '0156_ai_operations_drop_handshake_columns',
  '0157_drop_legacy_ratings_feedback',
  '0160_drop_inbox_handling_cycle_heads',
  '0161_drop_notification_category_defaults',
  '0162_google_performance_keywords_permit_start',
  '0175_reply_repair_faults',
  '0177_ai_draft_stage_index',
  '0178_ai_draft_first_index',
  '0179_ai_draft_repair_index',
  '0180_review_reply_input_rotation',
  '0181_reply_input_scope_index',
  '0182_reply_selection_source_guard',
  '0184_reply_delivery_protection',
  '0186_reply_v3_measurement_contract',
  '0190_google_connector_owner_tokens',
  '0191_local_reply_details',
  '0192_google_connector_owner_whitespace',
  '0193_google_connector_cleanup_scope',
  '0195_modern_timezone_names',
  '0196_fill_property_inbox_start',
]

// Frozen order, columns, predicates and uniqueness. Only these existed outside
// the journal. A later index can reference a new column only in its predicate.
const ADOPTED_INDEXES = [
  "review_provider_snapshot_runs_completed_property_idx review_provider_snapshot_runs organization_id property_id source_epoch WHERE state = 'completed'",
  'metric_readings_property_idx metric_readings property_id',
  'metric_readings_portal_only_idx metric_readings portal_id',
  'metric_readings_group_only_idx metric_readings group_id',
  'metric_readings_org_prop_version_event_idx metric_readings organization_id property_id definition_version_id event_at',
  'guest_responses_retention_deadline_idx guest_responses retention_deadline',
  'scan_events_created_at_idx scan_events created_at',
  'scan_events_ip_hash_redaction_idx scan_events created_at WHERE ip_hash IS NOT NULL',
  'scan_events_session_id_redaction_idx scan_events created_at WHERE session_id IS NOT NULL',
  'guest_qualified_scans_occurred_at_idx guest_qualified_scans occurred_at',
  'outbox_events_published_at_idx outbox_events published_at',
  'notifications_coalesced_latest_at_idx notifications coalesced_latest_at WHERE coalesced_latest_at IS NOT NULL',
  'notification_email_queue_created_at_idx notification_email_queue created_at',
  'resend_webhook_deliveries_retention_idx resend_webhook_deliveries applied_at',
  'recent_activity_entries_created_at_idx recent_activity_entries created_at',
  'audit_logs_created_at_idx audit_logs created_at',
  'review_provider_subjects_last_seen_run_idx review_provider_subjects last_seen_snapshot_run_id',
  'authorization_execution_permits_created_at_idx authorization_execution_permits created_at',
  "ai_review_analysis_backlog_claimed_idx ai_review_analysis_backlog claimed_until WHERE state = 'claimed'",
]
const DEPLOY_INDEXES = [
  "ai_review_analysis_backlog_age_ready_idx ai_review_analysis_backlog organization_id property_id priority reviewed_at analysis_sequence WHERE state = 'queued'",
  'reply_input_pending_idx review_source_contents organization_id property_id review_id WHERE reply_input_version IS NULL',
  'UNIQUE ai_draft_stage_unique ai_operations organization_id actor_user_id draft_request_key draft_stage WHERE draft_stage IS NOT NULL',
  'UNIQUE ai_draft_first_unique ai_operations organization_id actor_user_id draft_request_key WHERE draft_is_first = true',
  'UNIQUE ai_draft_repair_unique ai_operations repair_parent_operation_id WHERE repair_parent_operation_id IS NOT NULL',
  'UNIQUE reply_input_version_scope_unique review_source_contents organization_id property_id review_id reply_input_version',
]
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

vi.mock('#/shared/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/shared/db/pool')>()),
  getPool: () => lease.pool,
}))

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

function definition(spec: (typeof indexes)[number]) {
  const predicate = spec.predicate?.replaceAll('"', '')
  return [
    ...(spec.unique ? ['UNIQUE'] : []),
    spec.name,
    spec.table,
    ...spec.columns,
    ...(predicate ? ['WHERE', predicate] : []),
  ].join(' ')
}

it('adopts runtime-created auth tables and existing indexes without rebuilding them', async () => {
  expect(indexes.map(definition)).toEqual([
    ...ADOPTED_INDEXES.slice(0, 18),
    DEPLOY_INDEXES[0],
    ADOPTED_INDEXES[18],
    ...DEPLOY_INDEXES.slice(1),
  ])
  run('scripts/better-auth-schema.ts', {})
  const client = new Client({ connectionString: url })
  await client.connect()
  const adopted: ConcurrentIndexSpec[] = []
  try {
    await migrateJournal(client, folder)
    expect(
      (await client.query('SELECT 1 FROM review_source_contents LIMIT 1')).rows,
    ).toEqual([])
    expect(
      (
        await client.query(`SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'review_source_contents'
      AND column_name IN ('organization_id', 'property_id', 'review_id', 'reply_input_version')
      ORDER BY column_name`)
      ).rows.map(({ column_name }) => column_name),
    ).toEqual(['organization_id', 'property_id', 'review_id'])
    adopted.push(...indexes.filter((spec) => ADOPTED_INDEXES.includes(definition(spec))))
    for (const spec of adopted) {
      expect((await buildConcurrentIndex(client, spec)).ok, spec.name).toBe(true)
    }
  } finally {
    await client.end()
  }
  expect(adopted).toHaveLength(19)
  expect(indexes.filter((spec) => !adopted.includes(spec)).map(definition)).toEqual(
    DEPLOY_INDEXES,
  )
  await lease.pool.query(
    `INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('adopted-user', 'Adopted', 'adopted@example.com', true)`,
  )
  const before = await objectIds(adopted)
  expect(before).toHaveLength(AUTH_TABLES.length + adopted.length)

  await expect(isMigrationJournalMatched()).resolves.toBe(false)
  const output = deploy()
  await expect(isMigrationJournalMatched()).resolves.toBe(true)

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
  ).toEqual(CONTRACTIONS)
  expect(
    await lease.pool.query('SELECT to_regclass(\'public."organizationRole"\') AS role'),
  ).toMatchObject({ rows: [{ role: null }] })
  expect(await readStructure(url)).toBe(
    readFileSync(new URL('./structure.sql', import.meta.url), 'utf8'),
  )

  const installed = await objectIds(indexes)
  expect(installed).toHaveLength(AUTH_TABLES.length + indexes.length)
  expect(
    (
      await lease.pool.query(
        `SELECT indexrelid FROM pg_index JOIN pg_class ON indexrelid = pg_class.oid
    WHERE relname = ANY($1) AND NOT (indisvalid AND indisready)`,
        [indexes.map((i) => i.name)],
      )
    ).rows,
  ).toEqual([])
  deploy()
  expect(await objectIds(indexes)).toEqual(installed)
}, 300_000)
