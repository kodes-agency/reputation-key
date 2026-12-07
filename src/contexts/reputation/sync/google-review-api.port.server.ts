// Review context — bounded, provider-token-free Google Reviews facade.
// Integration owns provider pagination tokens and exposes only opaque cursor references.

import type { GoogleProviderErrorStatus } from '#/shared/domain/google-provider-failure'
import type { GoogleConnectionId, OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { GoogleProviderDispatch } from '#/shared/google-provider-control/egress-gateway'
import type { GoogleReview } from '../domain/review-types'

/**
 * A Google review as the provider adapter maps it.
 *
 * `replyUnreadable` is true when Google returned a reply comment but no
 * original text is recoverable from it (a translation-only envelope); `replyText`
 * is then null and MUST NOT be read as "Google has no reply". A targeted
 * publication read records nothing for it and reports `unreadable`.
 *
 * Optional so fakes and consumers that predate it keep today's behaviour (a
 * missing flag reads as a readable reply); the adapter always sets it.
 */
export type GoogleReviewRead = GoogleReview & Readonly<{ replyUnreadable?: boolean }>

export type GoogleReviewPage = Readonly<{
  reviews: readonly GoogleReviewRead[]
  totalReviewCount: number
  /** Provider-owned aggregate for the exact page snapshot. Null is valid only
   * when the provider reports zero reviews. */
  averageRating: number | null
  nextCursorRef: string | null
}>

declare const headContinuationBrand: unique symbol

/**
 * The way on from one head page to the next. The adapter keeps Google's page
 * token in memory against this object and nowhere else: it is not a cursor
 * reference, is never stored, logged or serialized, and means nothing to any
 * other process or after the check ends.
 */
export type GoogleReviewHeadContinuation = Readonly<{
  [headContinuationBrand]: true
}>

/**
 * Google's newest page: `reviews.list` page 1 ordered `updateTime desc`, which
 * Google documents as always accurate. It has no cursor reference; `hasMore`
 * says Google had more to give, and `continuation`, present only then, reads the
 * next page within the same check.
 */
export type GoogleReviewHeadResult =
  | Readonly<{
      status: 'ok'
      reviews: readonly GoogleReviewRead[]
      totalReviewCount: number
      /** Null only when the provider reports zero reviews. */
      averageRating: number | null
      /** Google had a further page. */
      hasMore: boolean
      /** Present exactly when `hasMore`. */
      continuation?: GoogleReviewHeadContinuation
    }>
  /**
   * Google did not honor `orderBy`: a review lacked an updateTime, or one was
   * newer than the one before it. Nothing else is returned; such a page is
   * never compared with.
   */
  | Readonly<{ status: 'order_violation' }>

/**
 * The `code` of the error a process without a Google provider (a local or e2e
 * stack, a worker with none configured) throws from every call, before any
 * request is made. Callers that must not wait on it can tell it apart from a
 * real outage and from a refusal.
 */
export const GOOGLE_REVIEW_API_NOT_CONFIGURED_CODE = 'google_review_api_not_configured'

/** The error such a process throws, carrying that code. */
export const googleReviewApiNotConfigured = (): Error =>
  Object.assign(new Error('Governed Google review API is unavailable'), {
    code: GOOGLE_REVIEW_API_NOT_CONFIGURED_CODE,
  })

/**
 * The `code` of the error a Google read throws when the Property's Google
 * connection cannot be used at all: it waits for a reconnect, was disconnected,
 * or lost the Business Profile scope. Nothing reached Google, and no retry can
 * change that until someone reconnects, so a step that meets it ends quietly
 * (the reconnect notice is already the signal) instead of failing and
 * retrying. It is the integration authorizer's `connection_unusable`; the
 * authorizer's other refusals (`authorization_denied`, `runtime_unavailable`,
 * `stale_source`) stay loud.
 */
export const GOOGLE_CONNECTION_UNUSABLE_CODE = 'connection_unusable'

/** Whether a rejected Google read was refused for an unusable connection. */
export const isGoogleConnectionUnusable = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === GOOGLE_CONNECTION_UNUSABLE_CODE

export type GoogleReviewApiErrorCode =
  | 'invalid_request'
  | 'cursor_not_found'
  | 'cursor_expired'
  | 'cursor_binding_mismatch'
  | 'cursor_exhausted'
  | 'cursor_capacity_exceeded'
  | 'authorization_changed'
  // Refused because the Google connection waits for an AccountAdmin to
  // reconnect it; nothing reached Google as a reply, and no retry can until then.
  | 'reauthorization_required'
  | 'malformed_response'
  // Google answered that the Location or the request is not valid (404, 400).
  // Every retry gets the same answer, so a run ends on it instead of waiting.
  | 'provider_rejected'
  | 'provider_rate_limited'
  | 'provider_unavailable'

/**
 * Content-free evidence about one failed provider request. The reply
 * publication classifier decides retry safety from `dispatch` (only `not_sent`
 * proves no request reached Google); codes and the status are for logs and
 * BullMQ's failedReason.
 */
export type GoogleReviewApiFailure = Readonly<{
  /** Executor/gateway code (the admission code when one was given). */
  executionCode: string | null
  dispatch: GoogleProviderDispatch
  providerStatus: number | null
  providerErrorStatus?: GoogleProviderErrorStatus | null
}>

export type GoogleReviewApiError = Error &
  Readonly<{
    _tag: 'GoogleReviewApiError'
    code: GoogleReviewApiErrorCode
    recoverable: boolean
    retryAfterMs?: number
    /** Absent when the error carries no dispatch evidence (treated as unknown). */
    failure?: GoogleReviewApiFailure
    /**
     * On `cursor_not_found` only: when the cursor store started, in epoch ms,
     * when it could tell. It keeps nothing across a restart, so a cursor of a
     * run that began before this instant was lost to the restart.
     */
    cursorStoreStartedAtMs?: number
  }>

export type GoogleReviewPageRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  connectionId: GoogleConnectionId
  sourceEpoch: number
  locationName: string
  runId: string
  phase: 'main' | 'confirmation'
  pageIndex: number
  cursorRef: string | null
}>

