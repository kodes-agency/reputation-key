import { readyMeasurement } from './draft-measurement-authority'
import { sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Tx } from '#/shared/outbox/commit'
import {
  acceptedEditDistance,
  type DraftEditMetric,
} from '#/shared/domain/draft-measurement'

/** A saved Reply at one state revision. */
export type ReplyRevision = Readonly<{ id: string; stateRevision: number }>
/**
 * A Reply revision to look up: values, or the `id` and `state_revision`
 * columns of an outer `replies` row for a correlated read.
 */
export type ReplyRevisionLookup = Readonly<{
  id: string | AnyPgColumn<{ data: string; dataType: 'string' }>
  stateRevision: number | AnyPgColumn<{ data: number; dataType: 'number' }>
}>
/** One committed transition of the same Reply, under its row lock. */
export type ReplyChange = Readonly<{ before: ReplyRevision; after: ReplyRevision }>
/** The authenticated scope of an adoption, from the acceptance transaction. */
export type DraftWriterAdoption = Readonly<{
  /** The writer or its repair operation whose output was accepted. */
  operationId: string
  organizationId: string
  propertyId: string
  reviewId: string
  actorUserId: string
  /** The original `draft_request_key`. */
  requestKey: string
}>

/**
 * The generation in force at `revision`: the latest change at or before it,
 * then that change's own end. Never an earlier change. A legacy NULL, a
 * reached end or a cascaded generation means none.
 */
export const effectiveGenerationAt = (
  replyId: ReplyRevisionLookup['id'],
  revision: ReplyRevisionLookup['stateRevision'],
): SQL => sql`(
  SELECT CASE WHEN l.ends_before_revision IS NULL OR l.ends_before_revision > ${revision}::bigint
    THEN l.generation_id END
  FROM ai_draft_measurement_links l
  WHERE l.reply_id = ${replyId}::uuid AND l.reply_revision <= ${revision}::bigint
  ORDER BY l.reply_revision DESC LIMIT 1)`

/** The generation belongs to the Reply's own tenant and Review. */
const inReplyScope = (replyId: ReplyRevisionLookup['id']): SQL => sql`EXISTS (
  SELECT 1 FROM replies r WHERE r.id = ${replyId}::uuid
    AND r.organization_id = m.organization_id AND r.review_id = m.review_id)`

const ASSIGNMENT_FIELDS = {
  id: sql.raw('m.id'),
  baseReplyRevision: sql.raw('m.base_reply_revision'),
} as const
/** A field of the assigned generation a reader may see. */
export type DraftAssignmentField = keyof typeof ASSIGNMENT_FIELDS

/**
 * One field of the verified assignment at a revision, as a scalar subquery:
 * the generation in force there, still retained, of the Reply's own tenant
 * and Review, and adopted into this very Reply. NULL means none. The one read
 * for recovery, detail, replay, the acknowledgement, Undo, Submit and confirmed publication.
 */
export const draftAssignmentAt = (
  reply: ReplyRevisionLookup,
  field: DraftAssignmentField = 'id',
): SQL => sql`(
  SELECT ${ASSIGNMENT_FIELDS[field]} FROM ai_draft_measurements m
  WHERE m.id = ${effectiveGenerationAt(reply.id, reply.stateRevision)}
    AND m.adopted_reply_id = ${reply.id}::uuid AND m.adopted_at IS NOT NULL
    AND m.adopted_revision <= ${reply.stateRevision}::bigint AND ${inReplyScope(reply.id)})`

const isTransition = ({ before, after }: ReplyChange) =>
  before.id === after.id &&
  Number.isSafeInteger(before.stateRevision) &&
  Number.isSafeInteger(after.stateRevision) &&
  after.stateRevision > before.stateRevision

const idOf = (rows: readonly unknown[]) =>
  (rows[0] as { id: string | null } | undefined)?.id ?? null

/**
 * The verified assignment at a revision, for recovery, detail, replay and the
 * acknowledgement: a UUID is a live link, null is positively none.
 */
export async function readDraftMeasurementAssignment(
  tx: Tx,
  reply: ReplyRevision,
): Promise<string | null> {
  const result = await tx.execute(sql`SELECT ${draftAssignmentAt(reply)} AS id`)
  return idOf(result.rows)
}

/**
 * Sets the assignment from `after` on. Closes the link live at `before` once,
 * at `after`, and opens one only for a different non-null generation. A
 * non-advancing change writes nothing. No NULL link is ever written.
 */
async function replaceAssignment(
  tx: Tx,
  change: ReplyChange,
  generationId: string | null,
): Promise<void> {
  const { before, after } = change
  await tx.execute(sql`
    WITH live AS (
      SELECT l.reply_revision, l.generation_id FROM ai_draft_measurement_links l
      WHERE l.reply_id = ${before.id}::uuid AND l.reply_revision <= ${before.stateRevision}::bigint
      ORDER BY l.reply_revision DESC LIMIT 1
    ), current AS (
      SELECT ${effectiveGenerationAt(before.id, before.stateRevision)} AS generation_id
    ), closed AS (
      UPDATE ai_draft_measurement_links l SET ends_before_revision = ${after.stateRevision}::bigint
      FROM live
      WHERE l.reply_id = ${before.id}::uuid AND l.reply_revision = live.reply_revision
        AND l.generation_id IS NOT NULL AND l.ends_before_revision IS NULL
        AND l.generation_id IS DISTINCT FROM ${generationId}::uuid
      RETURNING l.reply_revision
    )
    INSERT INTO ai_draft_measurement_links (reply_id, reply_revision, generation_id)
    SELECT ${after.id}::uuid, ${after.stateRevision}::bigint, ${generationId}::uuid
    WHERE ${generationId}::uuid IS NOT NULL
      AND (SELECT generation_id FROM current) IS DISTINCT FROM ${generationId}::uuid
    ON CONFLICT (reply_id, reply_revision) DO NOTHING
  `)
}

