// Review context — the content clock of the Google reply a read restates.
//
// A read that finds the reply the head already holds records no row (see
// `restatesCurrentHead` in the store), but it is a successful Google fetch of
// that reply, and a reply's 30-day content clock counts from the last such
// fetch (ADR 0031), as a Review's does. The Inbox refuses a reply whose clock
// has passed (`isContentEligibleForRead`), so the clock has to follow the
// reads: a reply Google still shows would otherwise stop being served 30 days
// after it was first stored.

import { and, eq, lt } from 'drizzle-orm'
import {
  googleReplyObservationHeads,
  googleReplyObservations,
} from '#/shared/db/schema/review.schema'
import type { Tx } from '#/shared/outbox/commit'
import type { RecordGoogleReplyObservation } from './google-reply-observation-store.port.server'

type ObservationRow = typeof googleReplyObservations.$inferSelect

type RestatingRead = Pick<
  RecordGoogleReplyObservation,
  'organizationId' | 'reviewId' | 'observedAt' | 'contentExpiresAt' | 'readGeneration'
>

/** The observation the current head points at, in full. */
async function selectHeadObservation(
  tx: Tx,
  read: RestatingRead,
): Promise<ObservationRow | undefined> {
  const rows = await tx
    .select({ observation: googleReplyObservations })
    .from(googleReplyObservationHeads)
    .innerJoin(
      googleReplyObservations,
      eq(googleReplyObservations.id, googleReplyObservationHeads.observationId),
    )
    .where(
      and(
        eq(googleReplyObservationHeads.organizationId, read.organizationId),
        eq(googleReplyObservationHeads.reviewId, read.reviewId),
      ),
    )
    .limit(1)
  return rows[0]?.observation
}

/**
 * The caller holds the Review lock. Record the newest read even if the answer
 * and its expiry are unchanged. Otherwise an older read arriving late can
 * replace an answer Google just confirmed. Only live content gets a later
 * expiry. Keep the original observation, revision and publication match.
 */
export async function renewHeadContentClock(
  tx: Tx,
  read: RestatingRead,
): Promise<ObservationRow | undefined> {
  const current = await selectHeadObservation(tx, read)
  if (!current) return undefined
  const extend =
    current.state === 'live' && current.contentExpiresAt < read.contentExpiresAt
  const renewed = await tx
    .update(googleReplyObservations)
    .set({
      readGeneration: read.readGeneration,
      ...(extend
        ? { contentExpiresAt: read.contentExpiresAt, updatedAt: read.observedAt }
        : {}),
    })
    .where(
      and(
        eq(googleReplyObservations.id, current.id),
        eq(googleReplyObservations.organizationId, read.organizationId),
        eq(googleReplyObservations.contentState, 'active'),
        lt(googleReplyObservations.readGeneration, read.readGeneration),
      ),
    )
    .returning()
  return renewed[0] ?? current
}
