import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { aiReviewAnalysisEnrollments } from '#/shared/db/schema'
import { lockReviewAnalysisPropertyFence } from '../analysis/review-analysis-property-fence.server'
import { planReviewAnalysisEnrollmentStep } from '../domain/review-analysis-enrollment-step'
import type {
  ReviewAnalysisEnrollmentFence,
  ReviewAnalysisEnrollmentReconcileResult,
  ReviewAnalysisEnrollmentStorePort,
} from './contracts'
import { AI_REVIEW_ANALYSIS_ENROLLMENT_LOW_WATER } from './contracts'
import {
  eligibleRevisionSnapshot,
  isReplayCandidate,
  pinReplayCandidates,
  selectReplayCandidates,
} from './enrollment-candidates.server'
import {
  type EnrollmentRow,
  enrollmentRowValues,
  enrollmentState,
  fenceFromRow,
  sameFence,
} from './enrollment-row.server'
import { enrollmentOwesAnalysis } from './reopen-store.server'
import { planReplaySnapshot } from './snapshot'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Executor = Pick<Database, 'execute'>
type Result = ReviewAnalysisEnrollmentReconcileResult
type AwaitingApproval = Extract<Result, { status: 'awaiting_assisted_approval' }>
type ReconcileInput = Parameters<ReviewAnalysisEnrollmentStorePort['reconcile']>[0]
type RequestInput = Parameters<ReviewAnalysisEnrollmentStorePort['pinRequestedReview']>[0]
type RequestResult = Awaited<
  ReturnType<ReviewAnalysisEnrollmentStorePort['pinRequestedReview']>
>
/** A page of one review a manager asked for. */
type Requested = Readonly<{ reviewId: string }>

const BACKFILL_EVENT = 'ai.review_analysis.backfill_requested'
const WAITING: Result = { status: 'waiting_for_replay' }
const SUPERSEDED: Result = { status: 'superseded', reason: 'authorization_changed' }

const { safeInteger, epochMillis } = enrollmentRowValues

const snapshotCount = (row: EnrollmentRow) =>
  safeInteger(row.snapshot_revision_count, 'snapshot count')
const enrolledCount = (row: EnrollmentRow) =>
  safeInteger(row.enrolled_revision_count, 'enrolled count')
const scopeOf = (row: EnrollmentRow) => ({
  organizationId: String(row.organization_id),
  propertyId: String(row.property_id),
})

async function readEnrollment(
  executor: Executor,
  input: ReconcileInput,
  lock: boolean,
): Promise<EnrollmentRow | undefined> {
  const result = await executor.execute(sql`
    SELECT * FROM ai_review_analysis_enrollments
    WHERE id = ${input.enrollmentId}::uuid
      AND organization_id = ${input.organizationId}
    ${lock ? sql`FOR UPDATE` : sql``}
  `)
  return result.rows[0] as EnrollmentRow | undefined
}

/** The answer for an enrollment that cannot replay, or null for a queued or running one. */
function settledResult(
  row: EnrollmentRow,
  expectedFence: ReviewAnalysisEnrollmentFence,
): Result | null {
  if (!sameFence(expectedFence, fenceFromRow(row))) return SUPERSEDED
  switch (enrollmentState(row.state)) {
    case 'superseded':
      return SUPERSEDED
    case 'stalled':
      return { status: 'stalled', reason: 'verification_inconsistent' }
    case 'caught_up':
      return {
        status: 'caught_up',
        eligibleRevisionCount: safeInteger(
          row.caught_up_eligible_revision_count,
          'caught-up count',
        ),
        caughtUpAnalysisSequence: safeInteger(
          row.caught_up_analysis_sequence,
          'caught-up sequence',
        ),
        revisionSetDigest: String(row.caught_up_revision_set_digest),
      }
    case 'awaiting_assisted_approval':
      return {
        status: 'awaiting_assisted_approval',
        eligibleRevisionCount: snapshotCount(row),
        safetyCeiling: safeInteger(row.safety_ceiling, 'safety ceiling', 1),
      }
    case 'queued':
    case 'running':
      return null
  }
}

/**
 * Queued and claimed analyses of the Property, counted no further than the
 * low-water mark: a claimed analysis is still unfinished work, and the cap
 * keeps the read cheap however long the queue is.
 */
