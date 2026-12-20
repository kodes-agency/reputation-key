import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceReview,
} from './guest-voice-v2-facts.contracts'
import type { AiPropertyAggregateCoverage } from '../analysis/ai-property-aggregate-store.port.server'

/**
 * The Property and the fences a Guest voice 2.0 read is made under: the same four the
 * v2 insights read passes the aggregate store, so a Property whose authorization, source
 * or processing profile has moved reads nothing of what came before.
 */
export type GuestVoiceFactsScope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  sourceEpoch: number
  reviewAnalysisEpoch: number
  propertyProfileVersion: number
}>

export type GuestVoiceFactsPeriod = Readonly<{
  startLocalDate: string
  endLocalDate: string
}>

/** A settled exclusion, including one that never produced an analysis row. */
export type GuestVoiceUnavailableReview = Readonly<{
  reviewId: string
  analysisSequence: number
}> &
  (
    | Readonly<{ sourceRevision: number; localDate: string }>
    /** The settlement ledger identifies the issued sequence, without a revision or day. */
    | Readonly<{ sourceRevision: null; localDate: null }>
  )

/** An unavailable analysis RESULT of the active profile: dated, and final. */
export type GuestVoiceDatedUnavailableReview = Extract<
  GuestVoiceUnavailableReview,
  { sourceRevision: number }
>

export type GuestVoiceFactsRead = Readonly<{
  /** How far the analysis is: reviews owed and reviews settled. */
  coverage: AiPropertyAggregateCoverage
  /** Reviews with a current, ready v3 analysis in the period, with their mentions. */
  reviews: readonly GuestVoiceReview[]
  unavailable: readonly GuestVoiceUnavailableReview[]
  /** The Property's issues, with a manager's names and hiding. */
  groups: readonly GuestVoiceIssueGroup[]
}>

/** Most candidate identities one interactive read takes: the population's row limit. */
export const MAX_GUEST_VOICE_FACTS_CANDIDATES = 10_000

/**
 * One comment of the authorised population, exactly as Review issued it. A population
 * row (`AiTrendPopulationReview`) is one as it stands.
 */
export type GuestVoiceFactsCandidate = Readonly<{
  reviewId: string
  sourceRevision: number
  analysisSequence: number
}>

/**
 * What the AI store proves about one candidate's exact identity (review, revision and
 * sequence). Only the active profile supplies results; another profile can only keep a
 * review from being declared excluded while it is rebuilt.
 */
export type GuestVoiceCandidateOutcome =
  /**
   * The active profile holds an admitted result at this exact identity: it is in
   * `reviews` (ready) or `unavailable` (final) when its day lies in the period. A
   * candidate marked so but absent from both, or there on another day, is a
   * contradiction for the join, not a count.
   */
  | 'recorded'
  /**
   * Owed under the current authorization: no settlement yet above the start sequence,
   * queued or executing, a recoverable failure the worker reopens, an initial replay the
   * current enrollment still owes, a review that moved on to newer work since the
   * population was read, or a contribution still under another profile of the same
   * epochs (a rebuild). It makes no promise that a provider is running.
   */
  | 'pending'
  /**
   * Final without a result: refused for a reason about the review, every reopen spent,
   * settled with no further operation, or not analysable.
   */
  | 'unavailable'
  /**
   * Not proved either way: a current record filtered out by a conflicting result,
   * version or operation; a contradictory or unproved obligation; a review that is no
   * longer there; or a retry read that timed out. Never a count.
   */
  | 'unknown'

/**
 * The interactive read. Authority and both heads are read under the aggregate's shared
 * locks before anything else; nothing is counted unless the read is `readable`.
 */
export type GuestVoiceInteractiveFactsRead =
  /**
   * Review Analysis is not enabled for the Property under these epochs, under the lock or
   * again when the retry read ran. No counts, even for an empty period.
   */
  | Readonly<{ status: 'denied' }>
  /** Authorized, but Review has no analysis sequence head for this source epoch. */
  | Readonly<{ status: 'missing_review_head' }>
  /** Authorized with a review head, but no aggregate for this profile version yet. */
  | Readonly<{ status: 'missing_aggregate' }>
  | Readonly<{
      status: 'readable'
      /** Property-wide figures: they never prove that a period has settled. */
      coverage: AiPropertyAggregateCoverage
      /** As `readFacts`: the latest contribution of the active profile, ready v3, in the period. */
      reviews: readonly GuestVoiceReview[]
      /** Dated final unavailable results of the active profile in the period. */
      unavailable: readonly GuestVoiceDatedUnavailableReview[]
      groups: readonly GuestVoiceIssueGroup[]
      /** One entry for every distinct candidate review passed in. */
      outcomes: ReadonlyMap<string, GuestVoiceCandidateOutcome>
      /**
       * `failed` when the retry read after the lock timed out: the candidates it was
       * asked about are `unknown`, and nothing else changed.
       */
      retryRead: 'not_needed' | 'checked' | 'failed'
    }>

/**
 * What the Guest voice 2.0 read needs of the AI store. Content-free: ids, days, stars
 * and the analysis's mentions, never a sentence.
 */
export type AiGuestVoiceFactsPort = Readonly<{
  /** Whether the Property has any current v3 analysis under these fences (weekly). */
  hasV3Analyses(scope: GuestVoiceFactsScope): Promise<boolean>
  /**
   * The weekly read: the reviews of the period with a current v3 analysis, as one
   * consistent read of the Property's aggregate. Null when the Property has no aggregate
   * to read yet.
   */
  readFacts(
    scope: GuestVoiceFactsScope,
    period: GuestVoiceFactsPeriod,
  ): Promise<GuestVoiceFactsRead | null>
  /**
   * The interactive read: the same facts, plus an outcome for each candidate comment of
   * the authorised population. Throws `TypeError` for more than
   * `MAX_GUEST_VOICE_FACTS_CANDIDATES` reviews, an invalid version, or one review given
   * two identities; any other throw is a failed facts read. It never starts work.
   */
  readInteractiveFacts(
    scope: GuestVoiceFactsScope,
    period: GuestVoiceFactsPeriod,
    candidates: readonly GuestVoiceFactsCandidate[],
  ): Promise<GuestVoiceInteractiveFactsRead>
}>
