// What the reviewed published-reply editor knows, without React: the frozen
// references it opened on, the manager's words, and the one comparison the
// server returned for exactly those words (property-reply-voice design, "Edit a
// published reply with an attached detail"). The comparison is a read: it is
// dropped on typing, on a late or mismatched answer and when its dialog closes,
// and only a ready one with every group decided builds the commit.

import type {
  ReplyDetailKind,
  ReplyDetailRange,
  ReplyDetailWarningGroup,
} from '../../reply-detail.contracts'
import {
  reviewedRemovals,
  type CommitReplyEdit,
  type PublishedReplyEdit,
  type ReviewedCycle,
} from '../../reviewed-reply.contracts'
import { kindName, partReasons } from './reply-detail-repair-words'

export type PreviewReplyEdit = Extract<PublishedReplyEdit, { kind: 'preview_edit' }>

/** Why a published edit cannot be confirmed as it stands. */
export type PublishedEditBlockedReason =
  | 'cleanup_required'
  | 'empty_result'
  | 'unsendable'
  | 'surviving_part_changed'

/** The server's comparison of the published reply with the manager's edit. */
export type PublishedEditComparison =
  | Readonly<{
      status: 'ready'
      /** The edit with every affected range removed once. */
      resultText: string
      /** The result equals the published text: nothing to republish. */
      unchanged: boolean
      groups: readonly ReplyDetailWarningGroup[]
      removalBlockIds: readonly string[]
      /** Ranges of the edited text that are removed, in code points. */
      removed: readonly ReplyDetailRange[]
    }>
  | Readonly<{
      status: 'blocked'
      reason: PublishedEditBlockedReason
      groups: readonly ReplyDetailWarningGroup[]
    }>

/** The read-only answer to `preview_edit` (`inspectPublishedEdit`), browser-safe. */
export type PublishedEditPreview = ReviewedCycle &
  Readonly<{
    kind: 'edit_preview'
    removalRevision?: number
    publishedText: string
    editedText: string
    preview: PublishedEditComparison
  }>

type Ready = PublishedEditPreview & Readonly<{ preview: { status: 'ready' } }>
type Blocked = PublishedEditPreview & Readonly<{ preview: { status: 'blocked' } }>

export type EditorReview =
  | Readonly<{ status: 'none' }>
  | Readonly<{ status: 'pending'; id: number }>
  | Readonly<{ status: 'ready'; result: Ready; decided: readonly boolean[] }>
  | Readonly<{ status: 'blocked'; result: Blocked }>
  | Readonly<{ status: 'unchanged'; result: Ready }>
  | Readonly<{ status: 'failed'; error: unknown }>

export type EditorState = Readonly<{
  /** What the editor opened on. A refresh never advances it. */
  origin: Readonly<{ screen: ReviewedCycle; publishedText: string }>
  text: string
  review: EditorReview
}>

export type EditorEvent =
  | Readonly<{ type: 'typed'; text: string }>
  | Readonly<{ type: 'requested'; id: number }>
  | Readonly<{ type: 'settled'; id: number; result: PublishedEditPreview }>
  | Readonly<{ type: 'failed'; id: number; error: unknown }>
  | Readonly<{ type: 'decided'; group: number; checked: boolean }>
  | Readonly<{ type: 'dismissed' }>

const NONE: EditorReview = { status: 'none' }

/** Said when an answer is about other references or other words than the ones on screen. */
const COMPARISON_MISMATCH =
  'This reply changed while it was being reviewed. Cancel, then open the editor again.'

function frozenScreen(screen: ReviewedCycle): ReviewedCycle {
  return Object.freeze({
    reviewId: screen.reviewId,
    expectedReply: Object.freeze({
      id: screen.expectedReply.id,
      stateRevision: screen.expectedReply.stateRevision,
    }),
    expectedInputVersion: screen.expectedInputVersion,
    observedCycle: screen.observedCycle,
  })
}

export function initialEditorState(
  screen: ReviewedCycle,
  publishedText: string,
): EditorState {
  return {
    origin: Object.freeze({ screen: frozenScreen(screen), publishedText }),
    text: publishedText,
    review: NONE,
  }
}

export function previewInput(screen: ReviewedCycle, text: string): PreviewReplyEdit {
  return { kind: 'preview_edit', ...frozenScreen(screen), text }
}

function answersRequest(state: EditorState, result: PublishedEditPreview): boolean {
  const { screen, publishedText } = state.origin
  return (
    result.kind === 'edit_preview' &&
    result.reviewId === screen.reviewId &&
    result.expectedReply.id === screen.expectedReply.id &&
    result.expectedReply.stateRevision === screen.expectedReply.stateRevision &&
    result.expectedInputVersion === screen.expectedInputVersion &&
    result.observedCycle === screen.observedCycle &&
    result.publishedText === publishedText &&
    result.editedText === state.text
  )
}

