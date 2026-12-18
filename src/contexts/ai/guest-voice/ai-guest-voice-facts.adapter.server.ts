// The AI store's side of the Guest voice 2.0 read: which reviews have a current v3
// analysis, what each says, and the issues those mentions belong to. One consistent read
// of the Property's aggregate (the head is share-locked, as the insights read does), in
// the time budget of every AI dashboard read. Content-free: ids, days, stars, states and
// the analysis's mentions; no sentence and no text leaves this file.
//
// The interactive read also answers, for each comment of the authorised population it
// is given, what the store proves about that exact identity. Under the lock it tells an
// admitted result of the active profile from a filtered one and from a contribution
// still under another profile; the identities left without any record are the
// ambiguous ones, and this file alone selects them. After the lock is released it asks
// the retry decision about them once, in one bounded batch.
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm'
import type { Database, Tx } from '#/shared/db'
import { aiPropertyIssueGroups } from '#/shared/db/schema'
import type {
  AiGuestVoiceFactsPort,
  GuestVoiceCandidateOutcome,
  GuestVoiceDatedUnavailableReview,
  GuestVoiceFactsCandidate,
  GuestVoiceFactsPeriod,
  GuestVoiceFactsScope,
  GuestVoiceInteractiveFactsRead,
  GuestVoiceUnavailableReview,
} from './ai-guest-voice-facts.port.server'
import { MAX_GUEST_VOICE_FACTS_CANDIDATES } from './ai-guest-voice-facts.port.server'
import type { GuestVoiceReview } from './guest-voice-v2-facts.contracts'
import {
  readInteractiveAggregateHead,
  readLockedAggregateHead,
} from '../analysis/ai-property-aggregate-coverage.server'
import {
  AI_INSIGHTS_READ_BUDGET_MS,
  withStatementTimeout,
} from '../analysis/ai-read-timeout.server'
import {
  decideReviewAnalysisRetries,
  type ReviewAnalysisRetryDecision,
} from '../replay/reopen-store.server'
import {
  mapFactsRow,
  mapGroupRow,
  type FactsRow,
  type MappedFactsRow,
} from './ai-guest-voice-facts-rows.server'

/** The latest contribution of each review under the fences: a newer revision supersedes an older. */
function latestContributions(scope: GuestVoiceFactsScope) {
  return sql`
    SELECT DISTINCT ON (contribution.review_id) contribution.*
    FROM ai_property_aggregate_contributions AS contribution
    WHERE contribution.organization_id = ${scope.organizationId}
      AND contribution.property_id = ${scope.propertyId}::uuid
      AND contribution.source_epoch = ${scope.sourceEpoch}
      AND contribution.review_analysis_epoch = ${scope.reviewAnalysisEpoch}
      AND contribution.property_profile_version = ${scope.propertyProfileVersion}
    ORDER BY contribution.review_id, contribution.analysis_sequence DESC
  `
}

