// Publication evidence for both directions of the Google reply check.
// Authorization identifies the existing live answer. Recording an observation
// identifies the attempt it can confirm under the Review lock.

import { and, desc, eq, gte, lt, ne, notExists, or, sql } from 'drizzle-orm'
import {
  googleReplyObservations,
  replyPublicationAttempts,
  type replies,
} from '#/shared/db/schema/review.schema'
import type { Database } from '#/shared/db'
import type { GoogleReplyObservationHeadFence } from './google-reply-observation-store.port.server'
import { replyId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import {
  isOpenAttemptOutcome,
  type GoogleReplyPublicationCandidate,
} from '../domain/google-reply-observation'

type InternalReplyRow = typeof replies.$inferSelect
type PublicationAttemptRow = typeof replyPublicationAttempts.$inferSelect

/** A guest edit or a source-epoch change records the existing answer again
 * without attributing it to the old attempt. Follow only an unbroken run of
 * that confirmed reply. If it disappeared, changed or was erased in between,
 * identical words today cannot restore ownership. */
export async function publicationHead<
  T extends GoogleReplyObservationHeadFence & { normalizedDigest: string | null },
>(
  db: Pick<Database, 'select'>,
  scope: Readonly<{ organizationId: string; propertyId: string; reviewId: string }>,
  current: T | undefined,
) {
  if (!current) return null
  const { normalizedDigest, ...head } = current
  if (head.state !== 'live' || head.matchedReplyId !== null || !normalizedDigest)
    return head
  const attempts = replyPublicationAttempts
  const observations = googleReplyObservations
  const interrupted = db
    .select({ id: observations.id })
    .from(observations)
    .where(
      and(
        eq(observations.organizationId, scope.organizationId),
        eq(observations.reviewId, scope.reviewId),
        // Expiry can erase the confirming observation's digest while the
        // attempt keeps its expected digest.
        gte(observations.observationRevision, attempts.confirmedObservationRevision),
        lt(observations.observationRevision, head.observationRevision),
        sql`${observations.normalizedDigest} IS DISTINCT FROM ${normalizedDigest}`,
      ),
    )
  const [confirmed] = await db
    .select({ id: attempts.replyId })
    .from(attempts)
    .where(
      and(
        eq(attempts.organizationId, scope.organizationId),
        eq(attempts.propertyId, scope.propertyId),
        eq(attempts.reviewId, scope.reviewId),
        eq(attempts.outcome, 'confirmed'),
        eq(attempts.expectedReplyDigest, normalizedDigest),
        lt(attempts.confirmedObservationRevision, head.observationRevision),
        or(
          ne(attempts.sourceEpoch, head.sourceEpoch),
          ne(attempts.materialReviewRevision, head.materialReviewRevision),
        ),
        notExists(interrupted),
      ),
    )
    .orderBy(desc(attempts.confirmedObservationRevision))
    .limit(1)
  return { ...head, carriedReplyId: confirmed?.id ?? null }
}

/**
 * The digest of the text RepKey last confirmed on Google for the Reply, in a
 * cycle before this attempt's: what an edit-and-republish is written over.
 * Attempts are append-only evidence, so this holds whatever has become of the
 * observation head since (a guest edit and a source-epoch carry both record
 * the same reply again without naming the Reply it was confirmed for). Read
 * only for an attempt still in flight; the decision asks nothing of it
 * otherwise.
 */
async function readEarlierConfirmedDigest(
  tx: Tx,
  attempt: PublicationAttemptRow,
): Promise<string | null> {
  if (!isOpenAttemptOutcome(attempt.outcome)) return null
  const rows = await tx
    .select({ digest: replyPublicationAttempts.expectedReplyDigest })
    .from(replyPublicationAttempts)
    .where(
      and(
        eq(replyPublicationAttempts.organizationId, attempt.organizationId),
        eq(replyPublicationAttempts.replyId, attempt.replyId),
        lt(replyPublicationAttempts.publicationCycle, attempt.publicationCycle),
        eq(replyPublicationAttempts.outcome, 'confirmed'),
      ),
    )
    .orderBy(
      desc(replyPublicationAttempts.publicationCycle),
      desc(replyPublicationAttempts.attemptNumber),
    )
    .limit(1)
  return rows[0]?.digest ?? null
}

/** Null when the Review has no internal Reply, or the Reply no attempt. */
export async function readPublicationCandidate(
  tx: Tx,
  internal: InternalReplyRow | undefined,
  attempt: PublicationAttemptRow | undefined,
): Promise<GoogleReplyPublicationCandidate | null> {
  if (!internal || !attempt) return null
  return {
    replyId: replyId(internal.id),
    publicationCycle: attempt.publicationCycle,
    attemptNumber: attempt.attemptNumber,
    sourceEpoch: attempt.sourceEpoch,
    materialReviewRevision: attempt.materialReviewRevision,
    expectedReplyDigest: attempt.expectedReplyDigest,
    // Lets the decision recognise a whitespace-reformatted echo; it is ignored
    // unless it digests to the attempt's digest.
    expectedReplyText: internal.text,
    earlierConfirmedDigest: await readEarlierConfirmedDigest(tx, attempt),
    outcome: attempt.outcome as GoogleReplyPublicationCandidate['outcome'],
  }
}
