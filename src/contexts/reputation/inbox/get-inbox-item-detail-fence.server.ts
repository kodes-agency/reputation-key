// Inbox context — the reply input fence around the review detail snippet read.
//
// Two primary metadata reads bracket the one snippet read. Only when both name
// the same authorised source (Organization, Property, Review, binding, epoch,
// material revision), the source is still live at the second check and both
// carry the same non-null version may the displayed words carry that version.
// A version is drafting authority, so anything less grants none:
//   - no version on either side (before the protected activation): the
//     ordinary detail, exactly as before, with no version;
//   - an expired or missing snippet: its ordinary unavailable state;
//   - otherwise, with a real version on either side: the mixed response is
//     discarded, and the caller must read the detail again.

import type {
  ReplyDetailInputs,
  ReplyDetailInputsRequest,
} from '../reviews/reply-detail-inputs.port.server'

export type ReplyInputFenceOutcome =
  | Readonly<{ kind: 'ordinary' }>
  | Readonly<{ kind: 'verified'; replyInputVersion: string }>
  | Readonly<{ kind: 'discard' }>

type Eligible = Extract<ReplyDetailInputs, { status: 'eligible' }>

const ORDINARY: ReplyInputFenceOutcome = Object.freeze({ kind: 'ordinary' })
const DISCARD: ReplyInputFenceOutcome = Object.freeze({ kind: 'discard' })

const carriesVersion = (read: ReplyDetailInputs): boolean =>
  read.status === 'eligible' && read.replyInputVersion !== null

const isForRequest = (read: Eligible, request: ReplyDetailInputsRequest): boolean =>
  read.organizationId === request.organizationId &&
  read.propertyId === request.propertyId &&
  read.reviewId === request.reviewId

const sameSource = (first: Eligible, second: Eligible): boolean =>
  first.sourceBinding === second.sourceBinding &&
  first.sourceEpoch === second.sourceEpoch &&
  first.sourceRevision === second.sourceRevision &&
  first.replyInputVersion === second.replyInputVersion

export function decideReplyInputFence(
  input: Readonly<{
    request: ReplyDetailInputsRequest
    first: ReplyDetailInputs
    second: ReplyDetailInputs
    snippetAvailable: boolean
    now: Date
  }>,
): ReplyInputFenceOutcome {
  const { request, first, second } = input
  if (!input.snippetAvailable) return ORDINARY
  if (!carriesVersion(first) && !carriesVersion(second)) return ORDINARY
  if (
    first.status !== 'eligible' ||
    second.status !== 'eligible' ||
    !isForRequest(first, request) ||
    !isForRequest(second, request) ||
    !sameSource(first, second) ||
    second.replyInputVersion === null ||
    !(second.contentExpiresAtEpochMillis > input.now.getTime())
  ) {
    return DISCARD
  }
  return Object.freeze({
    kind: 'verified',
    replyInputVersion: second.replyInputVersion,
  })
}
