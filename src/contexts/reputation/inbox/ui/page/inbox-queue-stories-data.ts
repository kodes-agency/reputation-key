// Shared fixtures for the stories of the queue button and of the bar it stands in.
import type { InboxQueueCounts } from '#/contexts/reputation/public-api'
import type { InboxQueueViewer } from './inbox-queue-sections'

export const queueCounts: InboxQueueCounts = {
  reply: 12,
  approval: 3,
  waiting: 1,
  older: 0,
  feedback: 5,
  escalated: 2,
  mine: 4,
  open: 24,
  replied: null,
  handled: null,
  closed: null,
  replyStages: true,
}

export const managerViewer: InboxQueueViewer = {
  canManageReplies: true,
  canReadReviews: true,
  canReadFeedback: true,
}

/**
 * A queue control by its label and count, whatever space stands between the two: the
 * gap is drawn, so it is not in the accessible name.
 */
export const withCount = (label: string, count: number) => (accessibleName: string) =>
  accessibleName.replace(/\s/g, '') === `${label}${count}`.replace(/\s/g, '')
