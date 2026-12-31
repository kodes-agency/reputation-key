import type { ReactNode } from 'react'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'
import {
  FeedbackHandlingPrimary,
  type OpenFeedbackDecision,
} from './feedback-handling-primary'
import { feedbackHandlingAction } from './feedback-handling-presentation'
import type { InboxDetailState } from './use-inbox-detail'
import { isHeaderCommandPending } from './page/inbox-header-command-pending'

export function inboxDetailFeedbackPresentation({
  item,
  detail,
  canAddNotes,
  canHandleFeedback,
  commands,
  onDecision,
}: Readonly<{
  item: InboxItem
  detail: InboxItemDetailResult | null
  canAddNotes: boolean
  canHandleFeedback: boolean
  commands: InboxDetailState
  onDecision: OpenFeedbackDecision
}>): Readonly<{
  action: 'mark' | 'correct' | null
  primary: ReactNode
}> {
  const state =
    item.sourceType === 'feedback' && canAddNotes && canHandleFeedback
      ? (detail?.feedbackHandling ?? null)
      : null
  if (!state) return { action: null, primary: null }
  return {
    action: feedbackHandlingAction(state),
    primary: (
      <FeedbackHandlingPrimary
        key={`${item.id}:${state.cycleNumber}:${state.sourceRevision}`}
        item={item}
        state={state}
        commandPending={isHeaderCommandPending(commands)}
        notes={commands.notes}
        onDecision={onDecision}
      />
    ),
  }
}