async function readQueueDepth(db: Database, row: EnrollmentRow): Promise<number> {
  const result = await db.execute(sql`
    SELECT count(*)::int AS depth
    FROM (
      SELECT 1
      FROM ai_review_analysis_backlog
      WHERE property_id = ${String(row.property_id)}::uuid
        AND organization_id = ${String(row.organization_id)}
        AND state IN ('queued', 'claimed')
      LIMIT ${AI_REVIEW_ANALYSIS_ENROLLMENT_LOW_WATER}
    ) AS queued
  `)
  return safeInteger((result.rows[0] as EnrollmentRow | undefined)?.depth, 'queue depth')
}

/**
 * Advance one enrollment by at most one page.
 *
 * The decision is made from two plain reads, the enrollment row and the
 * Property's queue depth, so a call that has nothing to do takes no lock.
 * Only a step that writes takes the Property fence, then the enrollment row,
 * the order of every Review writer and authorization change, and it judges
 * again from the locked row, since the plain read may be stale. The slow
 * reads of replay evidence run outside the fence first, and under it only
 * once they say the replay may be complete.
 */
export async function reconcileEnrollment(
  db: Database,
  input: ReconcileInput,
): Promise<Result> {
  const row = await readEnrollment(db, input, false)
  if (row === undefined) return SUPERSEDED
  const settled = settledResult(row, input.expectedFence)
  if (settled !== null) return settled

  const step = planReviewAnalysisEnrollmentStep({
    state: enrollmentState(row.state) === 'queued' ? 'queued' : 'running',
    snapshotRevisionCount: snapshotCount(row),
    enrolledRevisionCount: enrolledCount(row),
    queueDepth: await readQueueDepth(db, row),
    alreadyPinnedRevisionCount: input.alreadyPinnedRevisionCount ?? 0,
    lowWater: AI_REVIEW_ANALYSIS_ENROLLMENT_LOW_WATER,
  })
  switch (step) {
    case 'wait':
      return WAITING
    case 'pin':
      return underFence(db, row, input, (tx, locked) => pinStep(tx, locked, input))
    case 'settle':
      return underFence(db, row, input, (tx, locked) => settleStep(tx, locked, input))
    case 'verify':
      if (await replayStillWaiting(db, row, input)) return WAITING
      return underFence(db, row, input, (tx, locked) => settleStep(tx, locked, input))
  }
}

const NOT_ELIGIBLE: RequestResult = { status: 'not_eligible' }

/**
 * Pin one review a manager asked for, ahead of the feed and regardless of the
 * low-water mark. Two plain reads first, the Property's current enrollment and
 * whether the review is still in its eligible set, so asking for a review that
 * is analysed already, or one no enrollment wants, takes no lock. Then the
 * feed's own pin step, under the Property fence and from the locked
 * enrollment row, with a page of that one review: a feed page that pinned it
 * meanwhile has moved its sequence past the start, so it is not selected
 * again and the enrollment's count is never raised twice.
 */
export async function pinRequestedReview(
  db: Database,
  input: RequestInput,
): Promise<RequestResult> {
  const current = await db.execute(sql`
    SELECT * FROM ai_review_analysis_enrollments
    WHERE organization_id = ${input.organizationId}
      AND property_id = ${input.propertyId}::uuid
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  `)
  const row = current.rows[0] as EnrollmentRow | undefined
  if (row === undefined) return NOT_ELIGIBLE
  // A newer enrollment than the one the caller judged is not one it may pin for.
  const fence = input.expectedFence
  if (settledResult(row, fence) !== null) return NOT_ELIGIBLE
  const requested = { reviewId: input.reviewId }
  const eligible = await isReplayCandidate(db, {
    scope: scopeOf(row),
    fence,
    ...requested,
  })
  if (!eligible) return NOT_ELIGIBLE
  const reconcileInput: ReconcileInput = {
    enrollmentId: String(row.id),
    organizationId: input.organizationId,
    expectedFence: fence,
    correlationId: String(row.id),
    occurredAt: input.occurredAt,
  }
  const result = await underFence(db, row, reconcileInput, (tx, locked) =>
    pinStep(tx, locked, reconcileInput, requested),
  )
  return result.status === 'replay_started' ? { status: 'pinned' } : NOT_ELIGIBLE
}

