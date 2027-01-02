// What the stories of the phone sheet share: one review, the state its detail hook
// returns and the sheet in the environment the page gives it.
import { InboxDetailSheet as BareInboxDetailSheet } from '#/contexts/reputation/inbox/ui/inbox-detail-sheet'
import { withInboxDetailPaneEnv } from '#/contexts/reputation/inbox/ui/inbox-detail-pane-story'
import { pendingReplyFixture } from '#/contexts/reputation/replies/ui/composer/reply-editor.stories.play'
import { makeInboxItem } from './in-memory/inbox-container'
import { mockServerFn } from './mocks/mock-action'
import type { InboxDetailState } from '#/contexts/reputation/inbox/ui/use-inbox-detail'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'

/** An item command that succeeds at once: no story of the sheet waits for one. */
const itemCommand = () =>
  Object.assign(async (): Promise<InboxItem> => item, {
    isPending: false,
    error: null,
    isSuccess: false,
    data: null,
  })

const unusedFeedbackAction = Object.assign(
  async () => {
    throw new Error('Story action only')
  },
  { isPending: false, error: null, isSuccess: false, data: null },
)

/** What the open item asks its server: a note is taken, and nothing happened before. */
export const quietDetailFns = (inboxItemId: string) => ({
  // Never invoked in these stories: detailState is mocked, so the only caller
  // (the revision-conflict retry) cannot run.
  getInboxItemDetail: mockServerFn(async () => {
    throw new Error('Story action only')
  }) as unknown as InboxServerFns['getInboxItemDetail'],
  addInboxNote: mockServerFn(async () => ({
    ok: true,
  })) as unknown as InboxServerFns['addInboxNote'],
  getInboxItemHistory: mockServerFn(async () => ({
    inboxItemId,
    entries: [],
    truncated: false,
  })) as unknown as InboxServerFns['getInboxItemHistory'],
})

export const item = makeInboxItem({
  id: 'rev-sheet',
  sourceType: 'review',
  status: 'open',
  rating: 4,
})

export const detailFns = quietDetailFns(item.id)

const VIEWER_ID = 'user-sheet-viewer'
const assignmentOptions = [{ userId: 'user-grace', name: 'Grace Hopper' }]

// Faithful InboxDetailState (the useInboxDetail return shape) —
// every key the hook returns, no dead keys, no casts.
export function makeDetailState(
  overrides: Partial<InboxDetailState> = {},
): InboxDetailState {
  return {
    detail: null,
    notes: [],
    notesUnavailable: false,
    isLoading: false,
    currentItem: item,
    updateStatus: itemCommand(),
    escalate: itemCommand(),
    resolveEscalation: itemCommand(),
    assign: itemCommand(),
    setPriority: itemCommand(),
    markFeedbackHandled: unusedFeedbackAction,
    correctFeedbackHandlingOutcome: unusedFeedbackAction,
    refetch: () => {},
    retrying: false,
    onReplyMutated: () => {},
    error: null,
    lastMarkedId: null,
    ...overrides,
  }
}

export const InboxDetailSheet = withInboxDetailPaneEnv(BareInboxDetailSheet)

export const reviewDetail: InboxItemDetailResult = {
  item,
  reviewText: 'Quick and friendly check-in.',
  reviewTranslatedText: null,
  reviewerProfilePhotoUrl: null,
  googleReviewUrl: null,
  googlePropertyReviewsUrl: null,
  reviewContentStatus: 'available',
  // The stars come from the detail payload, not the item row.
  reviewRating: 4,
  feedbackComment: null,
  feedbackRatingValue: null,
  reply: null,
  analysis: null,
  feedbackHandling: null,
  responseTarget: null,
}

export const waitingReply = pendingReplyFixture(
  {
    reply: '22222222-2222-4222-8222-222222222222',
    review: 'rev-sheet',
    organization: '77777777-7777-4777-8777-777777777777',
    author: '88888888-8888-4888-8888-888888888888',
  },
  'Thank you for the kind words.',
  new Date('2025-06-01T09:00:00Z'),
  {},
)

/** The review open in the sheet, as a manager who may reply and take it. */
export const openArgs = {
  open: true,
  onOpenChange: () => {},
  item,
  showPropertyName: false,
  detailState: makeDetailState({ detail: reviewDetail }),
  detailFns,
  currentUser: { id: VIEWER_ID },
  assignmentOptions,
}
