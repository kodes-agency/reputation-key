// Expiry of local reply selections (Property reply voice D, subject
// `reply_selection.expired`).
//
// A selection can name wording that matches one star rating, so it lives no
// longer than its stored `expires_at`. Readers already treat it as gone at that
// instant; this removes the row. It never touches a Reply: the Reply keeps only
// an opaque selection ID with no reference back, and nothing cascades from a
// selection. Its own expiry runs whether reply history is on or off.
//
// Holds. The current hold policy is the Organization legal hold that rights
// erasure already refuses under (an unreleased
// operational_action_history_legal_holds row). A held selection stays in place
// but cannot be read, exported or used: a hold defers deletion and never
// restores permission. A row another transaction has locked is skipped and
// counted in the independent residual, so the run does not certify while it
// remains.
//
// Each batch is one statement: it walks (expires_at, selection_id) through
// reply_local_selections_expiry_idx, locks what it can, deletes the unheld rows
// and returns where it stopped. The next batch resumes after the last row it
// visited, so held rows never make a later batch read them again.

import { sql, type SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { DEFAULT_MAX_BATCHES_PER_RUN } from './execute-retention-rule'

export const REPLY_SELECTION_EXPIRED_SUBJECT = 'reply_selection.expired' as const

/** The index this expiry walks, and its exact column order. */
export const REPLY_SELECTION_EXPIRY_INDEX = 'reply_local_selections_expiry_idx'
export const REPLY_SELECTION_EXPIRY_ORDER = Object.freeze([
  'expires_at',
  'selection_id',
] as const)

const MAX_BATCH_SIZE = 5_000

export type ReplySelectionExpiryInput = Readonly<{
  /** Rows with `expires_at` at or before this instant are due. */
  cutoff: Date
  batchSize: number
  maxBatches?: number
}>

export type ReplySelectionExpiryResult = Readonly<{
  batches: number
  deleted: number
  /** Due rows left in place under an active legal hold. */
  held: number
  capped: boolean
}>

export type ReplySelectionResidual = Readonly<{
  /** Due rows still present with no active hold: work this run still owes. */
  unheld: number
  /** Due rows still present under an active hold. */
  held: number
}>

/** Organization legal hold over the row aliased `selection`. Static text only. */
const ACTIVE_HOLD = sql.raw(`EXISTS (
  SELECT 1 FROM operational_action_history_legal_holds AS hold
  WHERE hold.organization_id = selection.organization_id
    AND hold.released_at IS NULL
)`)

const ORDER = sql.raw(
  REPLY_SELECTION_EXPIRY_ORDER.map((column) => `selection.${column}`).join(', '),
)

type Cursor = Readonly<{ expiresAt: string; selectionId: string }>

type BatchOutcome = Readonly<{
  visited: number
  held: number
  deleted: number
  next: Cursor | null
}>

function retentionError(detail: string): Error {
  return new Error(`reply selection retention: ${detail}`)
}

function assertInput(input: ReplySelectionExpiryInput): number {
  const maxBatches = input.maxBatches ?? DEFAULT_MAX_BATCHES_PER_RUN
  if (!(input.cutoff instanceof Date) || Number.isNaN(input.cutoff.getTime()))
    throw retentionError('invalid cutoff')
  if (
    !Number.isInteger(input.batchSize) ||
    input.batchSize < 1 ||
    input.batchSize > MAX_BATCH_SIZE
  )
    throw retentionError('invalid batch size')
  if (!Number.isInteger(maxBatches) || maxBatches < 1)
    throw retentionError('invalid batch cap')
  return maxBatches
}

function count(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0)
    throw retentionError('unreadable count')
  return n
}