async function underFence(
  db: Database,
  row: EnrollmentRow,
  input: ReconcileInput,
  work: (tx: Tx, locked: EnrollmentRow) => Promise<Result>,
): Promise<Result> {
  return db.transaction(async (tx) => {
    await lockReviewAnalysisPropertyFence(tx, scopeOf(row))
    const locked = await readEnrollment(tx, input, true)
    if (locked === undefined) return SUPERSEDED
    return settledResult(locked, input.expectedFence) ?? work(tx, locked)
  })
}

/**
 * Pin the next page without counting the population again. The stored count
 * bounds the page; a page that finds more, or nothing, means the population
 * changed, and only then is it counted again. An oversized population was
 * approved as counted, so it is counted before every page and a changed one
 * is approved again before any more of it is pinned.
 */
async function pinStep(
  tx: Tx,
  row: EnrollmentRow,
  input: ReconcileInput,
  requested?: Requested,
): Promise<Result> {
  // Another advance pinned the rest since the plain read.
  if (enrolledCount(row) >= snapshotCount(row)) return WAITING
  if (row.assisted_approval_required !== true) {
    return pinPage(tx, row, input, false, requested)
  }
  const refreshed = await refreshSnapshot(tx, row, input)
  return refreshed.status === 'refreshed'
    ? pinPage(tx, refreshed.row, input, true, requested)
    : refreshed
}

/**
 * Count the population again under the fence, then catch the enrollment up,
 * judge its replay, or pin what has appeared since it was counted.
 */
async function settleStep(
  tx: Tx,
  row: EnrollmentRow,
  input: ReconcileInput,
): Promise<Result> {
  const refreshed = await refreshSnapshot(tx, row, input)
  if (refreshed.status !== 'refreshed') return refreshed
  const current = refreshed.row
  if (snapshotCount(current) !== enrolledCount(current)) {
    return pinPage(tx, current, input, true)
  }
  if (enrollmentState(current.state) !== 'running') {
    return catchUp(tx, current, input.occurredAt)
  }
  const result = await judgeReplay(tx, current, input)
  if (result.status === 'stalled') await markStalled(tx, current, input, result.reason)
  return result
}

async function pinPage(
  tx: Tx,
  row: EnrollmentRow,
  input: ReconcileInput,
  snapshotFresh: boolean,
  requested?: Requested,
): Promise<Result> {
  const scope = scopeOf(row)
  const fence = fenceFromRow(row)
  const enrolled = enrolledCount(row)
  const candidates = await selectReplayCandidates(tx, {
    scope,
    fence,
    reviewId: requested?.reviewId,
  })
  // A requested review that is no longer eligible, pinned by a feed page
  // meanwhile for one, says nothing about the rest of the population.
  if (requested !== undefined && candidates.length === 0) return WAITING
  let current = row
  if (
    !snapshotFresh &&
    (candidates.length === 0 || enrolled + candidates.length > snapshotCount(row))
  ) {
    const refreshed = await refreshSnapshot(tx, row, input)
    if (refreshed.status !== 'refreshed') return refreshed
    current = refreshed.row
  }
  // `enrolled_revision_count` may never exceed the snapshot count (CHECK).
  const remaining = Math.max(0, snapshotCount(current) - enrolled)
  if (candidates.length === 0 || remaining === 0) {
    return remaining === 0 && enrollmentState(current.state) === 'queued'
      ? catchUp(tx, current, input.occurredAt)
      : WAITING
  }
  const pinnedRevisionCount = await pinReplayCandidates(tx, {
    scope,
    fence,
    enrollmentId: input.enrollmentId,
    occurredAt: input.occurredAt,
    candidates: candidates.slice(0, remaining),
    // A manager asked for it: stage 0, queued with the pin (ADR 0058).
    ...(requested === undefined ? {} : { backlogPriority: 'interactive' as const }),
  })
  const updatedAt = new Date(
    Math.max(input.occurredAt.getTime(), epochMillis(row.created_at, 'created time')),
  )
  await tx
    .update(aiReviewAnalysisEnrollments)
    .set({
      state: 'running',
      enrolledRevisionCount: enrolled + pinnedRevisionCount,
      updatedAt,
    })
    .where(enrollmentIs(input))
  return { status: 'replay_started', runId: input.enrollmentId, pinnedRevisionCount }
}

function enrollmentIs(input: ReconcileInput) {
  return and(
    eq(aiReviewAnalysisEnrollments.id, input.enrollmentId),
    eq(aiReviewAnalysisEnrollments.organizationId, input.organizationId),
  )
}

