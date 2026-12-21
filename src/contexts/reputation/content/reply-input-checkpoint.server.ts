import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  collectMigrationJournalFaults,
  deployedMigrationJournalHead,
  readMigrationJournal,
} from '#/shared/db/migration-journal-order'

// The protected default, trigger and staged check are one checkpoint. A
// partially installed or disabled trigger cannot certify even an empty queue.
const ROTATION_BODY_SHA256 =
  '9254e597750310d1479759816fc5612d2279af76f36d3f76dcee8bfbb435482a'

async function appliedReplyMigrations(db: Pick<Database, 'execute'>) {
  const applied = await db.execute<{ hash: string; created_at: string }>(sql`
    SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY created_at,id
  `)
  return applied.rows.map((row) => ({
    hash: row.hash,
    createdAt: Number(row.created_at),
  }))
}

export async function matchingReplyJournalHead(db: Pick<Database, 'execute'>) {
  const faults = collectMigrationJournalFaults(await appliedReplyMigrations(db))
  return faults.length === 0 ? readMigrationJournal().at(-1) : undefined
}

export async function readReplyInputCheckpoint(
  db: Pick<Database, 'execute'>,
  purpose: 'restore' | 'backfill' = 'restore',
) {
  const head =
    purpose === 'backfill'
      ? deployedMigrationJournalHead(await appliedReplyMigrations(db))
      : await matchingReplyJournalHead(db)
  if (!head || head.idx < 170) throw new Error('Unsupported reply input journal')
  const result = await db.execute<{
    rotation: boolean
    guarded: boolean
    generated: boolean
    pending: boolean
    installed: boolean
    primary_db: boolean
  }>(sql`
    SELECT
      NOT pg_is_in_recovery() AND current_setting('session_replication_role') = 'origin' AS primary_db,
      EXISTS (SELECT FROM pg_trigger t JOIN pg_proc p ON t.tgfoid=p.oid
        WHERE t.tgrelid = source.id AND t.tgname = 'review_source_contents_reply_input_version'
          AND t.tgenabled = 'O' AND t.tgtype = 19 AND t.tgqual IS NULL AND t.tgnargs=0
          AND t.tgattr::text='' AND NOT t.tgisinternal
          AND p.oid = to_regprocedure('public.rotate_reply_input_version_v1()')
          AND p.proconfig = ARRAY['search_path=pg_catalog, public'] AND NOT p.prosecdef
          AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') = ${ROTATION_BODY_SHA256}) AS rotation,
      EXISTS (SELECT FROM pg_constraint WHERE conrelid=source.id AND conname='reply_input_version_present'
        AND contype='c' AND pg_get_expr(conbin,conrelid)='(reply_input_version IS NOT NULL)') AS guarded,
      EXISTS (SELECT FROM pg_attrdef d WHERE d.adrelid=source.id AND d.adnum=a.attnum
        AND pg_get_expr(d.adbin,d.adrelid)='gen_random_uuid()') AS generated,
      EXISTS (SELECT FROM pg_index i WHERE i.indrelid=source.id AND i.indisvalid AND i.indisready
        AND i.indexrelid=to_regclass('public.reply_input_pending_idx')
        AND pg_get_indexdef(i.indexrelid)='CREATE INDEX reply_input_pending_idx ON public.review_source_contents USING btree (organization_id, property_id, review_id) WHERE (reply_input_version IS NULL)') AS pending,
      (a.attnotnull OR a.atthasdef OR to_regprocedure('public.rotate_reply_input_version_v1()') IS NOT NULL
       OR EXISTS (SELECT FROM pg_constraint WHERE conrelid=source.id AND conname='reply_input_version_present')
       OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid=source.id AND tgname='review_source_contents_reply_input_version')) AS installed
    FROM (SELECT 'public.review_source_contents'::regclass AS id) source
    JOIN pg_attribute a ON a.attrelid=source.id AND a.attname='reply_input_version' AND NOT a.attisdropped
  `)
  const status = result.rows[0]
  if (!status?.primary_db || !status.pending)
    throw new Error('Missing reply input checkpoint')
  return {
    journalHead: head.tag,
    ready: status.rotation && status.guarded && status.generated,
    installed: status.installed,
  }
}