function batchStatement(cutoff: Date, batchSize: number, after: Cursor | null): SQL {
  // The cursor travels as PostgreSQL's own text, so no microsecond is lost.
  const resume = after
    ? sql`AND (selection.expires_at, selection.selection_id) > (${after.expiresAt}::timestamptz, ${after.selectionId}::uuid)`
    : sql``
  return sql`
    WITH candidate AS (
      SELECT selection.selection_id, selection.expires_at, ${ACTIVE_HOLD} AS held
      FROM reply_local_selections AS selection
      WHERE selection.expires_at <= ${cutoff} ${resume}
      ORDER BY ${ORDER}
      LIMIT ${batchSize}
      FOR UPDATE OF selection SKIP LOCKED
    ), removed AS (
      DELETE FROM reply_local_selections AS target
      USING candidate
      WHERE target.selection_id = candidate.selection_id AND NOT candidate.held
      RETURNING target.selection_id
    ), last_visited AS (
      SELECT expires_at, selection_id FROM candidate
      ORDER BY expires_at DESC, selection_id DESC
      LIMIT 1
    )
    SELECT
      (SELECT count(*) FROM candidate)::int AS visited,
      (SELECT count(*) FROM candidate WHERE held)::int AS held,
      (SELECT count(*) FROM removed)::int AS deleted,
      (SELECT expires_at::text FROM last_visited) AS last_expires_at,
      (SELECT selection_id::text FROM last_visited) AS last_selection_id
  `
}

async function runBatch(
  db: Database,
  cutoff: Date,
  batchSize: number,
  after: Cursor | null,
): Promise<BatchOutcome> {
  const result = await db.execute(batchStatement(cutoff, batchSize, after))
  const row = result.rows[0] as Record<string, unknown> | undefined
  if (!row) throw retentionError('no batch result')
  const visited = count(row.visited)
  const held = count(row.held)
  const deleted = count(row.deleted)
  if (held + deleted > visited) throw retentionError('inconsistent batch result')
  const expiresAt = row.last_expires_at
  const selectionId = row.last_selection_id
  if (visited > 0 && (typeof expiresAt !== 'string' || typeof selectionId !== 'string'))
    throw retentionError('no resume point')
  return {
    visited,
    held,
    deleted,
    next:
      visited > 0
        ? { expiresAt: String(expiresAt), selectionId: String(selectionId) }
        : null,
  }
}

/** Deletes due, unheld selections in bounded batches. A capped pass still owes work. */
export async function expireReplyLocalSelections(
  db: Database,
  input: ReplySelectionExpiryInput,
): Promise<ReplySelectionExpiryResult> {
  const maxBatches = assertInput(input)
  let batches = 0
  let deleted = 0
  let held = 0
  let after: Cursor | null = null
  for (;;) {
    if (batches >= maxBatches) return { batches, deleted, held, capped: true }
    const outcome = await runBatch(db, input.cutoff, input.batchSize, after)
    if (outcome.visited === 0) break
    batches += 1
    deleted += outcome.deleted
    held += outcome.held
    if (outcome.visited < input.batchSize) break
    after = outcome.next
  }
  return { batches, deleted, held, capped: false }
}

/**
 * Every due selection still present, read independently of the deletion walk:
 * no resume point, no skipped locks, no batch limit. Holds are counted apart.
 */
export async function countReplyLocalSelectionResidual(
  db: Database,
  cutoff: Date,
): Promise<ReplySelectionResidual> {
  if (!(cutoff instanceof Date) || Number.isNaN(cutoff.getTime()))
    throw retentionError('invalid cutoff')
  const result = await db.execute(sql`
    SELECT
      count(*) FILTER (WHERE NOT due.held)::int AS unheld,
      count(*) FILTER (WHERE due.held)::int AS held
    FROM (
      SELECT ${ACTIVE_HOLD} AS held
      FROM reply_local_selections AS selection
      WHERE selection.expires_at <= ${cutoff}
    ) AS due
  `)
  const row = result.rows[0] as Record<string, unknown> | undefined
  if (!row) throw retentionError('no residual result')
  return { unheld: count(row.unheld), held: count(row.held) }
}

export type ReplySelectionRetention = Readonly<{
  subject: typeof REPLY_SELECTION_EXPIRED_SUBJECT
  expire: typeof expireReplyLocalSelections
  countResidual: typeof countReplyLocalSelectionResidual
}>

/**
 * The released rule. Installed paths pass exactly this object; the sweep
 * refuses any other value, so no caller can substitute its own deletion.
 */
export const REPLY_SELECTION_RETENTION: ReplySelectionRetention = Object.freeze({
  subject: REPLY_SELECTION_EXPIRED_SUBJECT,
  expire: expireReplyLocalSelections,
  countResidual: countReplyLocalSelectionResidual,
})
