// Whether a current Urgent finding stops an AI reply suggestion: the pure rule behind
// `reply-urgent-conflict.server.ts` (design "Which guest facts can stop a suggestion").
//
// Three answers, and only the first lets a suggestion continue:
//  - clear: the source is the one the suggestion was bound to, and no current,
//    authorised Urgent finding contradicts the verified case. Review Analysis off, no
//    result yet, a result of an older revision, grant, epoch or canonical source, and a
//    legitimately expired one all land here: no guest evidence enters the decision.
//  - conflict: a current, authorised Urgent finding of this exact revision, and the
//    verified case is not a serious response the classifier supported on its own.
//  - indeterminate: the binding or the finding's authority cannot be established.
//    The caller withholds, exactly as for a conflict, and offers the editor.
//
// The answer names no reason, sequence or guest detail. A mention correction is a
// manager's word on one mention and never changes the analysis's own Urgent flag, so no
// correction is consulted here. An Urgent finding can never upgrade a case: the check
// only accepts or refuses the case the classifier's own evidence verified.
import { REVIEW_URGENT_REASONS_V3 } from '#/shared/analysis/review-analysis-v3'
import {
  replyScenarioDecisionSchema,
  WRITTEN_SCENARIOS,
  type ReplyScenarioVerification,
} from '#/shared/reply/reply-scenario'
import { sourceHoldsOperation } from '../execution/ai-review-source-fence.server'
import { analysisNoticeStillCovers } from './ai-analysis-notice-coverage.server'

export type ReplyUrgentConflictReason = 'access' | 'invalid_input' | 'source' | 'analysis'

export type ReplyUrgentConflict =
  | Readonly<{ status: 'clear' }>
  | Readonly<{ status: 'conflict' }>
  | Readonly<{ status: 'indeterminate'; reason: ReplyUrgentConflictReason }>

export type VerifiedReplyScenario = Extract<
  ReplyScenarioVerification,
  { status: 'verified' }
>

/** What the suggestion was bound to, supplied by the server on the caller's behalf. */
export type UrgentConflictBinding = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  googleConnectionId: string
  replyInputVersion: string
  verification: VerifiedReplyScenario
}>

/** The review's current source, as `sourceHoldsOperation` compares it, and its binding. */
export type UrgentConflictSource = Parameters<typeof sourceHoldsOperation>[0] &
  Readonly<{
    googleConnectionId: string | null
    replyInputVersion: string | null
    contentSourceEpoch: number
    contentSourceRevision: number
  }>

export type UrgentConflictAuthorization = Readonly<{
  state: string
  authorizationLineageId: string | null
  capabilities: readonly string[]
  reviewAnalysisEpoch: number
  authorizedSourceEpoch: number
  analysisStartSequence: number
  noticeVersion: string
  noticeDigest: string
  sourcePolicyId: string
  redactionProfileFamily: string
}>

export type UrgentConflictProfile = Readonly<{
  lifecycleState: string
  sourceEpoch: number
}>

/** The analysis stored at the review's current key, with the operation that wrote it. */
export type UrgentConflictAnalysis = Readonly<{
  sourceEpoch: number
  sourceRevision: number
  analysisSequence: number
  status: string
  urgentReason: string | null
  authorizationLineageId: string
  reviewAnalysisEpoch: number
  /** `analysisMatchesProcessingProfile` against the current profile, read in SQL. */
  matchesProfile: boolean
  expiresAt: Date
  operation: Readonly<{
    state: string
    command: string
    capability: string | null
    organizationId: string
    propertyId: string
    reviewId: string | null
    sourceEpoch: number | null
    sourceRevision: number | null
    analysisSequence: number | null
    authorizationLineageId: string | null
    noticeVersion: string | null
    noticeDigest: string | null
    sourcePolicyId: string | null
    redactionProfileVersion: string | null
    capabilityFences: unknown
    sourceDigest: string | null
    sourceByteCount: number | null
  }>
}>

export type UrgentConflictFacts = Readonly<{
  source: UrgentConflictSource | null
  authorization: UrgentConflictAuthorization | null
  profile: UrgentConflictProfile | null
  analysis: UrgentConflictAnalysis | null
}>

const CLEAR: ReplyUrgentConflict = { status: 'clear' }
const CONFLICT: ReplyUrgentConflict = { status: 'conflict' }
const indeterminate = (reason: ReplyUrgentConflictReason): ReplyUrgentConflict => ({
  status: 'indeterminate',
  reason,
})

const SUCCEEDED = new Set(['succeeded', 'succeeded_pending_delivery'])
const URGENT_REASONS: ReadonlySet<string> = new Set(REVIEW_URGENT_REASONS_V3)
const WRITTEN: ReadonlySet<string> = new Set(WRITTEN_SCENARIOS)

/** A verified case of the classifier's strict shape, checked again at this boundary. */
export function isVerifiedReplyScenario(value: unknown): value is VerifiedReplyScenario {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    candidate.status === 'verified' &&
    typeof candidate.case === 'string' &&
    WRITTEN.has(candidate.case) &&
    replyScenarioDecisionSchema.safeParse(candidate.decision).success
  )
}

/**
 * Every Urgent reason (safety, health, discrimination, a legal threat) needs the serious
 * response, and only one the classifier's own flags support: a clear answer whose
 * primary evidence is among its serious flags. The Urgent flag cannot supply them.
 */
