// Pure checks on the observation a publication would replace and on the
// incoming observation payload before the store takes a lock.

import type {
  GoogleReplyObservationHeadFence,
  RecordGoogleReplyObservation,
} from './google-reply-observation-store.port.server'
import { reviewError } from '../domain/review-errors'

/** An edit may restore a removed reply only for the removal the manager saw. */
export function removalRevisionOf(head: GoogleReplyObservationHeadFence | null) {
  return head?.state === 'absent' ? head.observationRevision : undefined
}

/** The live answer must be this exact Reply, directly confirmed or carried
 * unchanged from its confirmed publication on an earlier Review revision. */
export function permitsReplyPublication(
  head: GoogleReplyObservationHeadFence | null,
  replyId: string,
): boolean {
  return (
    head === null ||
    head.state === 'absent' ||
    (head.state === 'live' && (head.matchedReplyId ?? head.carriedReplyId) === replyId)
  )
}

/** Payload fence for one observation command: a well-formed idempotency key,
 * usable clocks, an expiry after the observation, in-range source counters, and
 * — for a targeted read — a complete publication target. */
export function assertObservationFence(input: RecordGoogleReplyObservation): void {
  if (
    !/^[0-9a-f]{64}$/u.test(input.observationKey) ||
    Number.isNaN(input.observedAt.getTime()) ||
    Number.isNaN(input.contentExpiresAt.getTime()) ||
    (input.providerUpdatedAt !== null &&
      Number.isNaN(input.providerUpdatedAt.getTime())) ||
    input.contentExpiresAt.getTime() <= input.observedAt.getTime() ||
    input.materialReviewRevision < 1 ||
    !Number.isSafeInteger(input.materialReviewRevision) ||
    input.readGeneration < 1 ||
    !Number.isSafeInteger(input.readGeneration) ||
    input.sourceEpoch < 0 ||
    !Number.isSafeInteger(input.sourceEpoch) ||
    (input.source === 'targeted_reconciliation' &&
      (String(input.publicationTarget.replyId).length === 0 ||
        input.publicationTarget.publicationCycle < 1 ||
        !Number.isSafeInteger(input.publicationTarget.publicationCycle) ||
        input.publicationTarget.attemptNumber < 1 ||
        !Number.isSafeInteger(input.publicationTarget.attemptNumber)))
  ) {
    throw reviewError('invalid_input', 'Invalid Google reply observation fence')
  }
}
