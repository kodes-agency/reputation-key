import type {
  ReplyEditorDetails,
  ReplyEditorState,
} from '../../reply-editor-inputs.contracts'
import type {
  ReviewedAction,
  ReviewedCycle,
  ReviewedReply,
} from '../../reviewed-reply.contracts'
import type { DisplayedReply } from '../../reply-delivery.contracts'
import type { SavedReply } from '../../saved-reply.contracts'
import { matchesExpectedReply, type ReplyRevision } from '#/shared/reply/reply-revision'

export type PresentedDetail = Readonly<{
  item: Readonly<{ sourceId: string; propertyId: string; sourceType: string }>
  reply: Readonly<{
    id: string
    reviewId: string
    stateRevision?: number
    publicationCycle?: number
    source: string
  }> | null
  replyInputVersion?: string
  replyEditor?: ReplyEditorState
  replyDraftingAvailable?: boolean
}>

export function pairFor(row: ReplyRevision): ReplyRevision {
  return { id: row.id, stateRevision: row.stateRevision }
}
export function deliveryBase(editor: ReplyEditorDetails): DisplayedReply {
  const { reviewId, propertyId, replyInputVersion, expectedReply } = editor
  return {
    reviewId,
    propertyId,
    replyInputVersion,
    expectedReply: expectedReply && pairFor(expectedReply),
  }
}
export function screenCommand(screen: ReviewedCycle): ReviewedReply {
  return {
    reviewId: screen.reviewId,
    expectedReply: pairFor(screen.expectedReply),
    expectedInputVersion: screen.expectedInputVersion,
  }
}
export function cycleOnScreen(action: ReviewedAction): ReviewedCycle {
  return { ...screenCommand(action), observedCycle: action.observedCycle }
}
export function sameCycle(a: ReviewedCycle, b: ReviewedCycle) {
  return (
    a.reviewId === b.reviewId &&
    a.expectedInputVersion === b.expectedInputVersion &&
    a.observedCycle === b.observedCycle &&
    matchesExpectedReply(a.expectedReply, b.expectedReply)
  )
}
export function sameAction(
  a: ReviewedAction | null | undefined,
  b: ReviewedAction | null | undefined,
) {
  return (
    !!a &&
    !!b &&
    sameCycle(a, b) &&
    JSON.stringify(a.decision) === JSON.stringify(b.decision) &&
    a.origin === b.origin &&
    a.staleSelection === b.staleSelection &&
    a.shorter === b.shorter &&
    a.shorterTarget === b.shorterTarget &&
    JSON.stringify(a.warnings) === JSON.stringify(b.warnings)
  )
}

const version = /^[a-f0-9]{64}$/u
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu

function matchesPresentedReview(editor: ReplyEditorDetails, detail: PresentedDetail) {
  const { item } = detail
  const { reviewId, propertyId, replyInputVersion } = editor
  return (
    item.sourceType === 'review' &&
    item.sourceId === reviewId &&
    item.propertyId === propertyId &&
    [propertyId, reviewId, replyInputVersion].every((value) => uuid.test(value)) &&
    detail.replyInputVersion === replyInputVersion &&
    [editor.voiceVersion, editor.catalogueVersion, editor.profileVersion].every((value) =>
      version.test(value),
    )
  )
}

function matchesPresentedReply(
  editor: ReplyEditorDetails,
  reply: NonNullable<PresentedDetail['reply']>,
) {
  const { reviewId, expectedReply, observedCycle } = editor
  return (
    reply.source === 'internal' &&
    !!expectedReply &&
    uuid.test(reply.id) &&
    reply.reviewId === reviewId &&
    typeof reply.stateRevision === 'number' &&
    Number.isSafeInteger(reply.stateRevision) &&
    reply.stateRevision >= 1 &&
    matchesExpectedReply(
      { id: reply.id, stateRevision: reply.stateRevision },
      expectedReply,
    ) &&
    observedCycle !== null &&
    Number.isSafeInteger(observedCycle) &&
    observedCycle >= 0 &&
    observedCycle === reply.publicationCycle
  )
}

function actionMatchesPresentedReply(editor: ReplyEditorDetails) {
  const { action, observedCycle, expectedReply, reviewId, replyInputVersion } = editor
  return (
    action &&
    observedCycle === action.observedCycle &&
    action.expectedReply &&
    matchesExpectedReply(expectedReply, action.expectedReply) &&
    action.reviewId === reviewId &&
    action.expectedInputVersion === replyInputVersion
  )
}

/** A detail can enable a command only when its input, reply and action agree. */
export function readReviewedScreen(
  detail: PresentedDetail | null | undefined,
): ReplyEditorDetails | null {
  const editor = detail?.replyEditor
  if (!detail || editor?.status !== 'current' || !matchesPresentedReview(editor, detail))
    return null
  if (!detail.reply)
    return !editor.expectedReply && !editor.action && editor.observedCycle === null
      ? editor
      : null
  return matchesPresentedReply(editor, detail.reply) &&
    actionMatchesPresentedReply(editor)
    ? editor
    : null
}

export function screenIdentity(input: ReplyEditorDetails) {
  const {
    reviewId,
    propertyId,
    replyInputVersion,
    expectedReply,
    observedCycle,
    voiceVersion,
    profileVersion,
    catalogueVersion,
    route,
    guestLanguage,
    propertyDefault,
  } = input
  return JSON.stringify([
    reviewId,
    propertyId,
    replyInputVersion,
    expectedReply?.id,
    expectedReply?.stateRevision,
    observedCycle,
    voiceVersion,
    profileVersion,
    catalogueVersion,
    route,
    guestLanguage,
    propertyDefault,
  ])
}

export function screenChanged(a: ReplyEditorDetails, b: ReplyEditorDetails | null) {
  if (!b || a.reviewId !== b.reviewId || a.propertyId !== b.propertyId)
    return 'unavailable'
  if (a.replyInputVersion !== b.replyInputVersion) return 'guest'
  if (
    !matchesExpectedReply(a.expectedReply, b.expectedReply) ||
    a.observedCycle !== b.observedCycle
  )
    return 'reply'
  return screenIdentity(a) === screenIdentity(b) ? null : 'settings'
}

/** A save acknowledges the reply alone. It never advances the guest input
 * or decides whether the next action is permitted. Reread that separately. */
export function afterDraftChange(
  before: ReplyEditorDetails,
  row: SavedReply | null,
): ReplyEditorDetails {
  const expectedReply = row && pairFor(row)
  return {
    ...before,
    expectedReply,
    observedCycle: row?.publicationCycle ?? null,
    action:
      row && expectedReply
        ? {
            expectedReply,
            observedCycle: row.publicationCycle,
            reviewId: before.reviewId,
            expectedInputVersion: before.replyInputVersion,
            warnings: row.warnings,
            origin: row.origin,
            staleSelection: false,
            shorter: false,
            decision: { kind: 'blocked' },
          }
        : null,
  }
}