export type GoogleReviewHeadRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  connectionId: GoogleConnectionId
  sourceEpoch: number
  locationName: string
  /** The previous page's continuation: asks for the page after it. */
  continuation?: GoogleReviewHeadContinuation
}>

declare const priorityReviewReadBrand: unique symbol

/**
 * The one value a review read may carry as `lane`. A plain `'priority'` string,
 * a shorthand `lane` or a named constant of that string does not type-check, so
 * a caller can ask for the priority lane only by naming `PRIORITY_REVIEW_READ`,
 * and the architecture scan can list those callers exactly.
 */
export type PriorityReviewRead = 'priority' & {
  readonly [priorityReviewReadBrand]: true
}

export const PRIORITY_REVIEW_READ = 'priority' as PriorityReviewRead

export type GoogleReviewGetRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  connectionId: GoogleConnectionId
  sourceEpoch: number
  locationName: string
  reviewName: string
  /**
   * The read RepKey makes right before it publishes a reply. Its authorization
   * refusals take the write path's vocabulary (a connection that waits for a
   * reconnect is `reauthorization_required`, an outage is a retryable
   * `provider_unavailable` that sent nothing), so the publish job can tell its
   * author the same things whether the read or the write was refused. Every
   * other read keeps the authorizer's own codes.
   */
  forReplyPublication?: true
  /**
   * `PRIORITY_REVIEW_READ`: the read runs on Google's priority Reviews lane
   * (`google-reviews-priority-v1`), apart from scans, head checks and imports,
   * because a manager or Google is waiting on it. Only the callers named in
   * src/shared/architecture/review-priority-lane-callers.test.ts hold the token.
   */
  lane?: PriorityReviewRead
}>

export type GoogleReviewGetResult =
  | Readonly<{ status: 'found'; review: GoogleReviewRead }>
  | Readonly<{ status: 'not_found' }>

export type GoogleReplyPublicationResult = Readonly<{
  /** Provider-supplied request correlation when available; null is honest. */
  providerCorrelationId: string | null
}>

export type GoogleReplyPublicationRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  connectionId: GoogleConnectionId
  sourceEpoch: number
  reviewId: string
  materialReviewRevision: number
  replyId: string
  publicationCycle: number
  attemptNumber: number
  reviewName: string
  text: string
}>

export type GoogleReviewApiPort = Readonly<{
  listReviewsPage(input: GoogleReviewPageRequest): Promise<GoogleReviewPage>
  /**
   * One call for Google's newest-updated reviews, or for the page after a
   * previous one when given its continuation. No run and no stored cursor.
   * Throws a `GoogleReviewApiError` like every other read.
   */
  readReviewsHead(input: GoogleReviewHeadRequest): Promise<GoogleReviewHeadResult>
  getReview(input: GoogleReviewGetRequest): Promise<GoogleReviewGetResult>
  discardReviewCursors(
    input: Readonly<{
      organizationId: OrganizationId
      propertyId: PropertyId
      sourceEpoch: number
      runId: string
    }>,
  ): Promise<void>
  replyToReview(
    input: GoogleReplyPublicationRequest,
  ): Promise<GoogleReplyPublicationResult>
}>

/** Where a Google connection stands, as far as publishing a reply needs to know. */
export type GoogleConnectionStatusPort = Readonly<{
  /** Null when the connection does not exist. Rejects when it cannot be read. */
  findStatus(
    organizationId: OrganizationId,
    connectionId: GoogleConnectionId,
  ): Promise<string | null>
}>
