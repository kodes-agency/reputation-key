import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'
import { savedReplyFields } from '../../saved-reply.contracts'
import { acknowledgeDraft, mustReview } from './reviewed-acknowledgement'
import { cycleOnScreen, deliveryBase } from './reviewed-screen'
import type { ReviewedEditorActions } from './reviewed-editor-actions'

type Actions = Pick<ReviewedEditorActions, 'send' | 'acknowledge'>
type ThreadReply = InboxItemDetailResult['reply']

function shownThreadReply(
  screen: ReplyEditorDetails | null | undefined,
  reply: ThreadReply,
) {
  const action = screen?.action
  if (
    !screen ||
    !action ||
    !reply ||
    reply.kind === 'google_observation' ||
    reply.source !== 'internal' ||
    reply.reviewId !== screen.reviewId ||
    !matchesExpectedReply(reply, screen.expectedReply) ||
    reply.publicationCycle !== action.observedCycle ||
    !matchesExpectedReply(reply, action.expectedReply) ||
    action.expectedInputVersion !== screen.replyInputVersion ||
    action.reviewId !== screen.reviewId
  )
    mustReview()
  return { screen, reply, action }
}

type ShownThreadReply = ReturnType<typeof shownThreadReply>

async function reopenRejectedReply(
  actions: Actions,
  { screen, reply, action }: ShownThreadReply,
) {
  if (reply.status !== 'rejected') mustReview()
  const command = {
    kind: 'text' as const,
    ...deliveryBase(screen),
    text: reply.text,
    replyLanguageTag: reply.replyLanguageTag ?? null,
  }
  const result = await actions.send(command)
  if (
    result.status !== 'saved' ||
    result.predecessor !== 'unchanged' ||
    result.reply.text !== reply.text
  )
    mustReview()
  const next = acknowledgeDraft(
    {
      screen,
      reply: {
        ...savedReplyFields(reply),
        origin: action.origin,
        warnings: action.warnings,
      },
    },
    command,
    result,
  )
  actions.acknowledge(screen, next.reply, true)
}

async function returnForReview(
  actions: Actions,
  { screen, reply, action }: ShownThreadReply,
) {
  const { decision } = action
  if (
    decision.kind !== 'return' ||
    (reply.status !== 'pending_approval' && reply.status !== 'publish_failed')
  )
    mustReview()
  const result = await actions.send({
    kind: 'return_for_review',
    ...cycleOnScreen(action),
  })
  if (
    result.status !== 'returned' ||
    result.withdrawn !== (decision.cause === 'ai_draft_withdrawn')
  )
    mustReview()
  const removed =
    result.withdrawn && reply.publicationCycle === 0 && reply.publicationState === null
  const row = result.reply
  if (
    removed
      ? row !== null
      : !matchesReturnedReply(row, reply, action.origin, result.withdrawn)
  )
    mustReview()
  actions.acknowledge(screen, row, true)
}

function matchesReturnedReply(
  row: Parameters<Actions['acknowledge']>[1],
  previous: ShownThreadReply['reply'],
  origin: ShownThreadReply['action']['origin'],
  withdrawn: boolean,
) {
  return (
    row &&
    row.reviewId === previous.reviewId &&
    row.id === previous.id &&
    row.source === 'internal' &&
    row.status === 'draft' &&
    Number.isSafeInteger(row.stateRevision) &&
    row.stateRevision === previous.stateRevision + 1 &&
    row.publicationCycle === previous.publicationCycle &&
    row.publicationState === (previous.publicationState === null ? null : 'cancelled') &&
    Array.isArray(row.warnings) &&
    (withdrawn
      ? !row.text &&
        !row.replyLanguageTag &&
        !row.aiGenerated &&
        row.warnings.length === 0
      : row.origin === origin &&
        row.text === previous.text &&
        row.replyLanguageTag === (previous.replyLanguageTag ?? null))
  )
}

/** Both moves send the screen the manager acted on. */
export async function changeReviewedThread(
  actions: Actions,
  screen: ReplyEditorDetails | null | undefined,
  reply: ThreadReply,
  invalidated: boolean,
  kind: 'reopen' | 'return',
) {
  if (invalidated) mustReview()
  const shown = shownThreadReply(screen, reply)
  return kind === 'reopen'
    ? reopenRejectedReply(actions, shown)
    : returnForReview(actions, shown)
}
