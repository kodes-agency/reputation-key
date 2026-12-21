// Review context — the reply detail input metadata read.
//
// Version and eligibility metadata of a Review's current eligible source, read
// from the primary on every call. It carries no review words, rating, reviewer,
// voice or provider data, never fetches from Google and never writes, so it
// moves neither the fetch clock nor the expiry clock. Inbox reads it twice
// around the one detail snippet read to bind the displayed words to a version.

import type { ReplyDeliveryScope } from '../replies/reply-editor-inputs.contracts'
import type { OrganizationId, PropertyId, ReviewId } from '#/shared/domain/ids'

export type ReplyDetailInputsRequest = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  reviewId: ReviewId
}>

/**
 * `unavailable` covers a missing Review or source row, another tenant's or
 * Property's row, a source whose content is not active or has expired, and a
 * row whose metadata cannot be parsed. It never grants drafting authority.
 */
export type ReplyDetailInputs =
  | Readonly<{
      status: 'eligible'
      organizationId: OrganizationId
      propertyId: PropertyId
      reviewId: ReviewId
      /** Opaque: equal only while platform, location, external id and connection are. */
      sourceBinding: string
      sourceEpoch: number
      sourceRevision: number
      contentExpiresAtEpochMillis: number
      /** Null until the protected default and rotation trigger are active. */
      replyInputVersion: string | null
    }>
  | Readonly<{ status: 'unavailable' }>

export type ReadReplyDetailInputs = ((
  request: ReplyDetailInputsRequest,
) => Promise<ReplyDetailInputs>) & { readonly appliesTo?: ReplyDeliveryScope }