/**
 * Count the eligible revision set again, pinned pages included, and store it
 * when it changed. A changed population invalidates any approval, and one
 * over the safety ceiling waits for a fresh one.
 */
async function refreshSnapshot(
  tx: Tx,
  row: EnrollmentRow,
  input: ReconcileInput,
): Promise<Readonly<{ status: 'refreshed'; row: EnrollmentRow }> | AwaitingApproval> {
  const fence = fenceFromRow(row)
  const expected = await eligibleRevisionSnapshot(tx, {
    ...scopeOf(row),
    sourceEpoch: fence.sourceEpoch,
    analysisStartSequence: fence.analysisStartSequence,
    enrollmentId: input.enrollmentId,
  })
  const safetyCeiling = safeInteger(row.safety_ceiling, 'safety ceiling', 1)
  const plan = planReplaySnapshot(
    { count: snapshotCount(row), digest: String(row.snapshot_revision_set_digest) },
    expected,
    safetyCeiling,
  )
  if (plan.status === 'unchanged') return { status: 'refreshed', row }
  const capturedAt = new Date(
    Math.max(
      input.occurredAt.getTime(),
      epochMillis(row.snapshot_captured_at, 'snapshot capture time'),
    ),
  )
  const state = plan.assistedApprovalRequired
    ? 'awaiting_assisted_approval'
    : enrollmentState(row.state)
  await tx
    .update(aiReviewAnalysisEnrollments)
    .set({
      state,
      snapshotRevisionCount: expected.count,
      snapshotRevisionSetDigest: expected.digest,
      snapshotCapturedAt: capturedAt,
      assistedApprovalRequired: plan.assistedApprovalRequired,
      assistedApprovedAt: null,
      assistedApprovedBy: null,
      assistedApprovalEvidenceDigest: null,
      assistedApprovalCorrelationId: null,
      updatedAt: capturedAt,
    })
    .where(enrollmentIs(input))
  if (plan.assistedApprovalRequired) {
    return {
      status: 'awaiting_assisted_approval',
      eligibleRevisionCount: expected.count,
      safetyCeiling,
    }
  }
  return {
    status: 'refreshed',
    row: {
      ...row,
      state,
      snapshot_revision_count: expected.count,
      snapshot_revision_set_digest: expected.digest,
      snapshot_captured_at: capturedAt,
      assisted_approval_required: false,
      assisted_approved_at: null,
      assisted_approved_by: null,
      assisted_approval_evidence_digest: null,
      assisted_approval_correlation_id: null,
    },
  }
}

type ReplayProgress = Readonly<{ emitted: number; settled: number }>

/**
 * How many backfill events the replay emitted, and how many of them settled.
 * The transactionally written settlement ledger is authoritative: a consumer
 * receipt may lag a committed aggregate mutation across the delivery crash
 * window.
 */
async function readReplayProgress(
  executor: Executor,
  row: EnrollmentRow,
  input: ReconcileInput,
): Promise<ReplayProgress> {
  const fence = fenceFromRow(row)
  const progress = await executor.execute(sql`
    SELECT
      count(*)::bigint AS emitted,
      count(*) FILTER (
        WHERE EXISTS (
          SELECT 1
          FROM ai_property_aggregate_settlements AS settlement
          WHERE settlement.organization_id = ${String(row.organization_id)}
            AND settlement.property_id = ${String(row.property_id)}::uuid
            AND settlement.review_id::text = event.payload->>'reviewId'
            AND settlement.source_epoch = ${fence.sourceEpoch}
            AND settlement.review_analysis_epoch = ${fence.reviewAnalysisEpoch}
            AND settlement.analysis_sequence =
              (event.payload->>'analysisSequence')::bigint
        )
      )::bigint AS settled
    FROM outbox_events AS event
    WHERE event.organization_id = ${String(row.organization_id)}
      AND event.payload->>'correlationId' = ${input.enrollmentId}
      AND event.event_type = ${BACKFILL_EVENT}
  `)
  const counts = progress.rows[0] as EnrollmentRow | undefined
  return {
    emitted: safeInteger(counts?.emitted ?? 0, 'emitted event count'),
    settled: safeInteger(counts?.settled ?? 0, 'settled event count'),
  }
}

