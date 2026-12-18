// Coverage of one Property's aggregate head: how many settlements Review
// Analysis owes it, and how many it has.
//
// Every sequence after the authorization's start and up to the review head is
// owed a settlement, except the ones the Review writer gave back
// (`review_ai_analysis_released_sequences`, migration 0068). The released
// count is limited to that range and to the numbers no settlement already
// counts, so a number that is both is counted once, as the settlement.

import { and, eq, sql } from 'drizzle-orm'
import type { Database, Tx } from '#/shared/db'
import { readReleasedAwaitingSequenceCount } from '#/shared/db/review-analysis-released-sequences'
import {
  aiPropertyAggregateHeads,
  merchantAiEnablement,
  reviewAiAnalysisHeads,
} from '#/shared/db/schema'
import type { AiPropertyAggregateCoverage } from './ai-property-aggregate-store.port.server'

async function readAnalysisCoverage(
  executor: Pick<Database, 'execute'>,
  input: Readonly<{
    organizationId: string
    propertyId: string
    sourceEpoch: number
    reviewAnalysisEpoch: number
    settledAnalysisCount: number
    headSequence: number
    analysisStartSequence: number
  }>,
): Promise<AiPropertyAggregateCoverage> {
  const releasedSequenceCount = await readReleasedAwaitingSequenceCount(executor, {
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    sourceEpoch: input.sourceEpoch,
    reviewAnalysisEpoch: input.reviewAnalysisEpoch,
    startSequence: input.analysisStartSequence,
    headSequence: input.headSequence,
  })
  const expectedAnalysisCount =
    input.headSequence - input.analysisStartSequence - releasedSequenceCount
  if (
    !Number.isSafeInteger(expectedAnalysisCount) ||
    expectedAnalysisCount < 0 ||
    input.settledAnalysisCount > expectedAnalysisCount
  ) {
    throw new Error('Property aggregate coverage is invalid')
  }
  return Object.freeze({
    settledAnalysisCount: input.settledAnalysisCount,
    expectedAnalysisCount,
    awaitingAnalysisCount: expectedAnalysisCount - input.settledAnalysisCount,
  })
}

export type LockedAggregateHead = Readonly<{
  head: typeof aiPropertyAggregateHeads.$inferSelect
  coverage: AiPropertyAggregateCoverage
}>

type AggregateHeadScope = Readonly<{
  organizationId: string
  propertyId: string
  sourceEpoch: number
  reviewAnalysisEpoch: number
  propertyProfileVersion: number
}>

/**
 * The authorization row the read is fenced by, share-locked. `enabled` also asks that
 * Review Analysis be switched on: the interactive read refuses a Property whose
 * capability is off at unchanged epochs, which the weekly read never asked.
 */
async function lockAuthorization(
  tx: Tx,
  input: AggregateHeadScope,
  require: 'fenced' | 'enabled',
) {
  const enabled =
    require === 'enabled'
      ? [
          eq(merchantAiEnablement.state, 'enabled'),
          sql`'review_analysis' = ANY(${merchantAiEnablement.capabilities})`,
        ]
      : []
  const [authorization] = await tx
    .select({ analysisStartSequence: merchantAiEnablement.analysisStartSequence })
    .from(merchantAiEnablement)
    .where(
      and(
        eq(merchantAiEnablement.organizationId, input.organizationId),
        eq(merchantAiEnablement.propertyId, input.propertyId),
        eq(merchantAiEnablement.authorizedSourceEpoch, input.sourceEpoch),
        eq(merchantAiEnablement.reviewAnalysisEpoch, input.reviewAnalysisEpoch),
        ...enabled,
      ),
    )
    .limit(1)
    .for('share')
  return authorization
}

async function lockReviewHead(tx: Tx, input: AggregateHeadScope) {
  const [reviewHead] = await tx
    .select({ headSequence: reviewAiAnalysisHeads.headSequence })
    .from(reviewAiAnalysisHeads)
    .where(
      and(
        eq(reviewAiAnalysisHeads.organizationId, input.organizationId),
        eq(reviewAiAnalysisHeads.propertyId, input.propertyId),
        eq(reviewAiAnalysisHeads.sourceEpoch, input.sourceEpoch),
      ),
    )
    .limit(1)
    .for('share')
  return reviewHead
}