async function readHasV3(tx: Tx, scope: GuestVoiceFactsScope): Promise<boolean> {
  const result = await tx.execute<{ present: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1
      FROM ai_property_aggregate_contributions AS contribution
      INNER JOIN ai_review_analyses AS analysis
        ON analysis.organization_id = contribution.organization_id
       AND analysis.property_id = contribution.property_id
       AND analysis.review_id = contribution.review_id
       AND analysis.source_epoch = contribution.source_epoch
       AND analysis.source_revision = contribution.source_revision
       AND analysis.analysis_sequence = contribution.analysis_sequence
      WHERE contribution.organization_id = ${scope.organizationId}
        AND contribution.property_id = ${scope.propertyId}::uuid
        AND contribution.source_epoch = ${scope.sourceEpoch}
        AND contribution.review_analysis_epoch = ${scope.reviewAnalysisEpoch}
        AND contribution.property_profile_version = ${scope.propertyProfileVersion}
        AND contribution.status = 'ready'
        AND analysis.analysis_profile_version = 'review-analysis-v3'
    ) AS present
  `)
  return result.rows[0]?.present === true
}

/**
 * The effective mentions of a review as JSON, in the order the answer gave them: the
 * answer with a manager's corrections laid over it, which is the one place a correction
 * changes what the page counts. A removed topic's mentions are not there; a complaint
 * marked "not a problem" is there as neutral; a changed cause is there under its new
 * phrase and the issue it moved to (followed through a merge once, as every issue is).
 * The answer itself, and the evidence it cites, are untouched.
 */
function mentionsOf(contribution: SQL) {
  return sql`
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'ordinal', mention.mention_ordinal,
          'topic', mention.topic,
          'polarity', CASE WHEN correction.kind = 'not_a_problem' THEN 'neutral' ELSE mention.polarity END,
          'strength', mention.strength,
          'thing', CASE WHEN correction.kind = 'change_cause' THEN correction.replacement_thing ELSE mention.thing END,
          'cause', CASE WHEN correction.kind = 'change_cause' THEN correction.replacement_issue ELSE mention.issue END,
          'group', CASE WHEN correction.kind = 'change_cause'
            THEN COALESCE(replacement_group.merged_into_issue_id, correction.replacement_issue_group_id)
            ELSE COALESCE(issue_group.merged_into_issue_id, mention.issue_group_id) END,
          'names', mention.names_person
        )
        ORDER BY mention.mention_ordinal
      )
      FROM ai_property_aggregate_contribution_mentions AS mention
      LEFT JOIN ai_property_issue_groups AS issue_group
        ON issue_group.organization_id = mention.organization_id
       AND issue_group.property_id = mention.property_id
       AND issue_group.id = mention.issue_group_id
      LEFT JOIN ai_review_analysis_mention_corrections AS correction
        ON correction.organization_id = mention.organization_id
       AND correction.property_id = mention.property_id
       AND correction.review_id = mention.review_id
       AND correction.source_epoch = mention.source_epoch
       AND correction.source_revision = mention.source_revision
       AND correction.analysis_sequence = mention.analysis_sequence
       AND correction.mention_ordinal = mention.mention_ordinal
      LEFT JOIN ai_property_issue_groups AS replacement_group
        ON replacement_group.organization_id = correction.organization_id
       AND replacement_group.property_id = correction.property_id
       AND replacement_group.id = correction.replacement_issue_group_id
      WHERE mention.organization_id = ${contribution}.organization_id
        AND mention.property_id = ${contribution}.property_id
        AND mention.review_id = ${contribution}.review_id
        AND mention.source_epoch = ${contribution}.source_epoch
        AND mention.source_revision = ${contribution}.source_revision
        AND mention.analysis_sequence = ${contribution}.analysis_sequence
        AND correction.kind IS DISTINCT FROM 'remove_topic'
    ), '[]'::jsonb)
  `
}

/**
 * Whether the answer flagged any mention of the review as naming a person, counting a
 * mention a manager has set aside. A correction changes what the page counts; it does not
 * change the guest's words, so a name the analysis found is still in the review whatever
 * the manager did to the topic that carried it. The one guard behind every quote reads this.
 */
function namesAPerson(contribution: SQL) {
  return sql`
    EXISTS (
      SELECT 1
      FROM ai_property_aggregate_contribution_mentions AS named
      WHERE named.organization_id = ${contribution}.organization_id
        AND named.property_id = ${contribution}.property_id
        AND named.review_id = ${contribution}.review_id
        AND named.source_epoch = ${contribution}.source_epoch
        AND named.source_revision = ${contribution}.source_revision
        AND named.analysis_sequence = ${contribution}.analysis_sequence
        AND named.names_person IS NOT NULL
    )
  `
}

type FactsRead = 'weekly' | 'interactive'

/**
 * The interactive read admits an analysis only under its contribution's Review Analysis
 * epoch: the contribution's foreign key names the analysis's identity, not its epoch.
 * Monday's read keeps the join it had.
 */
function analysisEpochOf(read: FactsRead, contribution: SQL): SQL {
  return read === 'interactive'
    ? sql`AND analysis.review_analysis_epoch = ${contribution}.review_analysis_epoch`
    : sql``
}

async function readFactsRows(
  tx: Tx,
  scope: GuestVoiceFactsScope,
  period: GuestVoiceFactsPeriod,
  read: FactsRead,
): Promise<readonly FactsRow[]> {
  const latest = sql.raw('latest')
  const result = await tx.execute<FactsRow>(sql`
    WITH latest AS (${latestContributions(scope)})
    SELECT
      latest.review_id::text AS "reviewId",
      latest.source_revision::float8 AS "sourceRevision",
      latest.analysis_sequence::float8 AS "analysisSequence",
      latest.local_date::text AS "localDate",
      latest.rating AS rating,
      analysis.status AS status,
      analysis.urgent_reason AS "urgentReason",
      ${namesAPerson(latest)} AS "namesAPerson",
      ${mentionsOf(latest)} AS mentions
    FROM latest
    INNER JOIN ai_review_analyses AS analysis
      ON analysis.organization_id = latest.organization_id
     AND analysis.property_id = latest.property_id
     AND analysis.review_id = latest.review_id
     AND analysis.source_epoch = latest.source_epoch
     AND analysis.source_revision = latest.source_revision
     AND analysis.analysis_sequence = latest.analysis_sequence
     ${analysisEpochOf(read, latest)}
    INNER JOIN ai_operations AS operation ON operation.id = analysis.operation_id
    WHERE latest.status = analysis.status
      AND latest.status IN ('ready', 'unavailable')
      AND latest.local_date BETWEEN ${period.startLocalDate}::date AND ${period.endLocalDate}::date
      AND operation.state IN ('succeeded_pending_delivery', 'succeeded')
      AND analysis.analysis_profile_version = 'review-analysis-v3'
    ORDER BY latest.local_date, latest.review_id
  `)
  return result.rows
}

/** Settled sequences without a contribution need no provider result to close coverage. */
async function readTerminalExclusions(
  tx: Tx,
  scope: GuestVoiceFactsScope,
): Promise<readonly GuestVoiceUnavailableReview[]> {
  const result = await tx.execute<{ reviewId: string; analysisSequence: number }>(sql`
    WITH latest_settlements AS (
      SELECT DISTINCT ON (settlement.review_id)
        settlement.review_id, settlement.analysis_sequence
      FROM ai_property_aggregate_settlements AS settlement
      WHERE settlement.organization_id = ${scope.organizationId}
        AND settlement.property_id = ${scope.propertyId}::uuid
        AND settlement.source_epoch = ${scope.sourceEpoch}
        AND settlement.review_analysis_epoch = ${scope.reviewAnalysisEpoch}
      ORDER BY settlement.review_id, settlement.analysis_sequence DESC
    )
    SELECT settlement.review_id::text AS "reviewId",
      settlement.analysis_sequence::float8 AS "analysisSequence"
    FROM latest_settlements AS settlement
    WHERE NOT EXISTS (
      SELECT 1 FROM ai_property_aggregate_contributions AS contribution
      WHERE contribution.organization_id = ${scope.organizationId}
        AND contribution.property_id = ${scope.propertyId}::uuid
        AND contribution.source_epoch = ${scope.sourceEpoch}
        AND contribution.review_analysis_epoch = ${scope.reviewAnalysisEpoch}
        AND contribution.property_profile_version = ${scope.propertyProfileVersion}
        AND contribution.review_id = settlement.review_id
        AND contribution.analysis_sequence = settlement.analysis_sequence
    )
  `)
  return result.rows.map((row) => {
    if (!Number.isSafeInteger(row.analysisSequence) || row.analysisSequence < 1) {
      throw new Error('Guest voice exclusion has an invalid sequence')
    }
    return { ...row, sourceRevision: null, localDate: null }
  })
}

function splitRows(
  rows: readonly FactsRow[],
  sourceEpoch: number,
): Readonly<{
  reviews: readonly GuestVoiceReview[]
  unavailable: readonly GuestVoiceUnavailableReview[]
}> {
  const reviews: GuestVoiceReview[] = []
  const unavailable: GuestVoiceUnavailableReview[] = []
  for (const row of rows) {
    const mapped: MappedFactsRow = mapFactsRow(row, sourceEpoch)
    if (mapped.kind === 'ready') reviews.push(mapped.review)
    else unavailable.push(mapped.review)
  }
  return { reviews, unavailable }
}

async function readIssueGroups(tx: Tx, scope: GuestVoiceFactsScope) {
  const rows = await tx
    .select({
      id: sql<string>`${aiPropertyIssueGroups.id}::text`,
      topic: aiPropertyIssueGroups.topic,
      canonicalThing: aiPropertyIssueGroups.canonicalThing,
      displayName: aiPropertyIssueGroups.displayName,
      hidden: sql<boolean>`${aiPropertyIssueGroups.hiddenAt} IS NOT NULL`,
    })
    .from(aiPropertyIssueGroups)
    .where(
      and(
        eq(aiPropertyIssueGroups.organizationId, scope.organizationId),
        eq(aiPropertyIssueGroups.propertyId, scope.propertyId),
        isNull(aiPropertyIssueGroups.mergedIntoIssueId),
      ),
    )
  return rows.map(mapGroupRow)
}

const CANDIDATE_REVIEW_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/**
 * One identity per review, checked before any of it reaches a statement. Sequence 0 is a
 * review never numbered, a row kept from before sequences were written: an identity at
 * or below the start like any other, never a malformed request.
 */
function distinctCandidates(
  candidates: readonly GuestVoiceFactsCandidate[],
): readonly GuestVoiceFactsCandidate[] {
  const byReview = new Map<string, GuestVoiceFactsCandidate>()
  for (const candidate of candidates) {
    if (
      !CANDIDATE_REVIEW_ID.test(candidate.reviewId) ||
      !Number.isSafeInteger(candidate.sourceRevision) ||
      candidate.sourceRevision < 1 ||
      !Number.isSafeInteger(candidate.analysisSequence) ||
      candidate.analysisSequence < 0
    ) {
      throw new TypeError('Guest voice facts candidate is invalid')
    }
    const seen = byReview.get(candidate.reviewId)
    if (
      seen !== undefined &&
      (seen.sourceRevision !== candidate.sourceRevision ||
        seen.analysisSequence !== candidate.analysisSequence)
    ) {
      throw new TypeError('Guest voice facts candidates disagree about a review')
    }
    byReview.set(candidate.reviewId, {
      reviewId: candidate.reviewId,
      sourceRevision: candidate.sourceRevision,
      analysisSequence: candidate.analysisSequence,
    })
  }
  if (byReview.size > MAX_GUEST_VOICE_FACTS_CANDIDATES) {
    throw new TypeError('Too many Guest voice facts candidates')
  }
  return [...byReview.values()]
}

/** What the aggregate holds at one candidate's exact identity, read under the lock. */
type CandidateRecord = Readonly<{
  /** The active profile has a contribution at the candidate's revision and sequence. */
  activeExact: boolean
  /** ...that the interactive facts read admits: matching statuses, a delivered v3
   *  operation, an analysis under the contribution's epoch. */
  admitted: boolean
  /** Another profile of the same epochs still has one there: a rebuild in progress. */
  otherProfile: boolean
  /** The active profile has a contribution at a newer sequence of the review. */
  superseded: boolean
}>

type CandidateRecordRow = Readonly<{
  reviewId: string
  activeExact: unknown
  admitted: unknown
  otherProfile: unknown
  superseded: unknown
}>

function recordFlag(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new Error('Guest voice candidate record has an invalid flag')
  }
  return value
}

/**
 * Every contribution of the candidates' reviews under these epochs, in any profile, so
 * that a contribution still under another profile prevents a false exclusion. Only the
 * active profile's contribution can be admitted as a result.
 */
async function readCandidateRecords(
  tx: Tx,
  scope: GuestVoiceFactsScope,
  candidates: readonly GuestVoiceFactsCandidate[],
): Promise<ReadonlyMap<string, CandidateRecord>> {
  if (candidates.length === 0) return new Map()
  const active = sql`records.property_profile_version = ${scope.propertyProfileVersion}`
  const exact = sql`records.source_revision = wanted.source_revision
    AND records.analysis_sequence = wanted.analysis_sequence`
  const result = await tx.execute<CandidateRecordRow>(sql`
    WITH wanted AS (
      SELECT candidate.review_id, candidate.source_revision, candidate.analysis_sequence
      FROM unnest(
        ${sql.param(candidates.map((candidate) => candidate.reviewId))}::uuid[],
        ${sql.param(candidates.map((candidate) => candidate.sourceRevision))}::bigint[],
        ${sql.param(candidates.map((candidate) => candidate.analysisSequence))}::bigint[]
      ) AS candidate(review_id, source_revision, analysis_sequence)
    ), records AS (
      SELECT contribution.review_id, contribution.source_revision,
        contribution.analysis_sequence, contribution.property_profile_version,
        (
          contribution.status = analysis.status
          AND contribution.status IN ('ready', 'unavailable')
          AND operation.state IN ('succeeded_pending_delivery', 'succeeded')
          AND analysis.analysis_profile_version = 'review-analysis-v3'
        ) AS admitted
      FROM ai_property_aggregate_contributions AS contribution
      INNER JOIN (SELECT DISTINCT review_id FROM wanted) AS candidate_review
        ON candidate_review.review_id = contribution.review_id
      LEFT JOIN ai_review_analyses AS analysis
        ON analysis.organization_id = contribution.organization_id
       AND analysis.property_id = contribution.property_id
       AND analysis.review_id = contribution.review_id
       AND analysis.source_epoch = contribution.source_epoch
       AND analysis.source_revision = contribution.source_revision
       AND analysis.analysis_sequence = contribution.analysis_sequence
       ${analysisEpochOf('interactive', sql.raw('contribution'))}
      LEFT JOIN ai_operations AS operation ON operation.id = analysis.operation_id
      WHERE contribution.organization_id = ${scope.organizationId}
        AND contribution.property_id = ${scope.propertyId}::uuid
        AND contribution.source_epoch = ${scope.sourceEpoch}
        AND contribution.review_analysis_epoch = ${scope.reviewAnalysisEpoch}
    )
    SELECT wanted.review_id::text AS "reviewId",
      COALESCE(bool_or(${active} AND ${exact}), false) AS "activeExact",
      COALESCE(bool_or(${active} AND ${exact} AND records.admitted), false) AS "admitted",
      COALESCE(bool_or(NOT (${active}) AND ${exact}), false) AS "otherProfile",
      COALESCE(
        bool_or(${active} AND records.analysis_sequence > wanted.analysis_sequence),
        false
      ) AS "superseded"
    FROM wanted
    LEFT JOIN records ON records.review_id = wanted.review_id
    GROUP BY wanted.review_id
  `)
  return new Map(
    result.rows.map((row) => [
      row.reviewId,
      {
        activeExact: recordFlag(row.activeExact),
        admitted: recordFlag(row.admitted),
        otherProfile: recordFlag(row.otherProfile),
        superseded: recordFlag(row.superseded),
      },
    ]),
  )
}

/** The outcome the locked records prove alone; null leaves it to the retry decision. */
function lockedOutcome(record: CandidateRecord): GuestVoiceCandidateOutcome | null {
  // An older identity of a review whose newer one has a record: not settled by it.
  if (record.superseded) return 'pending'
  // A current contribution the facts read filters out (a conflicting result, version
  // or operation) proves nothing either way.
  if (record.activeExact) return record.admitted ? 'recorded' : 'unknown'
  // Still under another profile while this one is rebuilt: not excluded.
  if (record.otherProfile) return 'pending'
  return null
}

const RETRY_OUTCOMES: Readonly<
  Record<ReviewAnalysisRetryDecision, GuestVoiceCandidateOutcome>
> = Object.freeze({
  owed: 'pending',
  // Written since the lock was released: the next read counts it.
  resulted: 'pending',
  // Newer work since the population was read: the next read carries it.
  moved: 'pending',
  final: 'unavailable',
  unknown: 'unknown',
})

type RetryRead =
  | Readonly<{ status: 'not_needed' }>
  | Readonly<{
      status: 'checked'
      decisions: ReadonlyMap<string, ReviewAnalysisRetryDecision>
    }>
  | Readonly<{ status: 'failed' }>
  | Readonly<{ status: 'scope_changed' }>

function isReadTimeout(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    '_tag' in error &&
    error._tag === 'AiInsightsReadTimeout'
  )
}

/**
 * The single batched retry decision, after the facts lock is released and in the same
 * read budget. A timeout leaves those candidates unknown and keeps the facts; any other
 * failure is the read's failure.
 */
async function readRetryDecisions(
  db: Database,
  scope: GuestVoiceFactsScope,
  ambiguous: readonly GuestVoiceFactsCandidate[],
): Promise<RetryRead> {
  if (ambiguous.length === 0) return { status: 'not_needed' }
  try {
    const decided = await withStatementTimeout(db, AI_INSIGHTS_READ_BUDGET_MS, (tx) =>
      decideReviewAnalysisRetries(tx, {
        organizationId: scope.organizationId,
        propertyId: scope.propertyId,
        sourceEpoch: scope.sourceEpoch,
        reviewAnalysisEpoch: scope.reviewAnalysisEpoch,
        candidates: ambiguous,
      }),
    )
    return decided.status === 'scope_changed'
      ? decided
      : { status: 'checked', decisions: decided.decisions }
  } catch (error) {
    if (isReadTimeout(error)) return { status: 'failed' }
    throw error
  }
}

function datedUnavailable(
  review: GuestVoiceUnavailableReview,
): GuestVoiceDatedUnavailableReview {
  if (review.sourceRevision === null) {
    throw new Error('Guest voice unavailable result has no revision')
  }
  return review
}

function candidateOutcomes(
  candidates: readonly GuestVoiceFactsCandidate[],
  records: ReadonlyMap<string, CandidateRecord>,
): Readonly<{
  locked: ReadonlyMap<string, GuestVoiceCandidateOutcome>
  ambiguous: readonly GuestVoiceFactsCandidate[]
}> {
  const locked = new Map<string, GuestVoiceCandidateOutcome>()
  const ambiguous: GuestVoiceFactsCandidate[] = []
  for (const candidate of candidates) {
    const record = records.get(candidate.reviewId)
    if (record === undefined) throw new Error('Guest voice candidate read lost a review')
    const outcome = lockedOutcome(record)
    if (outcome === null) ambiguous.push(candidate)
    else locked.set(candidate.reviewId, outcome)
  }
  return { locked, ambiguous }
}

function mergeOutcomes(
  candidates: readonly GuestVoiceFactsCandidate[],
  locked: ReadonlyMap<string, GuestVoiceCandidateOutcome>,
  retries: Exclude<RetryRead, { status: 'scope_changed' }>,
): ReadonlyMap<string, GuestVoiceCandidateOutcome> {
  return new Map(
    candidates.map((candidate): [string, GuestVoiceCandidateOutcome] => {
      const known = locked.get(candidate.reviewId)
      if (known !== undefined) return [candidate.reviewId, known]
      const decision =
        retries.status === 'checked'
          ? retries.decisions.get(candidate.reviewId)
          : undefined
      return [
        candidate.reviewId,
        decision === undefined ? 'unknown' : RETRY_OUTCOMES[decision],
      ]
    }),
  )
}

/**
 * The interactive read. Authority first, then each head, under the aggregate's shared
 * locks; the facts and the candidates' records come from the same locked state. The
 * lock is released before the retry decision, and nothing here starts any work.
 */
async function readInteractiveFacts(
  db: Database,
  scope: GuestVoiceFactsScope,
  period: GuestVoiceFactsPeriod,
  input: readonly GuestVoiceFactsCandidate[],
): Promise<GuestVoiceInteractiveFactsRead> {
  const candidates = distinctCandidates(input)
  const locked = await withStatementTimeout(
    db,
    AI_INSIGHTS_READ_BUDGET_MS,
    async (tx) => {
      const admission = await readInteractiveAggregateHead(tx, scope)
      if (admission.status !== 'readable') return { status: admission.status } as const
      const rows = await readFactsRows(tx, scope, period, 'interactive')
      const records = await readCandidateRecords(tx, scope, candidates)
      const groups = await readIssueGroups(tx, scope)
      return {
        status: 'readable',
        coverage: admission.coverage,
        rows,
        records,
        groups,
      } as const
    },
  )
  if (locked.status !== 'readable') return { status: locked.status }
  const { reviews, unavailable } = splitRows(locked.rows, scope.sourceEpoch)
  const outcomes = candidateOutcomes(candidates, locked.records)
  const retries = await readRetryDecisions(db, scope, outcomes.ambiguous)
  if (retries.status === 'scope_changed') return { status: 'denied' }
  return {
    status: 'readable',
    coverage: locked.coverage,
    reviews,
    unavailable: unavailable.map(datedUnavailable),
    groups: locked.groups,
    outcomes: mergeOutcomes(candidates, outcomes.locked, retries),
    retryRead: retries.status,
  }
}

export function createAiGuestVoiceFactsAdapter(db: Database): AiGuestVoiceFactsPort {
  return {
    hasV3Analyses: (scope) =>
      withStatementTimeout(db, AI_INSIGHTS_READ_BUDGET_MS, (tx) => readHasV3(tx, scope)),

    readFacts: (scope, period) =>
      withStatementTimeout(db, AI_INSIGHTS_READ_BUDGET_MS, async (tx) => {
        const locked = await readLockedAggregateHead(tx, scope)
        if (locked === null) return null
        const rows = await readFactsRows(tx, scope, period, 'weekly')
        const { reviews, unavailable } = splitRows(rows, scope.sourceEpoch)
        const terminalExclusions = await readTerminalExclusions(tx, scope)
        return {
          coverage: locked.coverage,
          reviews,
          unavailable: [...unavailable, ...terminalExclusions],
          groups: await readIssueGroups(tx, scope),
        }
      }),

    readInteractiveFacts: (scope, period, candidates) =>
      readInteractiveFacts(db, scope, period, candidates),
  }
}