function reviewOf(state: EditorState, result: PublishedEditPreview): EditorReview {
  if (!answersRequest(state, result))
    return { status: 'failed', error: COMPARISON_MISMATCH }
  const { preview } = result
  if (preview.status === 'blocked')
    return { status: 'blocked', result: { ...result, preview } }
  const ready = { ...result, preview }
  if (preview.unchanged) return { status: 'unchanged', result: ready }
  return { status: 'ready', result: ready, decided: preview.groups.map(() => false) }
}

function isAwaited(state: EditorState, id: number): boolean {
  return state.review.status === 'pending' && state.review.id === id
}

export function reduceEditor(state: EditorState, event: EditorEvent): EditorState {
  switch (event.type) {
    case 'typed':
      return { ...state, text: event.text, review: NONE }
    case 'requested':
      return { ...state, review: { status: 'pending', id: event.id } }
    case 'settled':
      return isAwaited(state, event.id)
        ? { ...state, review: reviewOf(state, event.result) }
        : state
    case 'failed':
      return isAwaited(state, event.id)
        ? { ...state, review: { status: 'failed', error: event.error } }
        : state
    case 'decided': {
      const { review } = state
      if (review.status !== 'ready' || review.decided[event.group] === undefined)
        return state
      const decided = review.decided.map((value, index) =>
        index === event.group ? event.checked : value,
      )
      return { ...state, review: { ...review, decided } }
    }
    case 'dismissed':
      return { ...state, review: NONE }
  }
}

/** The one mutation a ready, fully decided comparison authorises; otherwise none. */
export function commitInput(state: EditorState): CommitReplyEdit | null {
  const { review } = state
  if (review.status !== 'ready' || !review.decided.every(Boolean)) return null
  const { preview, editedText, removalRevision } = review.result
  return {
    kind: 'edit_text',
    ...state.origin.screen,
    ...(removalRevision === undefined
      ? {}
      : { expectedRemovalRevision: removalRevision }),
    text: editedText,
    removals: reviewedRemovals(preview.groups),
    reviewedResult: preview.resultText,
  }
}

/** Every suspect range of every group, sorted, with overlaps and duplicates united. */
export function mergedHighlights(
  groups: readonly ReplyDetailWarningGroup[],
): ReplyDetailRange[] {
  const sorted = groups
    .flatMap((group) => group.highlights)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  return sorted.reduce<ReplyDetailRange[]>((merged, range) => {
    const last = merged.at(-1)
    if (last === undefined || range.start > last.end) return [...merged, range]
    return [
      ...merged.slice(0, -1),
      { start: last.start, end: Math.max(last.end, range.end) },
    ]
  }, [])
}

// --- Words -------------------------------------------------------------------

type Noun = Readonly<{ name: string; plural: boolean }>

const NOUN: Readonly<Record<ReplyDetailKind, Noun>> = {
  signer: { name: 'signature', plural: false },
  contact: { name: 'contact details', plural: true },
}

function listed(words: readonly string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

function kindsOf(group: ReplyDetailWarningGroup): Noun {
  // Signature first, the order a reply ends in.
  const kinds = [...new Set(group.parts.map((part) => part.kind))].sort((a, b) =>
    b.localeCompare(a),
  )
  const nouns = kinds.map((kind) => NOUN[kind])
  return {
    name: listed(nouns.map((noun) => noun.name)),
    plural: nouns.length > 1 || nouns.some((noun) => noun.plural),
  }
}

export type GroupDecision = Readonly<{
  action: 'remove' | 'confirm_absent'
  label: string
  explanation: string
}>

/** The one decision a group asks for: remove what remains, or confirm it is gone. */
export function groupDecision(group: ReplyDetailWarningGroup): GroupDecision {
  const [removal] = reviewedRemovals([group])
  const noun = kindsOf(group)
  const action = removal?.action ?? 'remove'
  return {
    action,
    label:
      action === 'remove'
        ? `Remove remaining ${noun.name}`
        : `Confirm the ${noun.name} ${noun.plural ? 'are' : 'is'} gone`,
    // The draft repair's own words, so a detail is explained the same way on both screens.
    explanation: group.parts
      .map((part) => `${kindName(part.kind)}: ${partReasons(part).join(' ')}`)
      .join(' '),
  }
}

export type BlockedMessage = Readonly<{ title: string; description: string }>

const BLOCKED: Readonly<Record<PublishedEditBlockedReason, BlockedMessage>> = {
  cleanup_required: {
    title: 'Clean up the highlighted text',
    description:
      'Some highlighted text may hold your own words as well as an old detail. Edit it so only your reply remains, then review changes again.',
  },
  empty_result: {
    title: 'Nothing would be left to publish',
    description:
      'Removing the highlighted details leaves an empty reply. Write the reply you want on Google, then review changes again.',
  },
  unsendable: {
    title: 'This reply cannot go to Google',
    description:
      'The result is too long or holds text Google does not accept. Change it, then review changes again.',
  },
  surviving_part_changed: {
    title: 'A detail you kept would change',
    description:
      'Removing the highlighted text would alter a detail that stays attached. Edit the text around it, then review changes again.',
  },
}

export function blockedMessage(reason: PublishedEditBlockedReason): BlockedMessage {
  return BLOCKED[reason]
}
