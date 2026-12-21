// Review context — the reply detail input metadata read (see the port).
//
// One SELECT against the primary: the Review row and its source content row,
// scoped by Organization, Property and Review. No words, rating, reviewer name
// or provider data are selected, and nothing is written, so neither the fetch
// clock nor the expiry clock moves. Anything it cannot prove eligible answers
// `unavailable`; a database failure propagates to the caller.

import { createHash } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { reviews } from '#/shared/db/schema/review.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { isContentEligibleForRead } from '#/shared/domain/source-content-policy'
import { parseSafeNonnegativeInteger } from './ai-source-lookup.server'
import type {
  ReadReplyDetailInputs,
  ReplyDetailInputs,
  ReplyDetailInputsRequest,
} from './reply-detail-inputs.port.server'

/** Column ids are uuids; anything else cannot name a source row. */
const UUID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The shape every drafting check downstream accepts (`reply-drafting-v3`). */
const VERSION =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const UNAVAILABLE: ReplyDetailInputs = Object.freeze({ status: 'unavailable' })

export type ReplyDetailInputsRow = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  sourceContentState: string | null
  reviewSourceEpoch: unknown
  reviewSourceRevision: unknown
  contentSourceEpoch: unknown
  contentSourceRevision: unknown
  platform: string
  externalLocationId: string
  externalId: string
  googleConnectionId: string | null
  contentExpiresAt: Date | null
  replyInputVersion: string | null
}>

function parseVersion(value: string | null): string | null | undefined {
  if (value === null) return null
  const normalised = value.toLowerCase()
  return VERSION.test(normalised) ? normalised : undefined
}

/** Pure decision over the selected row; exported for its unit test. */
export function toReplyDetailInputs(
  request: ReplyDetailInputsRequest,
  row: ReplyDetailInputsRow | undefined,
  now: Date,
): ReplyDetailInputs {
  if (
    !row ||
    row.organizationId !== request.organizationId ||
    row.propertyId.toLowerCase() !== request.propertyId.toLowerCase() ||
    row.reviewId.toLowerCase() !== request.reviewId.toLowerCase() ||
    row.sourceContentState !== 'active' ||
    !isContentEligibleForRead(row.contentExpiresAt, now)
  ) {
    return UNAVAILABLE
  }
  const sourceEpoch = parseSafeNonnegativeInteger(row.reviewSourceEpoch)
  const sourceRevision = parseSafeNonnegativeInteger(row.reviewSourceRevision)
  const replyInputVersion = parseVersion(row.replyInputVersion)
  if (
    sourceEpoch === null ||
    sourceRevision === null ||
    replyInputVersion === undefined ||
    parseSafeNonnegativeInteger(row.contentSourceEpoch) !== sourceEpoch ||
    parseSafeNonnegativeInteger(row.contentSourceRevision) !== sourceRevision
  ) {
    return UNAVAILABLE
  }
  return Object.freeze({
    status: 'eligible',
    organizationId: request.organizationId,
    propertyId: request.propertyId,
    reviewId: request.reviewId,
    sourceBinding: createHash('sha256')
      .update(
        JSON.stringify([
          row.platform,
          row.externalLocationId,
          row.externalId,
          row.googleConnectionId,
        ]),
      )
      .digest('hex'),
    sourceEpoch,
    sourceRevision,
    contentExpiresAtEpochMillis: row.contentExpiresAt!.getTime(),
    replyInputVersion,
  })
}

export function createReplyDetailInputsRead(deps: {
  db: Database
  clock: () => Date
}): ReadReplyDetailInputs {
  return async (request) => {
    if (!UUID_ID.test(request.propertyId) || !UUID_ID.test(request.reviewId)) {
      return UNAVAILABLE
    }
    const [row] = await deps.db
      .select({
        organizationId: reviews.organizationId,
        propertyId: reviews.propertyId,
        reviewId: reviews.id,
        sourceContentState: reviews.sourceContentState,
        reviewSourceEpoch: reviews.sourceEpoch,
        reviewSourceRevision: reviews.sourceRevision,
        contentSourceEpoch: contents.sourceEpoch,
        contentSourceRevision: contents.sourceRevision,
        platform: contents.platform,
        externalLocationId: contents.externalLocationId,
        externalId: contents.externalId,
        googleConnectionId: contents.googleConnectionId,
        contentExpiresAt: contents.contentExpiresAt,
        replyInputVersion: contents.replyInputVersion,
      })
      .from(reviews)
      .innerJoin(
        contents,
        and(
          eq(contents.reviewId, reviews.id),
          eq(contents.organizationId, reviews.organizationId),
          eq(contents.propertyId, reviews.propertyId),
        ),
      )
      .where(
        and(
          eq(reviews.organizationId, request.organizationId),
          eq(reviews.propertyId, request.propertyId),
          eq(reviews.id, request.reviewId),
        ),
      )
      .limit(1)
    return toReplyDetailInputs(request, row, deps.clock())
  }
}
