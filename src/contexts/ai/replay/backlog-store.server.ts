import { and, eq, sql, type SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { aiReviewAnalysisBacklog } from '#/shared/db/schema'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type {
  AiReviewAnalysisBacklogEntry,
  AiReviewAnalysisBacklogOrigin,
  AiReviewAnalysisBacklogPort,
} from './contracts'
import { isAiAdmissionLane, type AiAdmissionLane } from '../domain/admission-lanes'
import {
  planReviewAnalysisHandOut,
  reviewAnalysisStage,
  reviewAnalysisStageRange,
  type ReviewAnalysisBacklogHead,
  type ReviewAnalysisHandOut,
} from '../domain/review-analysis-stages'
import { rowValues } from './row-values.server'

type BacklogRow = Readonly<{
  event_envelope_id: string
  organization_id: string
  property_id: string
  review_id: string
  source_epoch: number | string
  source_revision: number | string
  analysis_sequence: number | string
  origin: string
  priority: string
  attempts: number | string
  first_started_at: Date | string
  reviewed_at?: Date | string | null
}>

type HeadRow = Readonly<{
  organization_id: string
  property_id: string
  priority: string
  reviewed_at: Date | string | null
}>

const ORIGINS: ReadonlySet<string> = new Set<AiReviewAnalysisBacklogOrigin>([
  'historical_onboarding',
  'backfill',
  'deferred_live',
])
const PRIORITIES: ReadonlySet<string> = new Set<AiAdmissionLane>([
  'background',
  'interactive',
])

const { safeInteger, epochMillis: instant } = rowValues(
  (field) => `AI review analysis backlog ${field} is invalid`,
)

function mapEntry(row: BacklogRow): AiReviewAnalysisBacklogEntry {
  if (!ORIGINS.has(row.origin) || !PRIORITIES.has(row.priority)) {
    throw new Error('AI review analysis backlog row has an unknown classification')
  }
  return {
    eventEnvelopeId: row.event_envelope_id,
    organizationId: organizationId(row.organization_id),
    propertyId: propertyId(row.property_id),
    reviewId: reviewId(row.review_id),
    sourceEpoch: safeInteger(row.source_epoch, 'source epoch'),
    sourceRevision: safeInteger(row.source_revision, 'source revision', 1),
    analysisSequence: safeInteger(row.analysis_sequence, 'analysis sequence', 1),
    origin: row.origin as AiReviewAnalysisBacklogOrigin,
    priority: row.priority as AiAdmissionLane,
    attempts: safeInteger(row.attempts, 'attempts'),
    firstStartedAtEpochMillis: instant(row.first_started_at, 'first start'),
  }
}

/**
 * The newest review first within a Property: priority (an `interactive`
 * entry, which a manager asked for, sorts above `background`), then publication
 * time with an unknown time first, then the sequence. It is
 * `ai_review_analysis_backlog_age_ready_idx` read backward.
 */
const NEWEST_FIRST = sql`
  backlog.priority DESC,
  backlog.reviewed_at DESC NULLS FIRST,
  backlog.analysis_sequence DESC
`

/**
 * Each Property with a queued entry that is ready now, and its heads: up to
 * two, its best requested review and its best history entry, so the two lanes
 * are planned apart. The Properties are found by a loose index scan (one index
 * probe per Property, however long its queue). A Property's best ready entry in
 * hand-out order is found by one backward probe of the same index, which sorts
 * requested reviews first, so one probe finds the requested head or, when there
 * is none, the history head. Only when that best entry is a requested review is
 * there a second probe, for the best history entry: requested reviews are rare,
 * so most Properties cost one probe, not two. An entry waiting for a later
 * attempt is skipped by a probe, never counted. `priority` in the scan's order
 * is what makes it an index scan of `ai_review_analysis_backlog_age_ready_idx`
 * rather than a filtered scan of the review index, which also holds claimed
 * entries.
 */
export async function readHeads(
  db: Database,
  now: Date,
): Promise<ReadonlyArray<ReviewAnalysisBacklogHead>> {
  const result = await db.execute<HeadRow>(sql`
    WITH RECURSIVE queued_properties AS (
      (
        SELECT organization_id, property_id
        FROM ai_review_analysis_backlog
        WHERE state = 'queued'
        ORDER BY organization_id, property_id, priority
        LIMIT 1
      )
      UNION ALL
      SELECT following.organization_id, following.property_id
      FROM queued_properties AS previous
      CROSS JOIN LATERAL (
        SELECT organization_id, property_id
        FROM ai_review_analysis_backlog
        WHERE state = 'queued'
          AND (organization_id, property_id) > (previous.organization_id, previous.property_id)
        ORDER BY organization_id, property_id, priority
        LIMIT 1
      ) AS following
    )
    SELECT queued_properties.organization_id, queued_properties.property_id,
      head.priority, head.reviewed_at
    FROM queued_properties
    CROSS JOIN LATERAL (
      SELECT backlog.priority, backlog.reviewed_at
      FROM ai_review_analysis_backlog AS backlog
      WHERE backlog.organization_id = queued_properties.organization_id
        AND backlog.property_id = queued_properties.property_id
        AND backlog.state = 'queued'
        AND backlog.next_attempt_at <= ${now}
      ORDER BY ${NEWEST_FIRST}
      LIMIT 1
    ) AS best
    LEFT JOIN LATERAL (
      SELECT backlog.priority, backlog.reviewed_at
      FROM ai_review_analysis_backlog AS backlog
      WHERE best.priority = 'interactive'
        AND backlog.organization_id = queued_properties.organization_id
        AND backlog.property_id = queued_properties.property_id
        AND backlog.priority = 'background'
        AND backlog.state = 'queued'
        AND backlog.next_attempt_at <= ${now}
      ORDER BY ${NEWEST_FIRST}
      LIMIT 1
    ) AS history ON true
    CROSS JOIN LATERAL (
      VALUES (best.priority, best.reviewed_at), (history.priority, history.reviewed_at)
    ) AS head (priority, reviewed_at)
    WHERE head.priority IS NOT NULL
  `)
  const nowEpochMillis = now.getTime()
  return result.rows.map((row) => {
    if (!isAiAdmissionLane(row.priority)) {
      throw new Error('AI review analysis backlog row has an unknown classification')
    }
    return {
      organizationId: organizationId(row.organization_id),
      propertyId: propertyId(row.property_id),
      stage: reviewAnalysisStage(
        {
          priority: row.priority,
          reviewedAtEpochMillis:
            row.reviewed_at === null
              ? null
              : instant(row.reviewed_at, 'publication time'),
        },
        nowEpochMillis,
      ),
    }
  })
}

/** One planned Property as a row of the claim's VALUES list. */
function handOutRow(item: ReviewAnalysisHandOut, nowEpochMillis: number): SQL {
  const range = reviewAnalysisStageRange(item.stage, nowEpochMillis)
  return sql`(
    ${item.organizationId}::varchar, ${item.propertyId}::uuid, ${item.count}::int,
    ${range.lane}::varchar, ${range.reviewedBefore}::timestamptz,
    ${range.reviewedFrom}::timestamptz, ${range.includesUnknownTime}::boolean
  )`
}

/**
 * Hand-out order for the entries one claim returns: by plan (requested reviews
 * first; a Property is in the plan once per lane), then newest first.
 */
function handOutOrder(
  plan: ReadonlyArray<ReviewAnalysisHandOut>,
  nowEpochMillis: number,
): (left: BacklogRow, right: BacklogRow) => number {
  const key = (property: string, lane: string) => `${lane}:${property}`
  const position = new Map(
    plan.map((item, index) => [
      key(item.propertyId, reviewAnalysisStageRange(item.stage, nowEpochMillis).lane),
      index,
    ]),
  )
  const planned = (row: BacklogRow) =>
    position.get(key(row.property_id, row.priority)) ?? 0
  const reviewed = (row: BacklogRow) =>
    row.reviewed_at === null || row.reviewed_at === undefined
      ? Number.POSITIVE_INFINITY
      : instant(row.reviewed_at, 'publication time')
  return (left, right) =>
    planned(left) - planned(right) ||
    reviewed(right) - reviewed(left) ||
    Number(right.analysis_sequence) - Number(left.analysis_sequence)
}

/**
 * Put a claimed entry back in the queue until its next attempt time. `change`
 * is what tells a tried attempt (`reschedule`) from a claim that did no work
 * (`release`).
 */
async function requeue(
  db: Database,
  input: Parameters<AiReviewAnalysisBacklogPort['reschedule']>[0],
  change: Readonly<{ attempts: SQL } | { firstStartedAt: null }>,
): Promise<void> {
  await db
    .update(aiReviewAnalysisBacklog)
    .set({
      state: 'queued',
      claimedUntil: null,
      nextAttemptAt: new Date(
        Math.max(input.nextAttemptAtEpochMillis, input.nowEpochMillis),
      ),
      updatedAt: new Date(input.nowEpochMillis),
      ...change,
    })
    .where(
      and(
        eq(aiReviewAnalysisBacklog.eventEnvelopeId, input.eventEnvelopeId),
        eq(aiReviewAnalysisBacklog.organizationId, input.organizationId),
      ),
    )
}

/**
 * Queue one analysis, idempotent by its origin event. The adapter's `enqueue`
 * and a requested review's pin (in the pin's own transaction) both write
 * through here, so a later delivery of the same event changes nothing.
 */
export async function insertBacklogEntry(
  executor: Pick<Database, 'insert'>,
  input: Parameters<AiReviewAnalysisBacklogPort['enqueue']>[0] &
    Readonly<{ priority: AiAdmissionLane }>,
): Promise<void> {
  const now = new Date(input.nowEpochMillis)
  await executor
    .insert(aiReviewAnalysisBacklog)
    .values({
      eventEnvelopeId: input.eventEnvelopeId,
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      reviewId: input.reviewId,
      sourceEpoch: input.sourceEpoch,
      sourceRevision: input.sourceRevision,
      analysisSequence: input.analysisSequence,
      origin: input.origin,
      priority: input.priority,
      // The review's publication time, read in the same statement: its
      // source content's, or the review's own creation time once that
      // content has been cleared. The age-staged hand-out orders by it.
      reviewedAt: sql`COALESCE(
        (SELECT content.reviewed_at FROM review_source_contents content
          WHERE content.review_id = ${input.reviewId}
            AND content.organization_id = ${input.organizationId}
            AND content.property_id = ${input.propertyId}),
        (SELECT review.created_at FROM reviews review
          WHERE review.id = ${input.reviewId}
            AND review.organization_id = ${input.organizationId}
            AND review.property_id = ${input.propertyId}))`,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: aiReviewAnalysisBacklog.eventEnvelopeId })
}

export const createAiReviewAnalysisBacklogAdapter = (
  db: Database,
): AiReviewAnalysisBacklogPort =>
  Object.freeze({
    async enqueue(input) {
      await insertBacklogEntry(db, { ...input, priority: 'background' })
    },

    async claimReady(input) {
      if (
        !Number.isSafeInteger(input.perProperty) ||
        input.perProperty < 1 ||
        !Number.isSafeInteger(input.limit) ||
        input.limit < 1
      ) {
        return []
      }
      const now = new Date(input.nowEpochMillis)
      const claimedUntil = new Date(input.nowEpochMillis + input.leaseMillis)
      const plan = planReviewAnalysisHandOut({
        heads: await readHeads(db, now),
        limit: input.limit,
        perProperty: input.perProperty,
        perOrganization: input.perOrganization,
        excludedOrganizationIds: input.excludedOrganizationIds,
        excludedPropertyIds: input.excludedPropertyIds,
        turn: input.turn,
        propertyCursors: input.propertyCursors,
        organizationRoom: input.organizationRoom,
        propertyRoom: input.propertyRoom,
        excludedBackgroundOrganizationIds: input.excludedBackgroundOrganizationIds,
        excludedBackgroundPropertyIds: input.excludedBackgroundPropertyIds,
        backgroundPaused: input.backgroundPaused,
        excludedInteractivePropertyIds: input.excludedInteractivePropertyIds,
        interactive: input.interactive,
      })
      if (plan.length === 0) return []
      // One statement for the whole plan: per Property and lane, its newest
      // ready entries of the planned stage (stage 0 is the interactive one).
      // SKIP LOCKED leaves an entry another claim is taking to that claim, so
      // two claims never share one.
      const result = await db.execute<BacklogRow>(sql`
        WITH plan (organization_id, property_id, take, lane, reviewed_before,
          reviewed_from, includes_unknown_time) AS (
          VALUES ${sql.join(
            plan.map((item) => handOutRow(item, input.nowEpochMillis)),
            sql`, `,
          )}
        ),
        picked AS (
          SELECT entry.event_envelope_id
          FROM plan
          CROSS JOIN LATERAL (
            SELECT backlog.event_envelope_id
            FROM ai_review_analysis_backlog AS backlog
            WHERE backlog.organization_id = plan.organization_id
              AND backlog.property_id = plan.property_id
              AND backlog.state = 'queued'
              AND backlog.next_attempt_at <= ${now}
              AND backlog.priority = plan.lane
              AND (
                (backlog.reviewed_at IS NULL AND plan.includes_unknown_time)
                OR (
                  (plan.reviewed_before IS NULL OR backlog.reviewed_at < plan.reviewed_before)
                  AND (plan.reviewed_from IS NULL OR backlog.reviewed_at >= plan.reviewed_from)
                )
              )
            ORDER BY ${NEWEST_FIRST}
            LIMIT plan.take
            FOR UPDATE SKIP LOCKED
          ) AS entry
        )
        UPDATE ai_review_analysis_backlog AS target
        SET state = 'claimed',
            claimed_until = ${claimedUntil},
            first_started_at = COALESCE(target.first_started_at, ${now}),
            updated_at = ${now}
        FROM picked
        WHERE target.event_envelope_id = picked.event_envelope_id
        RETURNING target.event_envelope_id, target.organization_id,
          target.property_id, target.review_id, target.source_epoch,
          target.source_revision, target.analysis_sequence, target.origin,
          target.priority, target.attempts, target.first_started_at,
          target.reviewed_at
      `)
      return [...result.rows].sort(handOutOrder(plan, input.nowEpochMillis)).map(mapEntry)
    },

    async requeueExpiredClaims(input) {
      const now = new Date(input.nowEpochMillis)
      const result = await db.execute(sql`
        UPDATE ai_review_analysis_backlog
        SET state = 'queued',
            claimed_until = NULL,
            next_attempt_at = ${now},
            updated_at = ${now}
        WHERE state = 'claimed'
          AND claimed_until <= ${now}
      `)
      return result.rowCount ?? 0
    },

    async claimForReview(input) {
      const now = new Date(input.nowEpochMillis)
      const claimedUntil = new Date(input.nowEpochMillis + input.leaseMillis)
      const result = await db.execute(sql`
        WITH candidate AS (
          SELECT event_envelope_id
          FROM ai_review_analysis_backlog
          WHERE organization_id = ${input.organizationId}
            AND property_id = ${input.propertyId}::uuid
            AND review_id = ${input.reviewId}::uuid
            AND (state = 'queued' OR claimed_until <= ${now})
          ORDER BY analysis_sequence DESC, event_envelope_id
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE ai_review_analysis_backlog AS target
        SET state = 'claimed',
            priority = 'interactive',
            claimed_until = ${claimedUntil},
            first_started_at = COALESCE(target.first_started_at, ${now}),
            updated_at = ${now}
        FROM candidate
        WHERE target.event_envelope_id = candidate.event_envelope_id
        RETURNING target.event_envelope_id, target.organization_id, target.property_id,
          target.review_id, target.source_epoch, target.source_revision,
          target.analysis_sequence, target.origin, target.priority, target.attempts,
          target.first_started_at
      `)
      const row = result.rows[0] as BacklogRow | undefined
      return row ? mapEntry(row) : null
    },

    async complete(input) {
      await db
        .delete(aiReviewAnalysisBacklog)
        .where(
          and(
            eq(aiReviewAnalysisBacklog.eventEnvelopeId, input.eventEnvelopeId),
            eq(aiReviewAnalysisBacklog.organizationId, input.organizationId),
          ),
        )
    },

    async reschedule(input) {
      await requeue(db, input, {
        attempts: sql`LEAST(${aiReviewAnalysisBacklog.attempts} + 1, 2147483647)`,
      })
    },

    async release(input) {
      await requeue(db, input, { firstStartedAt: null })
    },

    async readProgress(input) {
      const result = await db.execute(sql`
        SELECT
          (SELECT count(*)::int FROM ai_review_analysis_backlog
            WHERE organization_id = ${input.organizationId}
              AND property_id = ${input.propertyId}::uuid
              AND state = 'queued') AS queued,
          (SELECT count(*)::int FROM ai_review_analysis_backlog
            WHERE organization_id = ${input.organizationId}
              AND property_id = ${input.propertyId}::uuid
              AND state = 'claimed') AS in_progress,
          (SELECT count(DISTINCT review_id)::int FROM ai_review_analyses
            WHERE organization_id = ${input.organizationId}
              AND property_id = ${input.propertyId}::uuid
              AND source_epoch = ${input.sourceEpoch}
              AND review_analysis_epoch = ${input.reviewAnalysisEpoch}
              AND status = 'ready') AS analysed,
          (SELECT count(DISTINCT review_id)::int FROM ai_property_aggregate_settlements
            WHERE organization_id = ${input.organizationId}
              AND property_id = ${input.propertyId}::uuid
              AND source_epoch = ${input.sourceEpoch}
              AND review_analysis_epoch = ${input.reviewAnalysisEpoch}) AS settled
      `)
      const row = result.rows[0] as
        | Readonly<
            Record<'queued' | 'in_progress' | 'analysed' | 'settled', number | string>
          >
        | undefined
      return {
        queued: safeInteger(row?.queued ?? 0, 'queued count'),
        inProgress: safeInteger(row?.in_progress ?? 0, 'in-progress count'),
        analysed: safeInteger(row?.analysed ?? 0, 'analysed count'),
        settled: safeInteger(row?.settled ?? 0, 'settled count'),
      }
    },

    async hasPendingForReview(input) {
      const [row] = await db
        .select({ eventEnvelopeId: aiReviewAnalysisBacklog.eventEnvelopeId })
        .from(aiReviewAnalysisBacklog)
        .where(
          and(
            eq(aiReviewAnalysisBacklog.organizationId, input.organizationId),
            eq(aiReviewAnalysisBacklog.propertyId, input.propertyId),
            eq(aiReviewAnalysisBacklog.reviewId, input.reviewId),
          ),
        )
        .limit(1)
      return row !== undefined
    },
  })
