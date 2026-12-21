// Review context — what a confirmed detail change does to a saved draft.
//
// A reviewed removal that leaves words keeps the draft. One that leaves nothing
// disposes of it, and how depends on the record the row carries. A draft that
// was never authorised is removed, as Delete would remove it. A draft retained
// after a cancelled cycle keeps its row, its cycle and its attempts: it is
// cleared in place. Every other state, open or uncertain publication included,
// has no disposal. The caller refreshes and asks again.

import {
  replyCommandMayStart,
  type ReplyCommandSubject,
} from './reply-command-preconditions'

/** The reviewed result of a detail change: words remain, or nothing does. */
export type DetailChangeResult = 'text' | 'empty'

export type DraftDisposal =
  /** Words remain: the draft is saved with them. */
  | 'text'
  /** Nothing remains of a draft never authorised: its exact row is deleted. */
  | 'removed'
  /** Nothing remains of a draft kept after a cancelled cycle: its row is
   * emptied in place and keeps its publication record. */
  | 'cleared'

/** What a confirmed detail change may do to `reply`, or null when it may do
 * nothing to it. */
export function draftDisposal(
  result: DetailChangeResult,
  reply: ReplyCommandSubject,
): DraftDisposal | null {
  // Only a draft outside publication is worked on.
  if (reply.status !== 'draft' || !replyCommandMayStart('save_draft', reply)) return null
  if (result === 'text') return 'text'
  // Delete's own rule: a draft with no publication record behind it.
  if (replyCommandMayStart('delete', reply)) return 'removed'
  return reply.publicationCycle > 0 && reply.publicationState === 'cancelled'
    ? 'cleared'
    : null
}
