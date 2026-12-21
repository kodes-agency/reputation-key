import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'
import type { StarRating } from '../domain/review-types'

/**
 * One sentence of the review as a v3 analysis reads it. `number` is its place in
 * the RAW text under `review-sentences-v1`, the numbering the live display uses
 * to underline the evidence a stored pointer names; `text` is that sentence
 * canonicalized and identity-minimized like the whole `text`, and may be empty.
 */
export type AiReviewSentence = Readonly<{ number: number; text: string }>

/**
 * Whether the guest's own words survive for this revision, decided by Review on
 * the same authorised, current read. `original_present`: a nonempty original
 * is held. `no_comment`: both the original and Google's translation are known
 * empty (a bare envelope marker counts as empty). `original_unavailable`: only
 * translated words remain, or emptiness cannot be proved. The translation
 * itself never leaves Review; this status is local routing metadata and never
 * part of a model payload.
 */
export type AiReviewOriginalStatus =
  | 'original_present'
  | 'no_comment'
  | 'original_unavailable'

export type AiReviewObservation = Readonly<{
  kind: 'review'
  reviewId: ReviewId
  organizationId: OrganizationId
  propertyId: PropertyId
  text: string | null
  /**
   * Present only when the read asked for it (`AiReviewSourceReadRequest`): the
   * same review, cut into the numbered sentences a v3 request carries. Never
   * stored by AI, logged or sent anywhere but the provider call.
   */
  sentences?: readonly AiReviewSentence[]
  /**
   * Always set by `readForAi` on an `available` read; optional only so
   * hand-built observations in older fixtures still type-check.
   */
  originalStatus?: AiReviewOriginalStatus
  rating: StarRating
  languageCode: string | null
  reviewedAtEpochMillis: number
  contentExpiresAtEpochMillis: number
  sourceEpoch: number
  sourceRevision: number
  analysisSequence: number
}>

export type AiReviewSourceDenial =
  | 'not_found'
  | 'expired'
  | 'source_epoch_changed'
  | 'source_revision_changed'
  | 'analysis_sequence_changed'
  | 'source_too_large'
  | 'policy_unavailable'

export type AiReviewSourceExpectation =
  | Readonly<{
      kind: 'analysis'
      sourceEpoch: number
      sourceRevision: number
      analysisSequence: number
    }>
  | Readonly<{
      kind: 'reply'
      sourceEpoch: number
      sourceRevision: number
    }>

export type AiReviewSourceRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
  expected: AiReviewSourceExpectation
}>

/** What `readForAi` is asked for: the request, and optionally the numbered sentences. */
export type AiReviewSourceReadRequest = AiReviewSourceRequest &
  Readonly<{
    /**
     * Also return `observation.sentences`. A review with more sentences than an
     * evidence request carries is `source_too_large`, like one with too much text.
     */
    sentences?: true
  }>

export type AiReviewSourceResult =
  | Readonly<{ status: 'available'; observation: AiReviewObservation }>
  | Readonly<{ status: AiReviewSourceDenial }>

/**
 * Content-free current Review identity used by foreign contexts before they
 * authorize or bind work to a source revision. Review remains the sole owner
 * of the repository query and deliberately omits guest-authored content.
 */
export type AiReviewCurrentSource = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
  sourceEpoch: number
  sourceRevision: number
  analysisSequence: number
}>

export type AiReviewCurrentSourceResult =
  | Readonly<{ status: 'available'; source: AiReviewCurrentSource }>
  | Readonly<{ status: 'not_found' }>

export type AiTrendPopulationReview = Readonly<{
  reviewId: ReviewId
  sourceRevision: number
  analysisSequence: number
  localDate: string
  hasText: boolean
  rating: StarRating
  /**
   * Server-only analysis size decision, never sent to a browser. `true` when the
   * stored canonical length is within `MAX_AI_REVIEW_SOURCE_CANONICAL_BYTES_V1`
   * and the summed UTF-8 bytes of text, language and reviewer name are within
   * `MAX_AI_REVIEW_SOURCE_RAW_BYTES_V1` (both inclusive, the size half of
   * `ANALYSABLE_REVIEW_SQL`); `false` when analysis refuses it as
   * `source_too_large`. Independent of `hasText`, so an oversized comment still
   * counts in the total. `null` or absent is unknown and cannot certify that a
   * period's analysis is complete.
   */
  analysisSizeEligible?: boolean | null
}>

/** Most expected sources one `readCurrentSourceMembers` call checks. */
export const MAX_CURRENT_SOURCE_MEMBER_CANDIDATES = 100

/** The version of one Review a caller expects to still be current. */
export type CurrentSourceMemberCandidate = Pick<
  AiTrendPopulationReview,
  'reviewId' | 'sourceRevision' | 'analysisSequence' | 'localDate' | 'rating'
>

/**
 * At most `MAX_CURRENT_SOURCE_MEMBER_CANDIDATES` expected sources under one
 * Property, source epoch and calendar timezone.
 */
export type CurrentSourceMembersRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  sourceEpoch: number
  timezone: string
  candidates: readonly CurrentSourceMemberCandidate[]
}>

/**
 * `checked`: the requested Reviews that are still exactly the expected source
 * at the time of the check, and nothing else. Any other status proves no member.
 */
export type CurrentSourceMembersResult =
  | Readonly<{ status: 'checked'; members: ReadonlySet<ReviewId> }>
  | Readonly<{ status: 'invalid_request' | 'read_failed' }>

export type AiTrendPopulationRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  sourceEpoch: number
  timezone: string
  calendarProfileVersion: 'property-calendar-v1'
  startLocalDate: string
  endLocalDate: string
  /** Hard query ceiling. A full result is strictly smaller than this value. */
  limit: number
  /** Ask the bounded read to report whether eligible evidence predates its start. */
  detectEvidenceBeforeStart: boolean
}>

export type AiTrendPopulationResult =
  | Readonly<{
      status: 'complete'
      reviews: readonly AiTrendPopulationReview[]
      hasEvidenceBeforeStart: boolean
    }>
  | Readonly<{ status: 'limit_exceeded' | 'policy_unavailable' }>

export type AiReviewSourcePort = Readonly<{
  hasCurrentReply(
    input: Readonly<{
      organizationId: OrganizationId
      propertyId: PropertyId
      reviewId: ReviewId
    }>,
  ): Promise<boolean>

  readCurrentSource(
    input: Readonly<{
      organizationId: OrganizationId
      reviewId: ReviewId
    }>,
  ): Promise<AiReviewCurrentSourceResult>
  readForAi(input: AiReviewSourceReadRequest): Promise<AiReviewSourceResult>
  readTrendPopulation(input: AiTrendPopulationRequest): Promise<AiTrendPopulationResult>
  readReplyStateRevision(
    input: Readonly<{
      organizationId: OrganizationId
      reviewId: ReviewId
    }>,
  ): Promise<number>
  assertCurrent(
    input: AiReviewSourceRequest,
  ): Promise<Readonly<{ status: 'current' | AiReviewSourceDenial }>>
}>
