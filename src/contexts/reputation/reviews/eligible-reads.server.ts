// Review context — eligible reads.
//
// The governed query interface for review content: every cross-context
// serving read crosses this module. Eligibility rule is
// isContentEligibleForRead (ADR 0031): a successful-fetch clock exists and
// has not passed; clock-less rows fail closed. Expired/unresolved reads
// return a typed unavailable outcome — never stale fields.
//
// Operations paths (sync, refresh, purge, reply publish) read rows directly
// through the repository by design — they perform authorized source
// operations, not content serving.

import type { ReviewRepository } from './review-repository.port.server'
import type { GoogleReplyObservationLookup } from '../publication/google-reply-observation-store.port.server'
import type { OrganizationId, ReplyId, ReviewId } from '#/shared/domain/ids'
import { isContentEligibleForRead } from '#/shared/domain/source-content-policy'
import {
  MAX_CURRENT_SOURCE_MEMBER_CANDIDATES,
  type CurrentSourceMembersRequest,
  type CurrentSourceMembersResult,
} from './ai-review-source.port.server'

/** Content DTO for serving reads — no review-context internals. */
export type EligibleReviewSnippet = Readonly<{
  reviewerName: string | null
  text: string | null
  /** Provider machine translation; `text` holds the guest's original words. */
  translatedText: string | null
  reviewerProfilePhotoUrl: string | null
  /**
   * The review's own Business Profile page, served under the same eligibility
   * as the words: a Google identifier is provider content (ADR 0031), so an
   * expired or erased Review offers no link.
   */
  googleReviewUrl: string | null
  rating: number | null
  languageCode: string | null
  /**
   * The Review revision these words are: a reader that pairs them with something
   * stored against a revision (the sentences an analysis cites) uses them only when
   * the two are the same revision.
   */
  sourceRevision: number
}>

/** Typed eligibility outcome — UI distinguishes without stale content. */
export type EligibleReviewSnippetResult =
  | Readonly<{ status: 'available'; snippet: EligibleReviewSnippet }>
  | Readonly<{ status: 'expired' }>
  | Readonly<{ status: 'not_found' }>

/** Why a list row has no content to show. */
type UnavailableReason = 'gone_from_google' | 'copy_expired'

/** Review-owned content filters for list surfaces (rating range, text search). */
export type EligibleReviewContentFilter = Readonly<{
  ratingMin?: number
  ratingMax?: number
  textQuery?: string
}>

/** Current Google reply content that remains eligible to serve. */
export type EligibleGoogleReply = Readonly<{
  state: 'live'
  id: string
  reviewId: ReviewId
  organizationId: OrganizationId
  text: string
  observationRevision: number
  provenance: 'repkey_confirmed' | 'external_or_unknown'
  matchedReplyId: ReplyId | null
  carriedReplyId: ReplyId | null
  providerUpdatedAt: Date | null
  observedAt: Date
}>

export type EligibleReviewReads = Readonly<{
  /** Single eligible read — typed unavailable outcome. */
  getReviewSnippetById(
    id: ReviewId,
    orgId: OrganizationId,
  ): Promise<EligibleReviewSnippetResult>
  /** Batch read — only eligible snippets are returned (absence = unavailable). */
  getReviewSnippetsByIds(
    ids: ReadonlyArray<ReviewId>,
    orgId: OrganizationId,
  ): Promise<ReadonlyMap<string, EligibleReviewSnippet>>
  /**
   * Why these Reviews have no content to serve, from the stored state and the
   * expiry alone. No entry for a Review whose content is still served, or that
   * neither explains.
   */
  findUnavailableReasons(
    ids: ReadonlyArray<ReviewId>,
    orgId: OrganizationId,
  ): Promise<ReadonlyMap<string, UnavailableReason>>
  /** Eligible id query for list filters (eligibility predicate in SQL). */
  findEligibleReviewIds(
    orgId: OrganizationId,
    filter: EligibleReviewContentFilter,
  ): Promise<ReadonlyArray<string>>
  /** Rating for aggregates at consume time — null when expired/missing. */
  getEligibleRatingById(id: ReviewId, orgId: OrganizationId): Promise<number | null>
  /**
   * Which of at most `MAX_CURRENT_SOURCE_MEMBER_CANDIDATES` expected sources of
   * one Property are still active, unexpired and exactly the expected source
   * epoch, revision, analysis sequence, rating and Property-local day at the
   * time of the check. Ids only: no words, names or lengths. A larger batch is
   * `invalid_request`; an empty one is answered without a read. Only `checked`
   * proves a member.
   */
  readCurrentSourceMembers(
    input: CurrentSourceMembersRequest,
  ): Promise<CurrentSourceMembersResult>
}>

export type EligibleGoogleReplyReads = Readonly<{
  /** A recorded absence is distinct from an unknown or ineligible reply. */
  getCurrentGoogleReplyByReviewId(
    id: ReviewId,
    orgId: OrganizationId,
  ): Promise<
    | EligibleGoogleReply
    | Readonly<{ state: 'absent'; observationRevision: number }>
    | null
  >
}>