/** Fewer events than enrolled are still on their way; more can never settle. */
function judgeReplayProgress(
  enrolled: number,
  progress: ReplayProgress,
): 'waiting' | 'stalled' | 'complete' {
  if (progress.emitted < enrolled) return 'waiting'
  if (progress.emitted !== enrolled) return 'stalled'
  if (progress.settled < enrolled) return 'waiting'
  if (progress.settled !== enrolled) return 'stalled'
  return 'complete'
}

function owesScope(row: EnrollmentRow, input: ReconcileInput) {
  return { ...scopeOf(row), enrollmentId: input.enrollmentId, fence: fenceFromRow(row) }
}

/**
 * Whether the plain evidence already shows the replay unfinished. Only
 * waiting is decided here; a replay that looks complete or inconsistent is
 * judged again under the fence before anything is recorded.
 */
async function replayStillWaiting(
  db: Database,
  row: EnrollmentRow,
  input: ReconcileInput,
): Promise<boolean> {
  const verdict = judgeReplayProgress(
    enrolledCount(row),
    await readReplayProgress(db, row, input),
  )
  if (verdict !== 'complete') return verdict === 'waiting'
  return enrollmentOwesAnalysis(db, owesScope(row, input))
}

async function judgeReplay(
  tx: Tx,
  row: EnrollmentRow,
  input: ReconcileInput,
): Promise<Result> {
  const verdict = judgeReplayProgress(
    enrolledCount(row),
    await readReplayProgress(tx, row, input),
  )
  if (verdict === 'waiting') return WAITING
  if (verdict === 'stalled')
    return { status: 'stalled', reason: 'verification_inconsistent' }
  // Every replayed event settled, but settling is not analysing: wait for a
  // review the sweep reopens after a transient failure (ADR 0058).
  if (await enrollmentOwesAnalysis(tx, owesScope(row, input))) return WAITING
  return catchUp(tx, row, input.occurredAt)
}

async function markStalled(
  tx: Tx,
  row: EnrollmentRow,
  input: ReconcileInput,
  reason: Extract<Result, { status: 'stalled' }>['reason'],
): Promise<void> {
  const terminalAt = new Date(
    Math.max(
      input.occurredAt.getTime(),
      epochMillis(row.snapshot_captured_at, 'snapshot capture time'),
    ),
  )
  await tx
    .update(aiReviewAnalysisEnrollments)
    .set({ state: 'stalled', terminalReason: reason, terminalAt, updatedAt: terminalAt })
    .where(enrollmentIs(input))
}

async function catchUp(
  tx: Tx,
  row: EnrollmentRow,
  occurredAt: Date,
): Promise<Extract<Result, { status: 'caught_up' }>> {
  const caughtUpAt = new Date(
    Math.max(
      occurredAt.getTime(),
      epochMillis(row.snapshot_captured_at, 'snapshot capture time'),
    ),
  )
  const headResult = await tx.execute(sql`
    SELECT COALESCE(head_sequence, 0)::bigint AS head_sequence
    FROM review_ai_analysis_heads
    WHERE organization_id = ${String(row.organization_id)}
      AND property_id = ${String(row.property_id)}::uuid
      AND source_epoch = ${safeInteger(row.source_epoch, 'source epoch')}
  `)
  const headSequence = safeInteger(
    (headResult.rows[0] as EnrollmentRow | undefined)?.head_sequence ?? 0,
    'analysis head sequence',
  )
  const count = snapshotCount(row)
  const digestValue = String(row.snapshot_revision_set_digest)
  await tx
    .update(aiReviewAnalysisEnrollments)
    .set({
      state: 'caught_up',
      caughtUpEligibleRevisionCount: count,
      caughtUpAnalysisSequence: headSequence,
      caughtUpRevisionSetDigest: digestValue,
      caughtUpAt,
      terminalReason: 'eligible_revision_set_caught_up',
      terminalAt: caughtUpAt,
      updatedAt: caughtUpAt,
    })
    .where(
      and(
        eq(aiReviewAnalysisEnrollments.id, String(row.id)),
        eq(aiReviewAnalysisEnrollments.organizationId, String(row.organization_id)),
      ),
    )
  return {
    status: 'caught_up',
    eligibleRevisionCount: count,
    caughtUpAnalysisSequence: headSequence,
    revisionSetDigest: digestValue,
  }
}
