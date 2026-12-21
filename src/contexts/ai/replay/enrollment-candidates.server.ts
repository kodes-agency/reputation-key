import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import { insertOutboxRow } from '#/shared/outbox/commit'
import type { AiAdmissionLane } from '../domain/admission-lanes'
import { aiReviewAnalysisBackfillRequested } from '../domain/events'
import type { ReviewAnalysisEnrollmentFence } from './contracts'
import { AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE } from './contracts'
import { ANALYSABLE_REVIEW_SQL } from './reopen-store.server'
import { lockReviewAnalysisPropertyFence } from '../analysis/review-analysis-property-fence.server'
import { insertBacklogEntry } from './backlog-store.server'
import { rowValues } from './row-values.server'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Row = Readonly<Record<string, unknown>>
type Scope = Readonly<{ organizationId: string; propertyId: string }>

const { safeInteger: integer } = rowValues(
  (field) => `Review Analysis enrollment read an invalid ${field}`,
)

/**
 * The reviews an enrollment snapshots and replays: current, unanalysed since
 * the authorization started, and analysable. Expects the `review` alias.
 */
function eligibleReviewsSql(
  input: Scope & Readonly<{ sourceEpoch: number; analysisStartSequence: number }>,
) {
  return sql`
    FROM reviews AS review
    WHERE review.organization_id = ${input.organizationId}
      AND review.property_id = ${input.propertyId}::uuid
      AND review.source_epoch = ${input.sourceEpoch}
      AND review.source_revision >= 1
      AND review.analysis_sequence <= ${input.analysisStartSequence}
      -- Keep the content check correlated by review ID. After a bulk import
      -- a tenant join can rescan the entire Property once per candidate until
      -- PostgreSQL updates its statistics.
      AND (SELECT ${ANALYSABLE_REVIEW_SQL})
  `
}

/** Count and digest of the eligible revision set an enrollment pins. */
export async function eligibleRevisionSnapshot(
  tx: Tx,
  input: Scope &
    Readonly<{
      sourceEpoch: number
      analysisStartSequence: number
      enrollmentId?: string
    }>,
): Promise<{ count: number; digest: string }> {
  // Sequence allocation removes a candidate from the remaining set. Include
  // committed pages in the snapshot so restarting never loses their evidence.
  const pinned =
    input.enrollmentId === undefined
      ? sql``
      : sql`
    UNION
    SELECT event.payload->>'reviewId' AS review_id,
           (event.payload->>'sourceRevision')::bigint AS source_revision
    FROM outbox_events AS event
    WHERE event.organization_id = ${input.organizationId}
      AND event.property_id = ${input.propertyId}
      AND event.payload->>'correlationId' = ${input.enrollmentId}
      AND (event.payload->>'sourceEpoch')::bigint = ${input.sourceEpoch}
      AND event.event_type = 'ai.review_analysis.backfill_requested'
  `
  const result = await tx.execute(sql`
    SELECT count(*)::bigint AS count,
           encode(
             sha256(
               convert_to(
                 COALESCE(
                   string_agg(
                     population.review_id || ':' || population.source_revision::text,
                     ',' ORDER BY population.review_id
                   ),
                   ''
                 ),
                 'UTF8'
               )
             ),
             'hex'
           ) AS digest
    FROM (
      SELECT review.id::text AS review_id, review.source_revision
      ${eligibleReviewsSql(input)}
      ${pinned}
    ) AS population
  `)
  const row = result.rows[0] as Row | undefined
  if (!row) throw new Error('Review Analysis enrollment snapshot returned no row')
  return { count: integer(row.count, 'snapshot count', 0), digest: String(row.digest) }
}

export type ReplayCandidate = Readonly<{ reviewId: string; sourceRevision: number }>

/** Whether one review is still in the eligible set, read without a lock. */
export async function isReplayCandidate(
  executor: Pick<Database, 'execute'>,
  input: Readonly<{
    scope: Scope
    fence: ReviewAnalysisEnrollmentFence
    reviewId: string
  }>,
): Promise<boolean> {
  const { scope, fence } = input
  const result = await executor.execute(sql`
    SELECT EXISTS (
      SELECT 1
      ${eligibleReviewsSql({
        ...scope,
        sourceEpoch: fence.sourceEpoch,
        analysisStartSequence: fence.analysisStartSequence,
      })}
        AND review.id = ${input.reviewId}::uuid
    ) AS eligible
  `)
  return (result.rows[0] as Row | undefined)?.eligible === true
}