export type EligibleReads = EligibleReviewReads & EligibleGoogleReplyReads

type ReviewContentState = Awaited<
  ReturnType<ReviewRepository['findContentStatesByIds']>
>[number]

function unavailableReasonOf(
  state: ReviewContentState,
  now: Date,
): UnavailableReason | null {
  if (state.sourceContentState === 'provider_deleted') return 'gone_from_google'
  if (state.sourceContentState === 'source_expired') return 'copy_expired'
  // The sweep has not erased it yet, but its content is already withheld. A
  // Review that was never fetched has no expiry, so nothing of it expired.
  const { contentExpiresAt } = state
  const hasExpired =
    contentExpiresAt !== null && !isContentEligibleForRead(contentExpiresAt, now)
  return hasExpired ? 'copy_expired' : null
}

export const createEligibleReads = (deps: {
  reviewRepo: ReviewRepository
  clock: () => Date
}): EligibleReviewReads => ({
  getReviewSnippetById: async (id, orgId) => {
    const r = await deps.reviewRepo.findById(id, orgId)
    if (!r) return { status: 'not_found' } satisfies EligibleReviewSnippetResult
    if (!isContentEligibleForRead(r.contentExpiresAt, deps.clock())) {
      return { status: 'expired' } satisfies EligibleReviewSnippetResult
    }
    return {
      status: 'available',
      snippet: {
        reviewerName: r.reviewerName,
        text: r.text,
        translatedText: r.translatedText,
        reviewerProfilePhotoUrl: r.reviewerProfilePhotoUrl,
        googleReviewUrl: r.googleReviewUrl,
        rating: r.rating,
        languageCode: r.languageCode,
        sourceRevision: r.sourceRevision,
      },
    } satisfies EligibleReviewSnippetResult
  },

  getReviewSnippetsByIds: async (ids, orgId) => {
    const map = new Map<string, EligibleReviewSnippet>()
    if (ids.length === 0) return map
    const now = deps.clock()
    const rows = await deps.reviewRepo.findByIds(ids, orgId)
    for (const r of rows) {
      if (!isContentEligibleForRead(r.contentExpiresAt, now)) continue
      map.set(r.id as string, {
        reviewerName: r.reviewerName,
        text: r.text,
        translatedText: r.translatedText,
        reviewerProfilePhotoUrl: r.reviewerProfilePhotoUrl,
        googleReviewUrl: r.googleReviewUrl,
        rating: r.rating,
        languageCode: r.languageCode,
        sourceRevision: r.sourceRevision,
      })
    }
    return map
  },

  findUnavailableReasons: async (ids, orgId) => {
    const now = deps.clock()
    const states = await deps.reviewRepo.findContentStatesByIds(ids, orgId)
    return new Map(
      states.flatMap((state) => {
        const reason = unavailableReasonOf(state, now)
        return reason ? [[state.id as string, reason] as const] : []
      }),
    )
  },

  findEligibleReviewIds: async (orgId, filter) => {
    return deps.reviewRepo.findIdsByContentFilter(orgId, filter, deps.clock())
  },

  getEligibleRatingById: async (id, orgId) => {
    const r = await deps.reviewRepo.findById(id, orgId)
    if (!r || !isContentEligibleForRead(r.contentExpiresAt, deps.clock())) return null
    return r.rating
  },

  readCurrentSourceMembers: async (input) => {
    if (
      !Array.isArray(input.candidates) ||
      input.candidates.length > MAX_CURRENT_SOURCE_MEMBER_CANDIDATES
    ) {
      return { status: 'invalid_request' } satisfies CurrentSourceMembersResult
    }
    if (input.candidates.length === 0) {
      return {
        status: 'checked',
        members: new Set<ReviewId>(),
      } satisfies CurrentSourceMembersResult
    }
    return deps.reviewRepo.readCurrentSourceMembers(input)
  },
})

export const createEligibleGoogleReplyReads = (deps: {
  googleReplyObservations: GoogleReplyObservationLookup
  clock: () => Date
}): EligibleGoogleReplyReads => ({
  getCurrentGoogleReplyByReviewId: async (id, orgId) => {
    const current = await deps.googleReplyObservations.findCurrentByReviewId(id, orgId)
    if (current?.state === 'absent')
      return { state: 'absent', observationRevision: current.observationRevision }
    if (
      !current ||
      current.state !== 'live' ||
      current.provenance === 'none' ||
      current.normalizedText === null ||
      current.contentState !== 'active' ||
      !isContentEligibleForRead(current.contentExpiresAt, deps.clock())
    ) {
      return null
    }
    return {
      state: current.state,
      id: current.id,
      reviewId: current.reviewId,
      organizationId: current.organizationId,
      text: current.normalizedText,
      observationRevision: current.observationRevision,
      provenance: current.provenance,
      matchedReplyId: current.matchedReplyId,
      carriedReplyId: current.carriedReplyId ?? null,
      providerUpdatedAt: current.providerUpdatedAt,
      observedAt: current.observedAt,
    }
  },
})
