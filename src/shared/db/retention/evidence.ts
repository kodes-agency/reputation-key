// Retention evidence — content-free deletion evidence rows (BQC-1.6).
// Local IDs, policy version, timestamps, counts, outcome, error code only.

import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { REPLY_SELECTION_EXPIRED_SUBJECT } from './reply-local-selection-retention'

/**
 * Retention policy version stamped on every evidence row.
 *   1 (BQC-1.6): initial 9-rule registry + reviews.purge lifecycle purges.
 *   2 (BQC-7.8): + audit_logs at the 365d audit horizon;
 *      + quarantine.ttl sweep subject; retention_runs documented
 *      indefinite-by-design (docs/operations/backup-and-lifecycle.md).
 *   3: + separately counted, seven-day guest abuse-pseudonym redaction.
 *   4: + 90-day terminal notification-digest batch evidence.
 *   5: + class-separated Guest recovery, private-text, and 24-month fact expiry.
 *   6: + canonical seven-day Guest network-pressure record deletion.
 *   7: + exact retired-generation local AI derivative erasure evidence.
 *   8: + scheduled, bounded Contact Request encrypted-material expiry evidence.
 *   9: − the event_consumer_receipts subject: a receipt is deleted with its
 *      outbox event (outbox_events.published), never by a rule of its own;
 *      + 24-month deletion of the counted Guest visit and the visit record.
 *  10: + review_source_observations.superseded_expired, the daily blanking of
 *      superseded observation copies past their clock, and the one-off
 *      operator prune of repeated observations
 *      (review_source_observations.repeats).
 *  11: + metric_readings.expired, the 24-month metric reading retention rule.
 *  12: + review_provider_snapshot_runs.superseded, the bounded deletion of
 *      snapshot runs and members outside the keep rule.
 *  13: + authorization_execution_permits.expired, the 30-day deletion of
 *      Google API permits that no reply's dispatch evidence reads.
 *  From 14 on, each released subject set is listed in
 *  RETENTION_SUBJECT_RELEASES, in actual release order.
 */
const LAST_POLICY_BEFORE_RELEASE_LEDGER = 13

/**
 * Subject sets released from policy 14 on. Each change in subjects takes the
 * next serial version; existing runs keep the version they were stamped with.
 *  14: + reply_selection.expired, the daily deletion of expired local reply
 *      selections (Property reply voice D).
 */
export const RETENTION_SUBJECT_RELEASES = Object.freeze([
  Object.freeze({
    policyVersion: 14,
    subjects: Object.freeze([REPLY_SELECTION_EXPIRED_SUBJECT]),
  }),
] as const)

export const RETENTION_POLICY_VERSION: number =
  RETENTION_SUBJECT_RELEASES[RETENTION_SUBJECT_RELEASES.length - 1]?.policyVersion ??
  LAST_POLICY_BEFORE_RELEASE_LEDGER

/**
 * What started a run. Only a scheduler firing proves scheduled completion; an
 * operator enqueue, a read-only trial and an isolated restore are recorded
 * apart.
 */
export type RetentionRunTrigger = 'scheduled' | 'operator' | 'trial' | 'restore'

const TRIGGER_LABELLED_SUBJECTS: ReadonlySet<string> = new Set(
  RETENTION_SUBJECT_RELEASES.flatMap(({ subjects }) => subjects),
)

/**
 * The evidence subject for one run. Scheduled runs of a released subject use
 * the bare subject, which is what scheduled completion is read from; every
 * other trigger gets its own `subject:trigger`. Subjects released before policy
 * 14 keep their single subject, so their existing evidence reads as before.
 */
export function retentionRunSubject(
  subject: string,
  trigger: RetentionRunTrigger,
): string {
  if (trigger === 'scheduled' || !TRIGGER_LABELLED_SUBJECTS.has(subject)) return subject
  return `${subject}:${trigger}`
}

export async function openRetentionRun(
  db: Database,
  subject: string,
  batchSize: number,
  startedAt: Date,
): Promise<string> {
  const rows = await db.execute(sql`
    INSERT INTO retention_runs (subject, started_at, batch_size, outcome, policy_version)
    VALUES (${subject}, ${startedAt}, ${batchSize}, 'completed', ${RETENTION_POLICY_VERSION})
    RETURNING id
  `)
  return (rows.rows[0] as { id: string }).id
}

export async function closeRetentionRun(
  db: Database,
  id: string,
  patch: Readonly<{
    finishedAt: Date
    batches?: number
    rowsDeleted?: number
    rowsRedacted?: number
    outcome: 'completed' | 'failed'
    errorCode?: string
  }>,
): Promise<void> {
  await db.execute(sql`
    UPDATE retention_runs SET
      finished_at = ${patch.finishedAt},
      batches = ${patch.batches ?? 0},
      rows_deleted = ${patch.rowsDeleted ?? 0},
      rows_redacted = ${patch.rowsRedacted ?? 0},
      outcome = ${patch.outcome},
      error_code = ${patch.errorCode ?? null},
      policy_version = ${RETENTION_POLICY_VERSION}
    WHERE id = ${id}
  `)
}

/**
 * Close a run as failed, best-effort (BQC-7.8, factored from the purge /
 * sweep call sites): the evidence write must never throw into the caller's
 * error path — the original error is the one that matters.
 */
export async function failRetentionRun(
  db: Database,
  id: string,
  finishedAt: Date,
  err: unknown,
): Promise<void> {
  await closeRetentionRun(db, id, {
    finishedAt,
    outcome: 'failed',
    errorCode: (err instanceof Error ? err.message : String(err)).slice(0, 200),
  }).catch(() => {})
}