/**
 * Adoption of a provider draft. Resolves the ready v3 generation through the
 * original writer (a repair resolves its writer parent) under the exact
 * tenant, Property, Review, actor and request, stamps adoption once and
 * assigns it to `after`. A replacement whose generation is unavailable still
 * ends the earlier assignment. Answers the assigned ID, or null.
 */
export async function adoptDraftWriterMeasurement(
  tx: Tx,
  change: ReplyChange,
  writer: DraftWriterAdoption,
): Promise<string | null> {
  if (!isTransition(change)) return readDraftMeasurementAssignment(tx, change.after)
  const { after } = change
  const adopted = await tx.execute(sql`
    UPDATE ai_draft_measurements m
    SET adopted_at = coalesce(m.adopted_at, transaction_timestamp()), superseded_at = NULL,
      adopted_reply_id = ${after.id}::uuid, adopted_revision = coalesce(m.adopted_revision, ${after.stateRevision}::bigint)
    ${readyMeasurement}
      AND coalesce(repair.id,root.id) = ${writer.operationId}::uuid
      AND m.request_key = lower(${writer.requestKey})
      AND m.organization_id = ${writer.organizationId} AND m.property_id = ${writer.propertyId}::uuid
      AND m.review_id = ${writer.reviewId}::uuid AND m.actor_user_id = ${writer.actorUserId}
      AND (m.adopted_reply_id IS NULL OR m.adopted_reply_id = ${after.id}::uuid)
      AND ${inReplyScope(after.id)}
    RETURNING m.id
  `)
  const generationId = idOf(adopted.rows)
  await replaceAssignment(tx, change, generationId)
  return generationId
}

/**
 * An accepted local or library choice, a confirmed disposal or a verified
 * return to an unmeasured state: ends the live assignment at `after`.
 */
export async function endDraftMeasurementAssignment(
  tx: Tx,
  change: ReplyChange,
): Promise<void> {
  if (isTransition(change)) await replaceAssignment(tx, change, null)
}

/**
 * A verified one-step restoration to `predecessorRevision` of the same Reply.
 * Reassigns what was in force there, only if still retained and adopted into
 * this Reply; an unmeasured predecessor ends the live assignment. Answers the
 * assigned ID, or null.
 */
export async function restoreDraftMeasurementAssignment(
  tx: Tx,
  change: ReplyChange,
  predecessorRevision: number,
): Promise<string | null> {
  const { after } = change
  if (
    !isTransition(change) ||
    !Number.isSafeInteger(predecessorRevision) ||
    predecessorRevision < 1 ||
    predecessorRevision >= after.stateRevision
  )
    return readDraftMeasurementAssignment(tx, after)
  const result = await tx.execute(
    sql`SELECT ${draftAssignmentAt({ id: after.id, stateRevision: predecessorRevision })} AS id`,
  )
  const generationId = idOf(result.rows)
  await replaceAssignment(tx, change, generationId)
  return generationId
}

/**
 * Submit: the assignment comes from the locked Reply, never the browser. The
 * first submission is recorded once; the distance only for that generation
 * and the exact predecessor pair, otherwise unknown.
 */
export async function submitDraftMeasurementAssignment(
  tx: Tx,
  change: ReplyChange,
  metric?: DraftEditMetric,
): Promise<void> {
  const { before, after } = change
  if (!isTransition(change)) return
  const generationId = await readDraftMeasurementAssignment(tx, after)
  if (!generationId) return
  const distance = acceptedEditDistance(metric, before, generationId)
  await tx.execute(sql`
    UPDATE ai_draft_measurements m
    SET submitted_at = coalesce(m.submitted_at, transaction_timestamp()),
      submitted_revision = CASE WHEN m.submitted_at IS NULL THEN ${after.stateRevision}::bigint ELSE m.submitted_revision END,
      edit_distance = CASE WHEN m.submitted_at IS NULL THEN ${distance}::double precision ELSE m.edit_distance END,
      edited_before_submit = CASE WHEN m.submitted_at IS NULL THEN ${distance === null ? null : distance > 0}::boolean ELSE m.edited_before_submit END
    WHERE m.id = ${generationId}::uuid
  `)
}

/**
 * Only after the Google observation confirmed the submitted chain: counts
 * publication once on the assignment in force at the submitted revision.
 */
export async function publishDraftMeasurementAssignment(
  tx: Tx,
  submitted: ReplyRevision,
): Promise<void> {
  await tx.execute(sql`
    UPDATE ai_draft_measurements m SET published_at = coalesce(m.published_at, transaction_timestamp())
    WHERE m.id = ${draftAssignmentAt(submitted)}
      AND m.submitted_at IS NOT NULL AND m.submitted_revision <= ${submitted.stateRevision}::bigint
  `)
}