export function supportsSeriousResponse(verification: VerifiedReplyScenario): boolean {
  const { decision } = verification
  return (
    verification.case === 'serious' &&
    decision.uncertainty === 'clear' &&
    decision.seriousRefs.length > 0 &&
    decision.primary.every((ref) => decision.seriousRefs.includes(ref))
  )
}

function sourceIsBound(
  binding: Omit<UrgentConflictBinding, 'verification'>,
  source: UrgentConflictSource,
  now: Date,
): boolean {
  return (
    source.googleConnectionId === binding.googleConnectionId &&
    source.replyInputVersion !== null &&
    source.replyInputVersion === binding.replyInputVersion &&
    source.contentSourceEpoch === source.sourceEpoch &&
    source.contentSourceRevision === source.sourceRevision &&
    source.contentExpiresAt > now
  )
}

function atCurrentKey(source: UrgentConflictSource, analysis: UrgentConflictAnalysis) {
  return (
    analysis.sourceEpoch === source.sourceEpoch &&
    analysis.sourceRevision === source.sourceRevision &&
    analysis.analysisSequence === source.analysisSequence
  )
}

/** Review Analysis is off for the Property: nothing it found may be used. */
function analysisOff(authorization: UrgentConflictAuthorization): boolean {
  return (
    authorization.state !== 'enabled' ||
    authorization.authorizationLineageId === null ||
    !authorization.capabilities.includes('review_analysis')
  )
}

/** Proved to belong to an earlier grant, epoch or notice, or to have expired. */
function supersededByGrant(
  authorization: UrgentConflictAuthorization,
  analysis: UrgentConflictAnalysis,
  now: Date,
): boolean {
  return (
    analysis.authorizationLineageId !== authorization.authorizationLineageId ||
    analysis.reviewAnalysisEpoch !== authorization.reviewAnalysisEpoch ||
    analysis.analysisSequence < authorization.analysisStartSequence ||
    analysis.sourceEpoch !== authorization.authorizedSourceEpoch ||
    analysis.expiresAt <= now ||
    !analysisNoticeStillCovers(
      {
        operationNoticeVersion: analysis.operation.noticeVersion,
        operationNoticeDigest: analysis.operation.noticeDigest,
      },
      authorization,
    )
  )
}

function fenceOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null
}

/** The stored row and the operation that wrote it agree, under the current grant. */
function operationWroteAnalysis(
  binding: Omit<UrgentConflictBinding, 'verification'>,
  authorization: UrgentConflictAuthorization,
  analysis: UrgentConflictAnalysis,
): boolean {
  const { operation } = analysis
  const fence = fenceOf(operation.capabilityFences)
  return (
    SUCCEEDED.has(operation.state) &&
    operation.command === 'analysis' &&
    operation.capability === 'review_analysis' &&
    operation.organizationId === binding.organizationId &&
    operation.propertyId === binding.propertyId &&
    operation.reviewId === binding.reviewId &&
    operation.sourceEpoch === analysis.sourceEpoch &&
    operation.sourceRevision === analysis.sourceRevision &&
    operation.analysisSequence === analysis.analysisSequence &&
    operation.authorizationLineageId === analysis.authorizationLineageId &&
    operation.sourcePolicyId === authorization.sourcePolicyId &&
    operation.redactionProfileVersion === authorization.redactionProfileFamily &&
    fence?.capability === 'review_analysis' &&
    fence.reviewAnalysisEpoch === authorization.reviewAnalysisEpoch
  )
}

function profileHolds(
  source: UrgentConflictSource,
  profile: UrgentConflictProfile | null,
  analysis: UrgentConflictAnalysis,
): boolean {
  return (
    profile !== null &&
    profile.lifecycleState === 'active' &&
    profile.sourceEpoch === source.sourceEpoch &&
    analysis.matchesProfile
  )
}

/** Decides from facts read together, in one transaction, after access was granted. */
export function decideReplyUrgentConflict(
  binding: UrgentConflictBinding,
  facts: UrgentConflictFacts,
  now: Date,
): ReplyUrgentConflict {
  return decideCurrentConflict(
    binding,
    facts,
    now,
    supportsSeriousResponse(binding.verification),
  )
}

/** A verified gateway signature over a serious case attests the same strict
 * primary/serious evidence check without retaining the original sentences. */
export function decideCurrentConflict(
  binding: Omit<UrgentConflictBinding, 'verification'>,
  facts: UrgentConflictFacts,
  now: Date,
  independentlySerious: boolean,
): ReplyUrgentConflict {
  const { source, authorization, profile, analysis } = facts
  if (source === null || !sourceIsBound(binding, source, now)) {
    return indeterminate('source')
  }
  if (
    analysis === null ||
    !atCurrentKey(source, analysis) ||
    analysis.status !== 'ready' ||
    analysis.urgentReason === null
  ) {
    return CLEAR
  }
  if (!URGENT_REASONS.has(analysis.urgentReason)) return indeterminate('analysis')
  if (authorization === null || analysisOff(authorization)) return CLEAR
  if (supersededByGrant(authorization, analysis, now)) return CLEAR
  if (
    !profileHolds(source, profile, analysis) ||
    !operationWroteAnalysis(binding, authorization, analysis) ||
    analysis.operation.sourceDigest === null ||
    analysis.operation.sourceByteCount === null
  ) {
    return indeterminate('analysis')
  }
  // A proved restatement under the same revision is older evidence.
  if (!sourceHoldsOperation(source, analysis.operation, analysis, now)) return CLEAR
  return independentlySerious ? CLEAR : CONFLICT
}
