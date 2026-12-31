/**
 * Public Review authority for an identifier-only Google-reply observation.
 *
 * Implementations retain the Review observation fence until `apply` resolves.
 * A consumer can therefore commit its own transaction while the exact Review
 * head is stable, without receiving Review's transaction or table contracts.
 */
import type { ReviewOpenTransaction } from './open-transaction.port.server'

export type ReviewReplyObservationExpectation = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  observationRevision: number
  sourceEpoch: number
  materialReviewRevision: number
  change: 'added' | 'edited' | 'deleted' | 'unchanged'
  resolution: 'confirmed_on_google' | 'external_current_live' | 'diverged' | 'absent'
  provenance: 'repkey_confirmed' | 'external_or_unknown' | 'none'
  matchedReplyId: string | null
  matchedPublicationCycle: number | null
  occurredAt: Date
}>

export type ReviewCurrentReplyObservationPermit = Readonly<{
  authority: 'review.current-google-reply-observation.v1'
  organizationId: string
  propertyId: string
  reviewId: string
  observationRevision: number
  sourceEpoch: number
  materialReviewRevision: number
  /** Immediate prior revision when Review proves this revision is only the
   * same normalized material rebound to a newer source epoch. */
  sourceEpochCarryFromMaterialReviewRevision: number | null
  state: 'live' | 'absent'
  /** Another absence replaced the erased observation of this same deletion. */
  restoredDeletion?: true
  change: 'added' | 'edited' | 'deleted' | 'unchanged'
  resolution: 'confirmed_on_google' | 'external_current_live' | 'diverged' | 'absent'
  provenance: 'repkey_confirmed' | 'external_or_unknown' | 'none'
  matchedReplyId: string | null
  matchedPublicationCycle: number | null
  observedAt: Date
  /**
   * Google's own time for the reply this observation recorded (its last edit,
   * as Google reports it); null when Google gave none. Inbox stops a Response
   * Target at this time, never later than `observedAt`.
   */
  providerReplyUpdatedAt: Date | null
  reviewSourceContentState: 'active' | 'source_expired' | 'provider_deleted'
  responseTargetEligibility: 'measured' | 'historical_onboarding' | 'legacy_unknown'
  responseTargetStartAt: Date | null
  /** The guest's star rating on this revision; null when it carries none. */
  rating: number | null
}>

export type ReviewReplyObservationAuthorityResult<T> =
  | Readonly<{ status: 'current'; value: T }>
  | Readonly<{ status: 'obsolete' }>

export type ReviewReplyObservationAuthority = Readonly<{
  withExactCurrent<T>(
    expectation: ReviewReplyObservationExpectation,
    apply: (
      permit: ReviewCurrentReplyObservationPermit,
      tx: ReviewOpenTransaction,
    ) => Promise<T>,
  ): Promise<ReviewReplyObservationAuthorityResult<T>>
}>
