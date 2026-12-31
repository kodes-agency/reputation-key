// Review context — what a reply observation does when a newer provider read has
// already moved the Review's reply head.
//
// Reads are ordered by a generation allocated after the provider response. A
// read whose generation is not above the head's was overtaken by a newer one.
//
// Overlapping sync reads are routine. A snapshot page, a push fetch or a
// head check can carry on silently when a newer answer is already stored.
// For a pre-publish read, a contradiction must also stop the pending write:
// the newer read may have restated the authorized head at the same revision.
//
// A TARGETED read (`targeted_reconciliation`: the publication reconciler and the
// publish read-back) decides what became of a reply attempt. Its outcome mapping
// depends on being told the read was superseded, so it still throws.

import type {
  GoogleReplyObservationResult,
  RecordGoogleReplyObservation,
} from './google-reply-observation-store.port.server'
import { reviewError } from '../domain/review-errors'
import { googleReplyTextDigest } from '../domain/google-reply-observation'

/** The result of an overtaken sync read: the head as it stands, unchanged. */
export function resolveSupersededReplyRead(
  input: RecordGoogleReplyObservation,
  head: Readonly<{
    observationRevision: number
    state: string
    normalizedDigest: string | null
  }>,
): GoogleReplyObservationResult {
  if (input.source !== 'provider_snapshot') {
    throw reviewError(
      'invalid_transition',
      'Google reply observation was superseded by a newer provider read',
    )
  }
  const conflict =
    input.forReplyPublication &&
    (input.observedText === null
      ? head.state !== 'absent'
      : head.state !== 'live' ||
        head.normalizedDigest !== googleReplyTextDigest(input.observedText))
  return {
    ...(conflict ? { replyConflict: true } : {}),
    observationRevision: head.observationRevision,
    change: 'unchanged',
    resolution: 'unchanged',
    matchedReplyId: null,
    matchedPublicationCycle: null,
    duplicate: true,
  }
}
