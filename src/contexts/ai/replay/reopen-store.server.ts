import { sql, type SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import {
  MAX_AI_REVIEW_SOURCE_CANONICAL_BYTES_V1,
  MAX_AI_REVIEW_SOURCE_RAW_BYTES_V1,
} from '#/shared/ai-review-source/ai-review-source-contract'
import { insertOutboxRow } from '#/shared/outbox/commit'
import { aiReviewAnalysisBackfillRequested } from '../domain/events'
import {
  AI_REVIEW_ANALYSIS_MAX_REOPENS,
  AI_REVIEW_ANALYSIS_REOPEN_CODES,
} from '../domain/review-analysis-reopen'
import type { AiReviewAnalysisReopenPort } from './contracts'
import { lockReviewAnalysisPropertyFence } from '../analysis/review-analysis-property-fence.server'
import { rowValues } from './row-values.server'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Row = Readonly<Record<string, unknown>>

/**
 * A review whose current text the analysis may read: present, unexpired and
 * within the source bounds. Shared with the enrollment snapshot, so the
 * reviews an enrollment counts are the reviews that can be reopened.
 * Expects the `review` alias.
 */
export const ANALYSABLE_REVIEW_SQL = sql`EXISTS (
 SELECT 1 FROM review_source_contents AS content
 WHERE content.review_id = review.id
   AND content.organization_id = review.organization_id
   AND content.property_id = review.property_id
   AND content.text IS NOT NULL
  AND content.content_expires_at > transaction_timestamp()
  AND content.ai_source_byte_length <= ${MAX_AI_REVIEW_SOURCE_CANONICAL_BYTES_V1}
  AND (
    COALESCE(octet_length(content.text), 0)::bigint
    + COALESCE(octet_length(content.language_code), 0)::bigint
    + COALESCE(octet_length(content.reviewer_name), 0)::bigint
  ) <= ${MAX_AI_REVIEW_SOURCE_RAW_BYTES_V1}
)`

const REOPEN_CODES_SQL = sql.join(
  AI_REVIEW_ANALYSIS_REOPEN_CODES.map((code) => sql`${code}`),
  sql`, `,
)

/**
 * The analysis operation for the review's current sequence, in the review's
 * own tenant (aliases `review`, `operation`).
 */
function currentOperationPredicate(): SQL {
  return sql`
    operation.organization_id = review.organization_id
    AND operation.property_id = review.property_id
    AND operation.review_id = review.id
    AND operation.command = 'analysis'
    AND operation.source_epoch = review.source_epoch
    AND operation.analysis_sequence = review.analysis_sequence
  `
}

/**
 * The operation gave up for a reason that says nothing about the review, on
 * text that can still be analysed. `reopens` compares the revision's earlier
 * give-ups with the reopen budget: `left` while it may be reopened again,
 * `spent` once it has used every reopen.
 */
function abandonedOperationSql(reopens: 'left' | 'spent'): SQL {
  const compare = reopens === 'left' ? sql`<=` : sql`>`
  return sql`
    operation.state = 'failed'
    AND operation.failure_code IN (${REOPEN_CODES_SQL})
    AND ${ANALYSABLE_REVIEW_SQL}
    AND (
      SELECT count(*)
      FROM ai_operations AS prior
      WHERE prior.organization_id = review.organization_id
        AND prior.property_id = review.property_id
        AND prior.review_id = review.id
        AND prior.command = 'analysis'
        AND prior.source_epoch = review.source_epoch
        AND prior.source_revision = review.source_revision
        AND prior.state = 'failed'
        AND prior.failure_code IN (${REOPEN_CODES_SQL})
    ) ${compare} ${AI_REVIEW_ANALYSIS_MAX_REOPENS}
  `
}

/** The review's current sequence has settled in the aggregate ledger. */
function currentSequenceSettledSql(reviewAnalysisEpoch: SQL): SQL {
  return sql`EXISTS (
    SELECT 1
    FROM ai_property_aggregate_settlements AS settlement
    WHERE settlement.organization_id = review.organization_id
      AND settlement.property_id = review.property_id
      AND settlement.review_id = review.id
      AND settlement.source_epoch = review.source_epoch
      AND settlement.review_analysis_epoch = ${reviewAnalysisEpoch}
      AND settlement.analysis_sequence = review.analysis_sequence
  )`
}

/** The review's current sequence has a ready analysis. */
function currentSequenceAnalysedSql(reviewAnalysisEpoch: SQL): SQL {
  return sql`EXISTS (
    SELECT 1
    FROM ai_review_analyses AS analysis
    WHERE analysis.organization_id = review.organization_id
      AND analysis.property_id = review.property_id
      AND analysis.review_id = review.id
      AND analysis.source_epoch = review.source_epoch
      AND analysis.review_analysis_epoch = ${reviewAnalysisEpoch}
      AND analysis.analysis_sequence = review.analysis_sequence
      AND analysis.status = 'ready'
  )`
}

/**
 * Whether a review still owes its enrollment an analysis (alias `review`):
 * its current sequence has not settled, or it settled without a result while
 * its operation is still open (the reaper will close it) or was abandoned with
 * reopens left. A review settled for a reason about the review itself — the
 * redactor, its language, its source — owes nothing and does not hold the
 * enrollment back.
 */
function reviewAnalysisOutstandingSql(reviewAnalysisEpoch: number): SQL {
  const epoch = sql`${reviewAnalysisEpoch}`
  return sql`(
    NOT ${currentSequenceSettledSql(epoch)}
    OR (
      NOT ${currentSequenceAnalysedSql(epoch)}
      AND EXISTS (
        SELECT 1
        FROM ai_operations AS operation
        WHERE ${currentOperationPredicate()}
          AND (
            operation.state IN ('pending', 'executing')
            OR (${abandonedOperationSql('left')})
          )
      )
    )
  )`
}

/**
 * Whether any review a first-enablement enrollment replayed still owes it an
 * analysis. Its replayed events carry the enrollment id as correlation; a
 * review reopened since carries a newer, still-open sequence, so it keeps the
 * enrollment waiting until that settles too.
 */
export async function enrollmentOwesAnalysis(
  tx: Pick<Database, 'execute'>,
  input: Readonly<{
    organizationId: string
    propertyId: string
    enrollmentId: string
    fence: Readonly<{ sourceEpoch: number; reviewAnalysisEpoch: number }>
  }>,
): Promise<boolean> {
  const result = await tx.execute(sql`
    SELECT EXISTS (
      SELECT 1
      FROM outbox_events AS event
      INNER JOIN reviews AS review
        ON review.organization_id = event.organization_id
       AND review.property_id = ${input.propertyId}::uuid
       AND review.id::text = event.payload->>'reviewId'
       AND review.source_epoch = ${input.fence.sourceEpoch}
      WHERE event.organization_id = ${input.organizationId}
        AND event.payload->>'correlationId' = ${input.enrollmentId}
        AND event.event_type = 'ai.review_analysis.backfill_requested'
        AND ${reviewAnalysisOutstandingSql(input.fence.reviewAnalysisEpoch)}
    ) AS outstanding
  `)
  return (result.rows[0] as Row | undefined)?.outstanding === true
}

/**
 * Abandoned analyses of Properties whose current authorization includes Review
 * Analysis, in the lineage that authorization fences (alias `review`).
 */
function abandonedInCurrentLineageSql(reopens: 'left' | 'spent'): SQL {
  const epoch = sql`enablement.review_analysis_epoch`
  return sql`
    FROM reviews AS review
    INNER JOIN merchant_ai_enablement AS enablement
      ON enablement.organization_id = review.organization_id
     AND enablement.property_id = review.property_id
    INNER JOIN ai_operations AS operation
      ON ${currentOperationPredicate()}
    WHERE enablement.state = 'enabled'
      AND 'review_analysis' = ANY(enablement.capabilities)
      AND review.source_epoch = enablement.authorized_source_epoch
      AND review.analysis_sequence > enablement.analysis_start_sequence
      AND ${abandonedOperationSql(reopens)}
      AND ${currentSequenceSettledSql(epoch)}
      AND NOT ${currentSequenceAnalysedSql(epoch)}
      AND NOT EXISTS (
        SELECT 1
        FROM ai_review_analysis_backlog AS queued
        WHERE queued.organization_id = review.organization_id
          AND queued.property_id = review.property_id
          AND queued.review_id = review.id
      )
  `
}

const { safeInteger } = rowValues(
  (field) => `Review Analysis reopen read an invalid ${field}`,
)

function instant(value: unknown, field: string): Date {
  const parsed = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Review Analysis reopen read an invalid ${field}`)
  }
  return parsed
}

type Scope = Readonly<{ organizationId: string; propertyId: string }>

/**
 * Reopen one Property's abandoned reviews in one transaction. The Property row
 * is locked first and its reviews second, the order Review observation writes
 * take, and the candidates are re-selected under those locks: a review that
 * moved on since the scan is not reopened, and no sequence is allocated for it.
 */
/** A review given a fresh analysis sequence and a backfill event. */
export type ReopenedReviewAnalysis = Scope &
  Readonly<{
    reviewId: string
    /** The abandoned operation the new attempt is correlated with. */
    operationId: string
    previousSequence: number
    analysisSequence: number
  }>

async function reopenProperty(
  tx: Tx,
  scope: Scope,
  limit: number,
  occurredAt: Date,
  reopens: 'left' | 'spent' = 'left',
): Promise<ReadonlyArray<ReopenedReviewAnalysis>> {
  await lockReviewAnalysisPropertyFence(tx, scope)
  const candidates = await tx.execute(sql`
    SELECT review.id, review.source_epoch, review.source_revision,
           review.analysis_sequence, operation.id AS operation_id
    ${abandonedInCurrentLineageSql(reopens)}
      AND review.organization_id = ${scope.organizationId}
      AND review.property_id = ${scope.propertyId}::uuid
    ORDER BY operation.updated_at, operation.id
    LIMIT ${limit}
    FOR UPDATE OF review
  `)
  const reopened: ReopenedReviewAnalysis[] = []
  for (const raw of candidates.rows) {
    const candidate = raw as Row
    const sourceEpoch = safeInteger(candidate.source_epoch, 'source epoch')
    const sourceRevision = safeInteger(candidate.source_revision, 'source revision', 1)
    const previousSequence = safeInteger(
      candidate.analysis_sequence,
      'analysis sequence',
      1,
    )
    const allocated = await tx.execute(sql`
      SELECT lock_review_ai_analysis_head_v1(
        ${scope.organizationId}, ${scope.propertyId}::uuid, ${sourceEpoch}
      ) AS sequence
    `)
    const sequence = safeInteger(
      (allocated.rows[0] as Row | undefined)?.sequence,
      'allocated analysis sequence',
      1,
    )
    const updated = await tx.execute(sql`
      UPDATE reviews
      SET analysis_sequence = ${sequence}
      WHERE organization_id = ${scope.organizationId}
        AND property_id = ${scope.propertyId}::uuid
        AND id = ${String(candidate.id)}::uuid
        AND source_epoch = ${sourceEpoch}
        AND source_revision = ${sourceRevision}
        AND analysis_sequence = ${previousSequence}
    `)
    if (updated.rowCount !== 1) {
      // Locked above, so this cannot move; roll the allocation back if it did.
      throw new Error('Review Analysis reopen candidate changed while locked')
    }
    await insertOutboxRow(
      tx,
      aiReviewAnalysisBackfillRequested({
        organizationId: organizationId(scope.organizationId),
        propertyId: propertyId(scope.propertyId),
        reviewId: reviewId(String(candidate.id)),
        sourceEpoch,
        sourceRevision,
        analysisSequence: sequence,
        occurredAt,
        // The abandoned operation, so the new attempt is traceable to it.
        correlationId: String(candidate.operation_id),
      }),
      { recordedAt: occurredAt },
    )
    reopened.push({
      ...scope,
      reviewId: String(candidate.id),
      operationId: String(candidate.operation_id),
      previousSequence,
      analysisSequence: sequence,
    })
  }
  return reopened
}

/** A review that used every automatic reopen and stays settled without an analysis. */
export type SpentReviewAnalysis = Scope &
  Readonly<{
    reviewId: string
    operationId: string
    failureCode: string
    failedAt: Date
    analysisSequence: number
  }>

function propertyFilterSql(propertyIdValue: string | null): SQL {
  return propertyIdValue === null
    ? sql``
    : sql`AND review.property_id = ${propertyIdValue}::uuid`
}

function requireLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('Review Analysis reopen limit is invalid')
  }
}

/**
 * The reviews the automatic reopen gave up on (ADR 0058): text that can still
 * be analysed, whose operations kept failing for reasons that say nothing about
 * the review until the reopen budget ran out. An operator lists them after the
 * cause outside the review is fixed (on 2026-10-24, an empty provider balance).
 */
export async function listSpentReviewAnalyses(
  db: Database,
  input: Readonly<{ propertyId: string | null; limit: number }>,
): Promise<ReadonlyArray<SpentReviewAnalysis>> {
  requireLimit(input.limit)
  const rows = await db.execute(sql`
    SELECT review.organization_id, review.property_id, review.id AS review_id,
           review.analysis_sequence, operation.id AS operation_id,
           operation.failure_code, operation.updated_at AS failed_at
    ${abandonedInCurrentLineageSql('spent')}
      ${propertyFilterSql(input.propertyId)}
    ORDER BY review.property_id, operation.updated_at, operation.id
    LIMIT ${input.limit}
  `)
  return rows.rows.map((raw) => {
    const row = raw as Row
    return {
      organizationId: String(row.organization_id),
      propertyId: String(row.property_id),
      reviewId: String(row.review_id),
      operationId: String(row.operation_id),
      failureCode: String(row.failure_code),
      failedAt: instant(row.failed_at, 'failure time'),
      analysisSequence: safeInteger(row.analysis_sequence, 'analysis sequence', 1),
    }
  })
}

/** A Property whose operator reopen failed; the ones before it stay reopened. */
export type SpentReopenFailure = Scope & Readonly<{ reason: string }>

export type SpentReopenResult = Readonly<{
  reopened: ReadonlyArray<ReopenedReviewAnalysis>
  failed: ReadonlyArray<SpentReopenFailure>
}>

/** The sweep's batch: one transaction holds a Property's fence for this many reviews. */
const OPERATOR_REOPEN_TRANSACTION_SIZE = 50

/**
 * Reopen the reviews `listSpentReviewAnalyses` returns, in the same order, past
 * the automatic budget, through the same path the sweep takes: per Property,
 * under its fence, candidates re-selected under lock, a fresh sequence and a
 * backfill event each, at most 50 reviews per transaction. A Property that
 * fails is reported and the run goes on, so every committed reopen is in the
 * result. The budget still counts their failures, so one that fails again is
 * not reopened automatically; it waits for the next operator run.
 */
export async function reopenSpentReviewAnalyses(
  db: Database,
  input: Readonly<{ propertyId: string | null; limit: number; occurredAt: Date }>,
): Promise<SpentReopenResult> {
  requireLimit(input.limit)
  const properties = await db.execute(sql`
    SELECT review.organization_id, review.property_id
    ${abandonedInCurrentLineageSql('spent')}
      ${propertyFilterSql(input.propertyId)}
    GROUP BY review.organization_id, review.property_id
    ORDER BY review.property_id
    LIMIT ${input.limit}
  `)
  const reopened: ReopenedReviewAnalysis[] = []
  const failed: SpentReopenFailure[] = []
  for (const raw of properties.rows) {
    if (reopened.length >= input.limit) break
    const row = raw as Row
    const scope = {
      organizationId: String(row.organization_id),
      propertyId: String(row.property_id),
    }
    try {
      for (;;) {
        const size = Math.min(
          OPERATOR_REOPEN_TRANSACTION_SIZE,
          input.limit - reopened.length,
        )
        if (size < 1) break
        const done = await db.transaction((tx) =>
          reopenProperty(tx, scope, size, input.occurredAt, 'spent'),
        )
        reopened.push(...done)
        if (done.length < size) break
      }
    } catch (error) {
      failed.push({
        ...scope,
        reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown error',
      })
    }
  }
  return { reopened, failed }
}

export const createAiReviewAnalysisReopenAdapter = (
  db: Database,
): AiReviewAnalysisReopenPort =>
  Object.freeze({
    async reopenAbandoned(input) {
      requireLimit(input.limit)
      const properties = await db.execute(sql`
        SELECT review.organization_id, review.property_id
        ${abandonedInCurrentLineageSql('left')}
        GROUP BY review.organization_id, review.property_id
        ORDER BY min(operation.updated_at)
        LIMIT ${input.limit}
      `)
      let reopened = 0
      for (const raw of properties.rows) {
        if (reopened >= input.limit) break
        const row = raw as Row
        const scope = {
          organizationId: String(row.organization_id),
          propertyId: String(row.property_id),
        }
        const done = await db.transaction((tx) =>
          reopenProperty(tx, scope, input.limit - reopened, input.occurredAt),
        )
        reopened += done.length
      }
      const spent = await db.execute(sql`
        SELECT count(*) AS left_unanalysed
        ${abandonedInCurrentLineageSql('spent')}
      `)
      return {
        reopened,
        leftUnanalysed: safeInteger(
          (spent.rows[0] as Row | undefined)?.left_unanalysed ?? 0,
          'unanalysed count',
        ),
      }
    },
  })

/** Most identities one retry decision reads: the Guest voice population's row limit. */
export const MAX_REVIEW_ANALYSIS_RETRY_CANDIDATES = 10_000

/** A review's analysis identity as its reader last saw it. */
export type ReviewAnalysisRetryCandidate = Readonly<{
  reviewId: string
  sourceRevision: number
  analysisSequence: number
}>

/**
 * Whether a review its reader found without an analysis result at this identity still
 * owes one.
 */
export type ReviewAnalysisRetryDecision =
  /** The worker or the first-enablement replay will still analyse this identity. */
  | 'owed'
  /** Nothing will: refused for a reason about the review, every reopen spent, settled
   *  with no further operation, or not analysable. */
  | 'final'
  /** A ready result is stored for this identity now, written after the reader looked. */
  | 'resulted'
  /** The review has moved on to a newer sequence in this source epoch. */
  | 'moved'
  /** What is stored proves none of these: the review is gone, the obligation of a
   *  revision older than the authorization is not the current enrollment's, or another
   *  revision's operation or result claims the same sequence. */
  | 'unknown'

export type ReviewAnalysisRetryDecisions =
  | Readonly<{
      status: 'decided'
      /** One decision per distinct candidate review. */
      decisions: ReadonlyMap<string, ReviewAnalysisRetryDecision>
    }>
  /** Review Analysis is no longer enabled for the Property under these epochs. */
  | Readonly<{ status: 'scope_changed' }>

type RetryScope = Readonly<{
  organizationId: string
  propertyId: string
  sourceEpoch: number
  reviewAnalysisEpoch: number
}>

/** Enrollment states whose first replay of the Property's history is still to come. */
const ENROLLMENT_STILL_REPLAYING: ReadonlySet<string> = new Set([
  'awaiting_assisted_approval',
  'queued',
  'running',
])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/**
 * One identity per review. Sequence 0 is a review never numbered, a row kept from before
 * sequences were written, which the first replay pins like any other at or below the
 * start (`analysis_sequence <= start`).
 */
function retryCandidates(
  candidates: readonly ReviewAnalysisRetryCandidate[],
): readonly ReviewAnalysisRetryCandidate[] {
  const byReview = new Map<string, ReviewAnalysisRetryCandidate>()
  for (const candidate of candidates) {
    if (
      !UUID.test(candidate.reviewId) ||
      !Number.isSafeInteger(candidate.sourceRevision) ||
      candidate.sourceRevision < 1 ||
      !Number.isSafeInteger(candidate.analysisSequence) ||
      candidate.analysisSequence < 0
    ) {
      throw new TypeError('Review Analysis retry candidate is invalid')
    }
    const seen = byReview.get(candidate.reviewId)
    if (
      seen !== undefined &&
      (seen.sourceRevision !== candidate.sourceRevision ||
        seen.analysisSequence !== candidate.analysisSequence)
    ) {
      throw new TypeError('Review Analysis retry candidates disagree about a review')
    }
    byReview.set(candidate.reviewId, candidate)
  }
  if (byReview.size > MAX_REVIEW_ANALYSIS_RETRY_CANDIDATES) {
    throw new TypeError('Too many Review Analysis retry candidates')
  }
  return [...byReview.values()]
}

/** What is stored about one candidate, in the worker's and the enrollment's own terms. */
type RetryEvidence = Readonly<{
  /** The review's sequence in this source epoch now; null when it is not there. */
  currentSequence: number | null
  /** The review is still at the candidate's revision and sequence. */
  current: boolean
  analysable: boolean
  settled: boolean
  analysed: boolean
  /** A backlog entry at exactly this revision and sequence. */
  queued: boolean
  /** An operation at exactly this revision and sequence is pending or executing. */
  open: boolean
  /** The operation at exactly this revision and sequence gave up with a reopen code. */
  recoverable: boolean
  /** An operation or result of another revision has this sequence. Never so when the
   *  data is sound: every new revision takes a fresh sequence. */
  otherRevision: boolean
  /** Abandoned operations of this revision, every sequence of it, the latest included. */
  failures: number
}>

/**
 * The rule. Above the authorization's start sequence the worker's: a sequence is owed
 * a settlement, and a settled one is reopened when its operation gave up for a reason
 * about nothing but the attempt, on text that can still be analysed, with reopens left
 * (a backlog entry only delays that). At or below it, only the enrollment's first
 * replay can analyse the revision; an earlier grant's failures promise nothing. Above
 * it, another revision's rows at the same sequence prove nothing for this identity: the
 * worker and the enrollment find a review's operation and result by sequence alone, so
 * no answer here could say what they will do.
 */
function decideRetry(
  candidate: ReviewAnalysisRetryCandidate,
  evidence: RetryEvidence | undefined,
  startSequence: number,
  enrollmentState: string | null,
): ReviewAnalysisRetryDecision {
  if (evidence === undefined) return 'unknown'
  if (!evidence.current) {
    return evidence.currentSequence !== null &&
      evidence.currentSequence > candidate.analysisSequence
      ? 'moved'
      : 'unknown'
  }
  if (evidence.queued || evidence.open) return 'owed'
  if (candidate.analysisSequence <= startSequence) {
    if (!evidence.analysable) return 'final'
    return enrollmentState !== null && ENROLLMENT_STILL_REPLAYING.has(enrollmentState)
      ? 'owed'
      : 'unknown'
  }
  if (evidence.otherRevision) return 'unknown'
  if (!evidence.settled) return 'owed'
  if (evidence.analysed) return 'resulted'
  return evidence.recoverable &&
    evidence.analysable &&
    evidence.failures <= AI_REVIEW_ANALYSIS_MAX_REOPENS
    ? 'owed'
    : 'final'
}

function readBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new Error(`Review Analysis retry read an invalid ${field}`)
  }
  return value
}

function readEvidence(row: Row): RetryEvidence {
  return {
    currentSequence:
      row.current_sequence === null || row.current_sequence === undefined
        ? null
        : safeInteger(row.current_sequence, 'current sequence'),
    current: readBoolean(row.current, 'current flag'),
    analysable: readBoolean(row.analysable, 'analysable flag'),
    settled: readBoolean(row.settled, 'settled flag'),
    analysed: readBoolean(row.analysed, 'analysed flag'),
    queued: readBoolean(row.queued, 'queued flag'),
    open: readBoolean(row.open, 'open flag'),
    recoverable: readBoolean(row.recoverable, 'recoverable flag'),
    otherRevision: readBoolean(row.other_revision, 'other revision flag'),
    failures: safeInteger(row.failures, 'failure count'),
  }
}

/**
 * Whether reviews that have no analysis result at these identities still owe one,
 * decided in one statement under the current authorization of one Property: Review
 * Analysis enabled at these source and analysis epochs, else `scope_changed`. Each
 * candidate must still be the review's current revision and sequence, as the worker
 * requires. Failures are counted once per review and revision, not per candidate. It
 * reads only identifiers and states, never content, and starts no work: the worker
 * sweep and the enrollment, which this mirrors, keep their own statements. An empty
 * list reads nothing. The caller owns the transaction and its statement timeout.
 */
export async function decideReviewAnalysisRetries(
  executor: Pick<Database, 'execute'>,
  input: RetryScope & Readonly<{ candidates: readonly ReviewAnalysisRetryCandidate[] }>,
): Promise<ReviewAnalysisRetryDecisions> {
  const candidates = retryCandidates(input.candidates)
  if (candidates.length === 0) return { status: 'decided', decisions: new Map() }
  const reviewIds = candidates.map((candidate) => candidate.reviewId)
  const epoch = sql`${input.reviewAnalysisEpoch}`
  const result = await executor.execute(sql`
    WITH authority AS (
      SELECT enablement.analysis_start_sequence AS start_sequence,
             enablement.authorization_lineage_id AS lineage_id
      FROM merchant_ai_enablement AS enablement
      WHERE enablement.organization_id = ${input.organizationId}
        AND enablement.property_id = ${input.propertyId}::uuid
        AND enablement.state = 'enabled'
        AND 'review_analysis' = ANY(enablement.capabilities)
        AND enablement.authorized_source_epoch = ${input.sourceEpoch}
        AND enablement.review_analysis_epoch = ${input.reviewAnalysisEpoch}
    ), enrollment AS (
      SELECT enrollment.state
      FROM ai_review_analysis_enrollments AS enrollment
      INNER JOIN authority
        ON enrollment.authorization_lineage_id = authority.lineage_id
       AND enrollment.analysis_start_sequence = authority.start_sequence
      WHERE enrollment.organization_id = ${input.organizationId}
        AND enrollment.property_id = ${input.propertyId}::uuid
        AND enrollment.source_epoch = ${input.sourceEpoch}
        AND enrollment.review_analysis_epoch = ${input.reviewAnalysisEpoch}
      ORDER BY enrollment.created_at DESC, enrollment.id DESC
      LIMIT 1
    ), wanted AS (
      SELECT candidate.review_id, candidate.source_revision, candidate.analysis_sequence
      FROM unnest(
        ${sql.param(reviewIds)}::uuid[],
        ${sql.param(candidates.map((candidate) => candidate.sourceRevision))}::bigint[],
        ${sql.param(candidates.map((candidate) => candidate.analysisSequence))}::bigint[]
      ) AS candidate(review_id, source_revision, analysis_sequence)
    ), property_operations AS MATERIALIZED (
      -- The Property's analysis operations of these reviews, read once: operations have
      -- no review index, so a check per candidate would scan them per candidate.
      SELECT operation.review_id, operation.source_revision, operation.analysis_sequence,
             operation.state, operation.failure_code
      FROM ai_operations AS operation
      WHERE operation.organization_id = ${input.organizationId}
        AND operation.property_id = ${input.propertyId}::uuid
        AND operation.command = 'analysis'
        AND operation.source_epoch = ${input.sourceEpoch}
        AND operation.review_id = ANY(${sql.param(reviewIds)}::uuid[])
    ), operations AS (
      -- At the candidate's exact revision and sequence, the worker's current operation;
      -- across every sequence of its revision, the give-ups the reopen budget counts.
      -- Another revision's operation at the same sequence is not this identity's.
      SELECT wanted.review_id,
        bool_or(
          operation.source_revision = wanted.source_revision
          AND operation.analysis_sequence = wanted.analysis_sequence
          AND operation.state IN ('pending', 'executing')
        ) AS open,
        bool_or(
          operation.source_revision = wanted.source_revision
          AND operation.analysis_sequence = wanted.analysis_sequence
          AND operation.state = 'failed'
          AND operation.failure_code IN (${REOPEN_CODES_SQL})
        ) AS recoverable,
        bool_or(
          operation.source_revision <> wanted.source_revision
          AND operation.analysis_sequence = wanted.analysis_sequence
        ) AS other_revision,
        count(*) FILTER (
          WHERE operation.source_revision = wanted.source_revision
            AND operation.state = 'failed'
            AND operation.failure_code IN (${REOPEN_CODES_SQL})
        ) AS failures
      FROM wanted
      INNER JOIN property_operations AS operation
        ON operation.review_id = wanted.review_id
      GROUP BY wanted.review_id
    )
    SELECT wanted.review_id::text AS review_id,
      (SELECT authority.start_sequence FROM authority) AS start_sequence,
      (SELECT enrollment.state FROM enrollment) AS enrollment_state,
      review.analysis_sequence AS current_sequence,
      COALESCE(
        review.source_revision = wanted.source_revision
          AND review.analysis_sequence = wanted.analysis_sequence,
        false
      ) AS current,
      ${ANALYSABLE_REVIEW_SQL} AS analysable,
      ${currentSequenceSettledSql(epoch)} AS settled,
      ${currentSequenceAnalysedSql(epoch)} AS analysed,
      EXISTS (
        SELECT 1
        FROM ai_review_analysis_backlog AS queued
        WHERE queued.organization_id = review.organization_id
          AND queued.property_id = review.property_id
          AND queued.review_id = review.id
          AND queued.source_epoch = review.source_epoch
          AND queued.source_revision = review.source_revision
          AND queued.analysis_sequence = review.analysis_sequence
      ) AS queued,
      COALESCE(operations.open, false) AS open,
      COALESCE(operations.recoverable, false) AS recoverable,
      COALESCE(operations.other_revision, false) OR EXISTS (
        SELECT 1
        FROM ai_review_analyses AS other
        WHERE other.organization_id = review.organization_id
          AND other.property_id = review.property_id
          AND other.review_id = review.id
          AND other.source_epoch = review.source_epoch
          AND other.analysis_sequence = review.analysis_sequence
          AND other.source_revision <> review.source_revision
      ) AS other_revision,
      COALESCE(operations.failures, 0) AS failures
    FROM wanted
    LEFT JOIN reviews AS review
      ON review.organization_id = ${input.organizationId}
     AND review.property_id = ${input.propertyId}::uuid
     AND review.id = wanted.review_id
     AND review.source_epoch = ${input.sourceEpoch}
    LEFT JOIN operations ON operations.review_id = wanted.review_id
  `)
  const rows = result.rows as readonly Row[]
  const first = rows[0]
  if (first === undefined || first.start_sequence === null) {
    return { status: 'scope_changed' }
  }
  const startSequence = safeInteger(first.start_sequence, 'start sequence')
  const enrollmentState =
    first.enrollment_state === null ? null : String(first.enrollment_state)
  const evidence = new Map(rows.map((row) => [String(row.review_id), readEvidence(row)]))
  return {
    status: 'decided',
    decisions: new Map(
      candidates.map((candidate) => [
        candidate.reviewId,
        decideRetry(
          candidate,
          evidence.get(candidate.reviewId),
          startSequence,
          enrollmentState,
        ),
      ]),
    ),
  }
}