async function lockAggregateHead(tx: Tx, input: AggregateHeadScope) {
  const [head] = await tx
    .select()
    .from(aiPropertyAggregateHeads)
    .where(
      and(
        eq(aiPropertyAggregateHeads.organizationId, input.organizationId),
        eq(aiPropertyAggregateHeads.propertyId, input.propertyId),
        eq(aiPropertyAggregateHeads.sourceEpoch, input.sourceEpoch),
        eq(aiPropertyAggregateHeads.reviewAnalysisEpoch, input.reviewAnalysisEpoch),
        eq(aiPropertyAggregateHeads.propertyProfileVersion, input.propertyProfileVersion),
      ),
    )
    .limit(1)
    .for('share')
  return head
}

/**
 * The Property's aggregate head and how far its analysis is, read together under
 * share locks so that what the caller reads next belongs to the same head: a writer
 * of this Property waits for the read, or the read waits for the writer. Null when
 * the authorization, the review head or the aggregate head is not there yet.
 *
 * Coverage is read from THIS head, not from the profile-independent settlement
 * ledger: the figures under it are profile-scoped, so a ledger count would declare a
 * freshly rolled profile complete over an empty window.
 */
export async function readLockedAggregateHead(
  tx: Tx,
  input: AggregateHeadScope,
): Promise<LockedAggregateHead | null> {
  const authorization = await lockAuthorization(tx, input, 'fenced')
  const reviewHead = await lockReviewHead(tx, input)
  const head = await lockAggregateHead(tx, input)
  if (!authorization || !reviewHead || !head) return null
  const coverage = await readAnalysisCoverage(tx, {
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    sourceEpoch: input.sourceEpoch,
    reviewAnalysisEpoch: input.reviewAnalysisEpoch,
    settledAnalysisCount: head.settledAnalysisCount,
    headSequence: reviewHead.headSequence,
    analysisStartSequence: authorization.analysisStartSequence,
  })
  return { head, coverage }
}

/**
 * What an interactive read found under the same share locks, told apart: authority
 * lost, no Review sequence head for this source epoch, no aggregate for this profile
 * yet, or an aggregate to read. Authority is settled first (Review Analysis enabled,
 * this Organization and Property, both epochs), so a missing head is never read as a
 * Property without reviews while access is gone. Nothing is created here.
 */
export type InteractiveAggregateHead =
  | Readonly<{ status: 'denied' }>
  | Readonly<{ status: 'missing_review_head'; analysisStartSequence: number }>
  | Readonly<{
      status: 'missing_aggregate'
      analysisStartSequence: number
      headSequence: number
    }>
  | (LockedAggregateHead &
      Readonly<{
        status: 'readable'
        analysisStartSequence: number
        headSequence: number
      }>)

const DENIED: InteractiveAggregateHead = Object.freeze({ status: 'denied' })

/**
 * The interactive form of `readLockedAggregateHead`, in its lock order. A head that is
 * absent once authority is proved is reported, never treated as permission or as zero.
 */
export async function readInteractiveAggregateHead(
  tx: Tx,
  input: AggregateHeadScope,
): Promise<InteractiveAggregateHead> {
  const authorization = await lockAuthorization(tx, input, 'enabled')
  if (!authorization) return DENIED
  const { analysisStartSequence } = authorization
  const reviewHead = await lockReviewHead(tx, input)
  if (!reviewHead) return { status: 'missing_review_head', analysisStartSequence }
  const { headSequence } = reviewHead
  const head = await lockAggregateHead(tx, input)
  if (!head) return { status: 'missing_aggregate', analysisStartSequence, headSequence }
  const coverage = await readAnalysisCoverage(tx, {
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    sourceEpoch: input.sourceEpoch,
    reviewAnalysisEpoch: input.reviewAnalysisEpoch,
    settledAnalysisCount: head.settledAnalysisCount,
    headSequence,
    analysisStartSequence,
  })
  return { status: 'readable', analysisStartSequence, headSequence, head, coverage }
}
