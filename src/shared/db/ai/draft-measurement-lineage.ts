import { sql } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import type { DraftEditMetric } from '#/shared/domain/draft-measurement'
import { effectiveGenerationAt } from './draft-measurement-assignment'

// Legacy (v1/v2) writers, kept until D's writer cutover. Their readers honour
// interval ends, so an assignment closed by the v3 writers is never reopened,
// and none of them can select or adopt a v3 generation.

type Revision = Readonly<{ id: string; stateRevision: number }>

/** A NULL change carries no end; a later close still bounds a replaced generation. */
const replaceChange = sql`generation_id = excluded.generation_id,
  ends_before_revision = CASE WHEN excluded.generation_id IS NULL THEN NULL
    ELSE ai_draft_measurement_links.ends_before_revision END`

export async function adoptDraftMeasurement(
  tx: Tx,
  operationId: string,
  reply: Revision,
): Promise<void> {
  await tx.execute(sql`
    WITH adopted AS (
      UPDATE ai_draft_measurements m SET adopted_at = coalesce(adopted_at, transaction_timestamp()),
        superseded_at = NULL, adopted_reply_id = ${reply.id}::uuid, adopted_revision = coalesce(adopted_revision, ${reply.stateRevision})
      WHERE m.operation_id = coalesce((SELECT rewrite_parent_operation_id FROM ai_operations WHERE id = ${operationId}::uuid), ${operationId}::uuid)
        AND m.outcome = 'ready' AND m.contract <> 'v3'
      RETURNING id
    ) INSERT INTO ai_draft_measurement_links (reply_id, reply_revision, generation_id)
      SELECT ${reply.id}::uuid, ${reply.stateRevision}, (SELECT id FROM adopted)
      WHERE ${effectiveGenerationAt(reply.id, reply.stateRevision)} IS DISTINCT FROM (SELECT id FROM adopted)
      ON CONFLICT (reply_id, reply_revision) DO UPDATE SET ${replaceChange}
  `)
}

/**
 * A restore may select only a generation already adopted into this very reply.
 * A browser identity can never detach or switch a live v3 assignment.
 */
export async function carryDraftMeasurement(
  tx: Tx,
  before: Revision,
  after: Revision,
  restore?: string | null,
): Promise<void> {
  if (restore === undefined) return
  await tx.execute(sql`
    WITH prior AS (
      SELECT ${effectiveGenerationAt(before.id, before.stateRevision)} AS generation_id
    ), restored AS (
      SELECT id FROM ai_draft_measurements
      WHERE id = ${restore}::uuid AND adopted_reply_id = ${after.id}::uuid AND contract <> 'v3'
    )
    INSERT INTO ai_draft_measurement_links (reply_id, reply_revision, generation_id)
    SELECT ${after.id}::uuid, ${after.stateRevision}, (SELECT id FROM restored)
    WHERE (SELECT generation_id FROM prior) IS DISTINCT FROM (SELECT id FROM restored)
      AND NOT EXISTS (SELECT 1 FROM ai_draft_measurements v3
        WHERE v3.id = (SELECT generation_id FROM prior) AND v3.contract = 'v3')
    ON CONFLICT (reply_id, reply_revision) DO UPDATE SET ${replaceChange}
  `)
}

export async function submitDraftMeasurement(
  tx: Tx,
  before: Revision,
  submitted: Revision,
  metric?: DraftEditMetric,
): Promise<void> {
  // Untrusted numbers are never used unless the complete browser revision matches.
  const valid =
    metric?.replyId === before.id &&
    metric.replyRevision === before.stateRevision &&
    typeof metric.distance === 'number' &&
    Number.isFinite(metric.distance) &&
    metric.distance >= 0 &&
    metric.distance <= 1
  await tx.execute(sql`
    UPDATE ai_draft_measurements m
    SET submitted_at = coalesce(submitted_at, transaction_timestamp()),
      submitted_revision = CASE WHEN submitted_at IS NULL THEN ${submitted.stateRevision} ELSE submitted_revision END,
      edit_distance = CASE WHEN submitted_at IS NULL AND m.id = ${valid ? metric?.generationId : null}::uuid THEN ${valid ? metric?.distance : null}::double precision ELSE edit_distance END,
      edited_before_submit = CASE WHEN submitted_at IS NULL AND m.id = ${valid ? metric?.generationId : null}::uuid THEN ${valid ? metric!.distance! > 0 : null}::boolean ELSE edited_before_submit END
    WHERE m.id = ${effectiveGenerationAt(before.id, submitted.stateRevision)}
  `)
}

/** Called only after the Google observation has confirmed the publication attempt. */
export async function publishDraftMeasurement(tx: Tx, reply: Revision): Promise<void> {
  await tx.execute(sql`
    UPDATE ai_draft_measurements m SET published_at = coalesce(published_at, transaction_timestamp())
    WHERE m.id = ${effectiveGenerationAt(reply.id, reply.stateRevision)} AND m.submitted_at IS NOT NULL
  `)
}

/** A browser Undo can change measurement for identical text without forcing a save. */
export function submittedMeasurementIdentity(
  before: Revision,
  metric?: DraftEditMetric,
): string | null | undefined {
  return metric?.replyId === before.id && metric.replyRevision === before.stateRevision
    ? metric.generationId
    : undefined
}
