import type { Reply } from './review-types'
import {
  replyCommandMayStart,
  type ReplyCommandSubject,
} from './reply-command-preconditions'

/** One positive decision about the existing submission. In-flight and
 * ambiguous work stays with the observation and reconciliation paths. */
export function reviewablePublication(
  reply: ReplyCommandSubject & Pick<Reply, 'publicationAttempts'>,
  lastOutcome: string | null,
) {
  if (replyCommandMayStart('approve', reply)) return 'approve' as const
  if (!replyCommandMayStart('retry_publication', reply) || reply.publicationCycle < 1)
    return null
  const reason = reply.publicationLastErrorClass
  if (reason !== 'retryable' && reason !== 'terminal_rejection') return null
  if (reply.publicationAttempts === 0)
    return lastOutcome === null ? ('retry' as const) : null
  const expected = reason === 'retryable' ? 'retryable_failure' : 'terminal_rejection'
  return lastOutcome === expected ? ('retry' as const) : null
}

type ReplyCondition = Readonly<{
  guest: 'same' | 'changed' | 'missing'
  origin: 'valid' | 'writer' | 'wording'
  content: boolean
  details: boolean
  ai: boolean
}>
type ReturnReason = 'changed' | 'missing' | 'writer' | 'wording' | 'details' | 'content'
export type PublicationDecision =
  | Readonly<{ kind: 'approve' | 'retry' }>
  | Readonly<{
      kind: 'return'
      cause: 'policy' | 'source_changed' | 'ai_draft_withdrawn'
      reasons: readonly ReturnReason[]
    }>

export function decisionForReply(
  action: 'approve' | 'retry',
  condition: ReplyCondition,
): PublicationDecision {
  const reasons: ReturnReason[] = []
  if (condition.guest !== 'same') reasons.push(condition.guest)
  if (condition.origin !== 'valid') reasons.push(condition.origin)
  if (!condition.details) reasons.push('details')
  if (!condition.content) reasons.push('content')
  if (reasons.length === 0) return { kind: action }
  const cause = condition.ai
    ? 'ai_draft_withdrawn'
    : condition.guest === 'changed'
      ? 'source_changed'
      : 'policy'
  return { kind: 'return', cause, reasons }
}

type TimedAdoption = Readonly<{
  adoptionId: string | null
  end: number | null
  reviewedInputVersion: string | null
  sourceEpoch: number
  materialReviewRevision: number
  expectedReplyDigest: string
  normalizationVersion: string
}>

/** The caller joins the latest actual attempt to its immutable authority.
 * Only that adoption can borrow that earlier timely eligibility check. */
export function timedAdoptionMatches(
  current: TimedAdoption,
  prior: TimedAdoption & Readonly<{ claimedAt: number; outcome: string }>,
) {
  return (
    prior.outcome === 'retryable_failure' &&
    current.adoptionId !== null &&
    current.adoptionId === prior.adoptionId &&
    current.end !== null &&
    current.end === prior.end &&
    prior.claimedAt < current.end &&
    current.reviewedInputVersion !== null &&
    current.reviewedInputVersion === prior.reviewedInputVersion &&
    current.sourceEpoch === prior.sourceEpoch &&
    current.materialReviewRevision === prior.materialReviewRevision &&
    current.normalizationVersion === prior.normalizationVersion &&
    current.expectedReplyDigest === prior.expectedReplyDigest
  )
}