/**
 * Lock the next page of reviews to replay, the newest first: the drain works
 * history by age, so the reviews it wants first must be the first it is
 * given. With `reviewId`, the page is that one review, or empty when it is no
 * longer eligible. The start-sequence predicate is the durable cursor:
 * committed reviews cannot be selected again. The fence is taken again first,
 * a no-op once the caller holds it, so candidates are never locked ahead of
 * the Property.
 */
export async function selectReplayCandidates(
  tx: Tx,
  input: Readonly<{
    scope: Scope
    fence: ReviewAnalysisEnrollmentFence
    reviewId?: string
  }>,
): Promise<ReadonlyArray<ReplayCandidate>> {
  const { scope, fence } = input
  await lockReviewAnalysisPropertyFence(tx, scope)
  const only =
    input.reviewId === undefined ? sql`` : sql`AND review.id = ${input.reviewId}::uuid`
  const candidates = await tx.execute(sql`
    SELECT review.id, review.source_revision
    ${eligibleReviewsSql({
      ...scope,
      sourceEpoch: fence.sourceEpoch,
      analysisStartSequence: fence.analysisStartSequence,
    })}
      ${only}
    ORDER BY (
      SELECT content.reviewed_at
      FROM review_source_contents AS content
      WHERE content.review_id = review.id
        AND content.organization_id = review.organization_id
        AND content.property_id = review.property_id
    ) DESC NULLS LAST, review.id
    LIMIT ${AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE}
    FOR UPDATE OF review
  `)
  return candidates.rows.map((raw) => {
    const candidate = raw as Row
    return {
      reviewId: String(candidate.id),
      sourceRevision: integer(candidate.source_revision, 'source revision', 1),
    }
  })
}

/**
 * Pin locked candidates to fresh sequences and request their backfill, all in
 * the caller's transaction: a page commits whole or not at all. With
 * `backlogPriority`, each pinned review is also queued in the backlog under
 * its backfill event's id, so the drain can take it before the outbox relay
 * delivers the event; that delivery then finds it queued already. Returns the
 * number replayed.
 */
export async function pinReplayCandidates(
  tx: Tx,
  input: Readonly<{
    scope: Scope
    fence: ReviewAnalysisEnrollmentFence
    enrollmentId: string
    occurredAt: Date
    candidates: ReadonlyArray<ReplayCandidate>
    backlogPriority?: AiAdmissionLane
  }>,
): Promise<number> {
  const { scope, fence } = input
  for (const candidate of input.candidates) {
    const allocated = await tx.execute(sql`
      SELECT lock_review_ai_analysis_head_v1(
        ${scope.organizationId},
        ${scope.propertyId}::uuid,
        ${fence.sourceEpoch}
      ) AS sequence
    `)
    const sequence = integer(
      (allocated.rows[0] as Row | undefined)?.sequence,
      'allocated analysis sequence',
      1,
    )
    const updated = await tx.execute(sql`
      UPDATE reviews
      SET analysis_sequence = ${sequence}
      WHERE organization_id = ${scope.organizationId}
        AND property_id = ${scope.propertyId}::uuid
        AND id = ${candidate.reviewId}::uuid
        AND source_epoch = ${fence.sourceEpoch}
        AND source_revision = ${candidate.sourceRevision}
        AND analysis_sequence <= ${fence.analysisStartSequence}
    `)
    if (updated.rowCount !== 1) {
      throw new Error('Review Analysis enrollment candidate changed while locked')
    }
    const event = aiReviewAnalysisBackfillRequested({
      organizationId: organizationId(scope.organizationId),
      propertyId: propertyId(scope.propertyId),
      reviewId: reviewId(candidate.reviewId),
      sourceEpoch: fence.sourceEpoch,
      sourceRevision: candidate.sourceRevision,
      analysisSequence: sequence,
      occurredAt: input.occurredAt,
      correlationId: input.enrollmentId,
    })
    await insertOutboxRow(tx, event, { recordedAt: input.occurredAt })
    if (input.backlogPriority !== undefined) {
      await insertBacklogEntry(tx, {
        eventEnvelopeId: event.eventId,
        organizationId: event.organizationId,
        propertyId: event.propertyId,
        reviewId: event.reviewId,
        sourceEpoch: event.sourceEpoch,
        sourceRevision: event.sourceRevision,
        analysisSequence: event.analysisSequence,
        origin: 'backfill',
        priority: input.backlogPriority,
        nowEpochMillis: input.occurredAt.getTime(),
      })
    }
  }
  return input.candidates.length
}
