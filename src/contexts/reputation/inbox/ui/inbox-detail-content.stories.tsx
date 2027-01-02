// Inbox detail content — regions 2 and 3 of the detail pane: the case strip
// and the single scroller. Permission-gated: usePermissions() → can('reply.manage')
// decides whether the ReplyEditor mounts for review items. PropertyManager grants
// reply.manage (gate ON); restricted reader does not (gate OFF). The scroller is one
// thread — guest message, handling events, notes — so stories supply a mock
// getInboxItemHistory alongside the detail fn; the thread's own states live in
// inbox-thread.stories.tsx. Case state (work status, owner, escalation, reply
// due) is the case toolbar's — its own states live in
// inbox-case-toolbar.stories.tsx; here it only has to mount, so every story
// needs the Actions it reads on first render.
import { Button } from '#/components/ui/button'
import type { Meta, StoryObj } from '@storybook/react'
import { useEffect, useState, type ComponentProps } from 'react'
import { toast } from 'sonner'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { Toaster } from '#/components/ui/sonner'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { organizationId, replyId, reviewId, userId } from '#/shared/domain/ids'
import { InboxDetailContent as BareInboxDetailContent } from '#/contexts/reputation/inbox/ui/inbox-detail-content'
import { withInboxDetailPaneEnv } from '#/contexts/reputation/inbox/ui/inbox-detail-pane-story'
import { openConfirmation } from '#/contexts/reputation/replies/ui/composer/reply-editor.stories.play'
import { makeInboxItem } from '../../../../../.storybook/in-memory/inbox-container'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import { mockServerFn } from '../../../../../.storybook/mocks/mock-action'
import { scriptReplyCommand } from '../../../../../.storybook/stubs/review-reply-server'
import * as draftStream from '../../../../../.storybook/stubs/ai-reply-suggestion-stream'
import { reviewedActionStory } from './inbox-reviewed-actions.stories.play'
import * as v3 from './inbox-detail-content.stories.play'
import {
  withRole,
  withPermissions,
} from '../../../../../.storybook/AuthedRouterDecorator'
import type { ComposerFocusBox } from '#/contexts/reputation/inbox/ui/inbox-detail-content'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import { fn } from 'storybook/test'
import { ON_DEMAND_ANALYSIS_DWELL_MILLIS } from '#/contexts/reputation/inbox/ui/use-on-demand-review-analysis'
import type {
  InboxItem,
  InboxItemDetailResult,
  InboxNote,
  InboxNoteView,
} from '#/contexts/reputation/public-api'
import type { InboxDetailState } from './use-inbox-detail'

const reviewItem: InboxItem = makeInboxItem({
  id: 'rev-det',
  sourceType: 'review',
  status: 'open',
  rating: 4,
})
const feedbackItem: InboxItem = makeInboxItem({
  id: 'fb-det',
  sourceType: 'feedback',
  status: 'open',
  rating: 3,
})

const reviewDetail: InboxItemDetailResult = {
  item: reviewItem,
  reviewText: 'Wonderful stay — the front desk went above and beyond!',
  reviewTranslatedText: null,
  reviewerProfilePhotoUrl: null,
  googleReviewUrl: null,
  googlePropertyReviewsUrl: null,
  reviewContentStatus: 'available',
  // The guest's stars reach the pane on the detail payload, from
  // the same `ReviewSnippet` as `reviewText` and under the same eligibility
  // rule — null for `expired` and `not_found`.
  reviewRating: 4,
  feedbackComment: null,
  feedbackRatingValue: null,
  reply: null,
  analysis: null,
  feedbackHandling: null,
  responseTarget: null,
}

const feedbackDetail: InboxItemDetailResult = {
  item: feedbackItem,
  reviewText: null,
  reviewTranslatedText: null,
  reviewerProfilePhotoUrl: null,
  googleReviewUrl: null,
  googlePropertyReviewsUrl: null,
  reviewContentStatus: null,
  // A review's field, and null on feedback: the feedback node reads
  // `feedbackRatingValue` and never the review path.
  reviewRating: null,
  feedbackComment: 'Loved the breakfast spread.',
  feedbackRatingValue: 5,
  reply: null,
  analysis: null,
  feedbackHandling: {
    cycleNumber: 1,
    sourceRevision: 1,
    stateRevision: 1,
    status: 'open',
    closeReason: null,
    currentOutcome: null,
    history: [],
  },
  responseTarget: null,
}

/**
 * A reply that is LIVE on Google: read-only, so the pane has nothing writable
 * to put in the Public reply tab. The Reply / Note shell must still mount in
 * this state, which the story below exists for.
 */
const publishedReply: NonNullable<InboxItemDetailResult['reply']> = {
  id: replyId('66666666-6666-4666-8666-666666666666'),
  reviewId: reviewId('rev-det'),
  organizationId: organizationId('77777777-7777-4777-8777-777777777777'),
  text: 'Thank you for the kind words — we will pass them on to the front desk.',
  replyLanguageTag: 'en-Latn',
  status: 'published',
  source: 'internal',
  createdBy: userId('88888888-8888-4888-8888-888888888888'),
  approvedBy: userId('88888888-8888-4888-8888-888888888888'),
  rejectedBy: null,
  rejectionReason: null,
  aiGenerated: false,
  stateRevision: 4,
  submittedAt: new Date('2025-06-01T09:00:00Z'),
  approvedAt: new Date('2025-06-01T09:05:00Z'),
  publishedAt: new Date('2025-06-01T09:20:00Z'),
  publicationState: 'published',
  publicationAttempts: 1,
  publicationCycle: 1,
  publicationLastErrorClass: null,
  reconcileDueAt: null,
  createdAt: new Date('2025-06-01T08:55:00Z'),
  updatedAt: new Date('2025-06-01T09:20:00Z'),
}

// Google returns its machine translation and the guest's original words in one
// field; ingestion splits them so `reviewText` is always the original.
const BG_ORIGINAL = 'Хотелът беше чист и уютен, а закуската беше много вкусна.'
const EN_TRANSLATION = 'The hotel was clean and cosy, and the breakfast was very tasty.'

const translatedReviewDetail: InboxItemDetailResult = {
  ...reviewDetail,
  reviewText: BG_ORIGINAL,
  reviewTranslatedText: EN_TRANSLATION,
  // The shape every translated Google review has in production: a Bulgarian
  // property default, and NO language on the review, because the only review
  // source hard-codes `languageCode: null` (`google-review-api.adapter.ts:450`).
  // Unknown is not foreign, so the guest's words stay
  // as the body.
  reviewReplyLanguage: null,
  propertyDefaultReplyLanguage: 'bg-Cyrl',
}

const notes: ReadonlyArray<InboxNoteView> = [
  {
    id: 'note-1' as InboxNote['id'],
    inboxItemId: reviewItem.id,
    organizationId: 'org-1' as InboxNote['organizationId'],
    userId: 'user-1' as InboxNote['userId'],
    displayName: 'Ada Lovelace',
    text: 'Drafting a reply today.',
    createdAt: new Date('2025-06-01T10:00:00Z'),
  },
]

// mockServerFn + cast bridges the server-fn brand (same as bulk-actions stories).
const detailFns = {
  getInboxItemDetail: mockServerFn(
    async ({ data }: Parameters<InboxServerFns['getInboxItemDetail']>[0]) =>
      data.inboxItemId === feedbackItem.id ? feedbackDetail : reviewDetail,
  ) as unknown as InboxServerFns['getInboxItemDetail'],
  addInboxNote: mockServerFn(async () => ({
    ok: true,
  })) as unknown as InboxServerFns['addInboxNote'],
  getInboxItemHistory: mockServerFn(
    async ({ data }: Parameters<InboxServerFns['getInboxItemHistory']>[0]) => ({
      inboxItemId: data.inboxItemId,
      entries: [],
      truncated: false,
    }),
  ) as unknown as InboxServerFns['getInboxItemHistory'],
  generateReplySuggestion: mockServerFn(
    async ({
      data,
    }: Parameters<NonNullable<InboxServerFns['generateReplySuggestion']>>[0]) => ({
      status: 'ready' as const,
      profileVersion: 'reply-draft-v4' as const,
      replyText:
        data.targetLanguage.kind === 'review_language'
          ? 'Благодарим Ви за отзива. Радваме се, че престоят Ви е бил приятен.'
          : 'Thank you for your review. We look forward to welcoming you again.',
      provenanceToken: 'storybook-provenance-token',
      expiresAtEpochMillis: Date.now() + 60_000,
      baseReplyStateRevision: 0,
      concreteLanguageTag: 'bg-Cyrl',
    }),
  ) as unknown as NonNullable<InboxServerFns['generateReplySuggestion']>,
}

// The strip locks on `isHeaderCommandPending`, which reads all six item
// commands on first render, so every one is a required arg — a story that omits
// one throws before any markup exists. They resolve to the unchanged item: no
// story drives a command.
const updateStatus: InboxDetailState['updateStatus'] = Object.assign(
  async (_input: Parameters<InboxDetailState['updateStatus']>[0]) => reviewItem,
  { isPending: false, error: null, isSuccess: false, data: null },
)
const escalate: InboxDetailState['escalate'] = Object.assign(
  async (_input: Parameters<InboxDetailState['escalate']>[0]) => reviewItem,
  { isPending: false, error: null, isSuccess: false, data: null },
)
const resolveEscalation: InboxDetailState['resolveEscalation'] = Object.assign(
  async (_input: Parameters<InboxDetailState['resolveEscalation']>[0]) => reviewItem,
  { isPending: false, error: null, isSuccess: false, data: null },
)
const assign: InboxDetailState['assign'] = Object.assign(
  async (_input: Parameters<InboxDetailState['assign']>[0]) => reviewItem,
  { isPending: false, error: null, isSuccess: false, data: null },
)
const setPriority: InboxDetailState['setPriority'] = Object.assign(
  async (_input: Parameters<InboxDetailState['setPriority']>[0]) => reviewItem,
  { isPending: false, error: null, isSuccess: false, data: null },
)

const markFeedbackHandled: InboxDetailState['markFeedbackHandled'] = Object.assign(
  async (_input: Parameters<InboxDetailState['markFeedbackHandled']>[0]) => {
    throw new Error('Story action only')
  },
  { isPending: false, error: null, isSuccess: false, data: null },
)
const correctFeedbackHandlingOutcome: InboxDetailState['correctFeedbackHandlingOutcome'] =
  Object.assign(
    async (_input: Parameters<InboxDetailState['correctFeedbackHandlingOutcome']>[0]) => {
      throw new Error('Story action only')
    },
    { isPending: false, error: null, isSuccess: false, data: null },
  )

/**
 * One `InboxDetailState` per story, from a base every story shares.
 *
 * The pane takes the state as ONE prop rather than eleven flat ones, so a story
 * that wants a different `detail` overrides that field here instead of restating
 * the six commands beside it. The commands stay required-by-construction: every
 * story gets them from the base, and the pane binds all six on first render.
 */
const BASE_DETAIL_STATE: InboxDetailState = {
  updateStatus,
  escalate,
  resolveEscalation,
  assign,
  setPriority,
  markFeedbackHandled,
  correctFeedbackHandlingOutcome,
  detail: null,
  notes: [],
  notesUnavailable: false,
  isLoading: false,
  currentItem: reviewItem,
  refetch: () => {},
  retrying: false,
  onReplyMutated: () => {},
  error: null,
  lastMarkedId: null,
}

const mkDetailState = (overrides: Partial<InboxDetailState> = {}): InboxDetailState => ({
  ...BASE_DETAIL_STATE,
  ...overrides,
})

const InboxDetailContent = withInboxDetailPaneEnv(BareInboxDetailContent)
type PaneProps = ComponentProps<typeof InboxDetailContent>

const meta: Meta<typeof InboxDetailContent> = {
  title: 'Inbox/Detail Content',
  component: InboxDetailContent,
  tags: ['autodocs'],
  args: { detailState: mkDetailState() },
}
export default meta
type Story = StoryObj<typeof InboxDetailContent>

// Review item as PropertyManager — reply.manage granted → ReplyEditor renders.
// Played in both themes, so axe sees the pane's contrast in each.
export const ReviewAsPropertyManager: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: reviewDetail,
      notes,
    }),
  },
  play: playInThemes(),
}

// Four regions, and the three a reader moves between are named landmarks. The
// Conversation scroller is a tab stop — a review with nothing focusable in it is
// otherwise unscrollable from the keyboard — and it carries the marker that
// hands it the arrow keys (`INBOX_SCROLL_REGION`), so ArrowDown scrolls the
// thread instead of opening the next case.
export const FourNamedRegions: Story = {
  decorators: [withRole('PropertyManager')],
  args: { ...ReviewAsPropertyManager.args },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('region', { name: 'Case status' })).toBeVisible()
    const conversation = canvas.getByRole('region', { name: 'Conversation' })
    expect(conversation).toHaveAttribute('tabindex', '0')
    expect(conversation).toHaveAttribute('data-inbox-scroll-region')
    expect(canvas.getByRole('region', { name: 'Composer' })).toBeInTheDocument()
  },
}

// A review whose analysis still waits in the backlog (`analysis: none`) is
// hurried once the manager has had it open for the dwell time.
const requestReviewAnalysisNow = fn(async () => ({ status: 'queued' as const }))

export const WaitingAnalysisIsRequestedAfterDwell: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    ...ReviewAsPropertyManager.args,
    detailState: mkDetailState({
      detail: { ...reviewDetail, analysis: { status: 'none' } },
      notes,
    }),
    detailFns: {
      ...detailFns,
      requestReviewAnalysisNow: requestReviewAnalysisNow as unknown as NonNullable<
        InboxServerFns['requestReviewAnalysisNow']
      >,
    },
  },
  play: async () => {
    requestReviewAnalysisNow.mockClear()
    expect(requestReviewAnalysisNow).not.toHaveBeenCalled()

    await waitFor(
      () =>
        expect(requestReviewAnalysisNow).toHaveBeenCalledWith({
          data: { reviewId: reviewItem.sourceId },
        }),
      { timeout: ON_DEMAND_ANALYSIS_DWELL_MILLIS + 2_000 },
    )
    expect(requestReviewAnalysisNow).toHaveBeenCalledOnce()
  },
}

export const ReviewWithMixedAspectPolarities: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    ...ReviewAsPropertyManager.args,
    // Storybook merges args shallowly, so this `detailState` REPLACES the
    // parent's rather than extending it: the parent's `notes` have to be named
    // again, or the mixed-polarity story silently loses its internal note.
    detailState: mkDetailState({
      notes,
      detail: {
        ...reviewDetail,
        analysis: {
          status: 'ready',
          sentiment: 'mixed',
          aspects: [
            { aspect: 'service', polarity: 'negative', intensity: -82 },
            { aspect: 'room', polarity: 'positive', intensity: 68 },
          ],
          primaryCategory: 'service',
          attention: 'high',
          issueLabel: 'front desk delays',
          generatedAtEpochMillis: Date.parse('2026-08-16T12:00:00Z'),
        },
      },
    }),
  },
  // What the review is about is a row of topic chips under the guest's words,
  // in the dashboard's vocabulary. There is no summary sentiment chip: a chip
  // per mentioned topic already says which way each one points.
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('list', { name: 'Review topics' })).toBeVisible()
    await expect(canvas.getByText('Service · Complaint')).toBeVisible()
    await expect(canvas.getByText('Room · Praise')).toBeVisible()
    // No AI pill: the toolbar's Priority control says the suggestion, and
    // nobody set a level here.
    await expect(canvas.queryByText('Needs attention')).toBeNull()
    await expect(
      canvas.getByRole('button', { name: 'Priority: High, suggested' }),
    ).toBeVisible()
    // Praise / Complaint, never Positive / Negative.
    await expect(canvas.queryByText(/·\s*(Positive|Negative)$/)).toBeNull()
    await expect(canvas.queryByText(/sentiment/i)).toBeNull()
  },
}

/**
 * The Inbox opened from a Guest voice count (`?aspect=room&polarity=positive`):
 * the chip that was followed is marked, in a ring and in words, so the person sees
 * which of the review's topics the number was counting.
 */
export const ReviewOpenedOnATopic: Story = {
  decorators: [withRole('PropertyManager', { at: '/?aspect=room&polarity=positive' })],
  args: ReviewWithMixedAspectPolarities.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Matched: Room, praise')).toBeVisible()
    const matched = canvas.getByText('Room · Praise').closest('[data-slot="badge"]')
    await expect(matched).toHaveClass('ring-2')
    const other = canvas.getByText('Service · Complaint').closest('[data-slot="badge"]')
    await expect(other).not.toHaveClass('ring-2')
  },
}

/**
 * The reply language is not a combobox in the reply
 * slot. It lives inside `Draft with AI ▾` as the `Write in` group, and — like
 * every assist control — it is part of the reply surface, so note mode hides it.
 *
 * The menu is OPENED here on purpose. The whole point of the row is where the
 * language went; a story that only checked the combobox is gone would pass
 * with the language deleted outright.
 */
export const ReplyToolbarWithLanguages: Story = {
  tags: ['ai-language-regression'],
  decorators: [withRole('PropertyManager')],
  parameters: { theme: 'light' },
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: {
        ...reviewDetail,
        propertyDefaultReplyLanguage: 'bg-Cyrl',
        reviewReplyLanguage: 'tr-Latn-TR',
      },
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const publicTab = canvas.getByRole('tab', { name: 'Public reply' })
    const noteTab = canvas.getByRole('tab', { name: 'Internal note' })

    await expect(publicTab).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.queryByRole('combobox', { name: 'Reply language' })).toBeNull()
    const chevron = canvas.getByRole('button', {
      name: 'AI tone and language: Professional, Bulgarian',
    })
    await userEvent.click(chevron)
    await v3.checkBulgarianLanguageMenu()

    await userEvent.click(noteTab)
    await expect(noteTab).toHaveAttribute('aria-selected', 'true')
    await expect(
      canvas.queryByRole('button', { name: /^AI tone and language/ }),
    ).toBeNull()
    await expect(canvas.getByPlaceholderText('Add a note…')).toBeVisible()

    await userEvent.click(publicTab)
    await expect(canvas.getByRole('textbox', { name: 'Public reply' })).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: /^AI tone and language/ }),
    ).toBeVisible()
    await expect(canvas.getByRole('button', { name: /draft with ai/i })).toBeEnabled()
    publicTab.blur()
  },
}

/**
 * The v3 drafting stories (`inbox-detail-content.stories.play.ts`): the mounted
 * Bulgarian regression on current versions and UUID scopes, its disagreement
 * run, the language menu on current versions, the stub's own control and
 * malformed coverage, and the legacy v2 Bulgarian draft behind its explicit
 * v2 fixture.
 */
const v3Kit: v3.StoryKit<PaneProps, Story['decorators']> = {
  stream: draftStream,
  scriptReplyCommand,
  decorators: [withRole('PropertyManager')],
  base: { item: reviewItem, detail: reviewDetail },
  args: (item, detail, read) => ({
    currentItem: item,
    detailFns: read
      ? {
          ...detailFns,
          getInboxItemDetail: mockServerFn(async () =>
            read(),
          ) as unknown as InboxServerFns['getInboxItemDetail'],
        }
      : detailFns,
    detailState: mkDetailState({ currentItem: item, detail, notes }),
  }),
  acrossReads: (reads) => (args) => <PaneAcrossReads {...args} reads={reads} />,
  nextRead: () => giveThePaneItsNextRead(),
}
export const ReplyToolbarDetectsMissingReviewLanguage: Story =
  v3.bulgarianAdoptionStory(v3Kit)
export const BulgarianDraftIsRefusedWhenTheReviewChanges: Story =
  v3.bulgarianDisagreementStory(v3Kit)
export const ReplyToolbarWithLanguagesCurrentVersions: Story = v3.languageMenuStory(v3Kit)
export const ReplyToolbarDetectsMissingReviewLanguageLegacyV2: Story =
  v3.legacyV2BulgarianStory(v3Kit)
export const DraftChannelStubControl: Story = v3.stubControlStory(v3Kit)
export const DraftChannelStubMalformed: Story = v3.stubMalformedStory(v3Kit)
export const ReviewedReopen: Story = reviewedActionStory(v3Kit, 'reopen')
export const ReviewedStaleReopen: Story = reviewedActionStory(v3Kit, 'stale')
export const ReviewedReopenRetry: Story = reviewedActionStory(v3Kit, 'refusal')
export const ReviewedApproval: Story = reviewedActionStory(v3Kit, 'approve')
export const ReviewedApprovalAfterGuestEdit: Story = reviewedActionStory(v3Kit, 'edit')
export const ReviewedReturn: Story = reviewedActionStory(v3Kit, 'return')
export const ReviewedRetry: Story = reviewedActionStory(v3Kit, 'retry')

// Review item as restricted reader — reply.manage denied → ReplyEditor is absent.
export const ReviewAsReader: Story = {
  decorators: [
    withPermissions(['inbox.read', 'inbox.write', 'review.read', 'feedback.read']),
  ],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: reviewDetail,
      notes,
    }),
  },
}

/**
 * Feedback item — no reply editor regardless of role (sourceType !== 'review').
 *
 * There is no bordered `Feedback handling` section beside the thread. Its parts
 * live elsewhere: the badge is the case strip's chip, the outcome record is a `handling_outcome` thread
 * event, the description is deleted outright, and the ACTION is region 4's
 * `singleModePrimarySlot` — which is what the click below reaches.
 *
 * So the card's chrome must be absent, and the action must be in the composer, next to the
 * note form rather than in a section of its own halfway up the scroller. The
 * four handling states this pane can be in — open, handled, corrected,
 * withdrawn — are `inbox-feedback-pane.stories.tsx`; what stays here is that a
 * feedback item mounts in the same pane as every review story above it, against
 * the same fixtures.
 */
export const FeedbackDetail: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: feedbackItem,
    detailFns,
    detailState: mkDetailState({
      detail: feedbackDetail,
      notes: [],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // None of the card's own chrome, in any region.
    await expect(canvas.queryByText('Feedback handling')).toBeNull()
    await expect(canvas.queryByText('Current outcome')).toBeNull()
    await expect(canvas.queryByText('Outcome history')).toBeNull()
    // The action moved into region 4, beside the note form's own submit —
    // whose two pinned names are unchanged by the move.
    await expect(canvas.getByPlaceholderText('Add a note…')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Add note' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Mark as handled' }))
    const dialog = within(document.body)
    // The dialog fades/zooms in, so it is mounted (and named) a frame before it
    // is painted — retry the visibility assertions instead of sampling once.
    await waitFor(() =>
      expect(
        dialog.getByRole('heading', { name: 'Mark feedback as handled' }),
      ).toBeVisible(),
    )
    await waitFor(() =>
      expect(dialog.getByText(/never shown to the customer/i)).toBeVisible(),
    )
  },
}

// Content robustness: emoji-dense long-form review text plus a
// missing reviewer name (null) — the detail must wrap long text and render
// the name fallback without horizontal overflow.
const longTextItem: InboxItem = {
  ...makeInboxItem({ id: 'rev-long', sourceType: 'review', status: 'open', rating: 5 }),
  reviewerName: null,
}

export const LongReviewText: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: longTextItem,
    detailFns,
    detailState: mkDetailState({
      detail: {
        ...reviewDetail,
        item: longTextItem,
        reviewText:
          'Absolutely magical stay! 🎉✨ From check-in 🛎️ to checkout 🧳 everything ' +
          'was flawless. The pool 🏊 was heated, the breakfast 🥐🍳☕ was fresh ' +
          'every morning, and the staff 👏 remembered our names. The room had ' +
          'a view of the harbor 🌅 that photos cannot do justice. We celebrated ' +
          'our anniversary 💍 here and the team left champagne 🍾 and a ' +
          'handwritten note ✍️ in the room. Ten out of ten 💯 — we will be ' +
          'back every year. '.repeat(3),
      },
      notes: [],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The full emoji-dense text renders (wrapped, not clipped)...
    await expect(await canvas.findByText(/absolutely magical stay/i)).toBeVisible()
    // ...and the missing reviewer name renders the detail WITHOUT the
    // reviewer block (no broken placeholder, no layout break) — the list
    // row without a name or text is covered by the Pages/Inbox LongContent story.
    expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

// Status mutation in flight — the strip's interactive chips lock until it
// settles. A closed item is the one that carries a work-status control, so the
// lock is only observable there; an open item's status is a static badge.
const closedReviewItem: InboxItem = { ...reviewItem, status: 'closed' }

export const StatusUpdating: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: closedReviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: { ...reviewDetail, item: closedReviewItem },
      notes,
      updateStatus: Object.assign(
        async (_input: Parameters<InboxDetailState['updateStatus']>[0]) =>
          closedReviewItem,
        { isPending: true, error: null, isSuccess: false, data: null },
      ),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Regex: the chip's accessible name carries its value (`Work status: Closed`),
    // and Testing Library matches names exactly.
    await expect(canvas.getByRole('button', { name: /^Work status/ })).toBeDisabled()
  },
}

// Escalation in flight — every item command shares one revision fence, so the
// toolbar's controls lock on it, and the Escalate button is one of them. Without
// the shared predicate the status control would stay live here and a second
// command would go out on a revision that was already about to go stale.
export const EscalationPendingLocksToolbar: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: closedReviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: { ...reviewDetail, item: closedReviewItem },
      notes,
      escalate: Object.assign(
        async (_input: Parameters<InboxDetailState['escalate']>[0]) => closedReviewItem,
        { isPending: true, error: null, isSuccess: false, data: null },
      ),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const toolbar = within(canvas.getByRole('region', { name: 'Case status' }))
    await expect(toolbar.getByRole('button', { name: /^Work status/ })).toBeDisabled()
    await expect(toolbar.getByRole('button', { name: 'Escalate' })).toBeDisabled()
  },
}

// Expired source content — the source cache expired, so the review text is
// gone for good. The detail renders the honest unavailable state instead of
// stale content (raw copies are never stored, no snippet fallback).
export const ReviewContentExpired: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: {
        ...translatedReviewDetail,
        reviewText: null,
        // No words, and no score either — the rating is provider-owned
        // content exactly like the prose.
        reviewRating: null,
        reviewContentStatus: 'expired',
      },
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('Our saved copy of this review has expired'),
    ).toBeInTheDocument()
    // No stale review text may render alongside the unavailable notice.
    await expect(
      canvas.queryByText(/wonderful stay — the front desk went above and beyond/i),
    ).toBeNull()
    // The translation lives inside the reviewText branch, so an ineligible
    // source renders neither the original nor Google's translation of it.
    await expect(canvas.queryByText(EN_TRANSLATION)).toBeNull()
    await expect(canvas.queryByText(/translated by google/i)).toBeNull()
  },
}

// Source content not found — the review was deleted at the source. Same
// unavailable contract, without a word about an expired copy.
export const ReviewContentNotFound: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: {
        ...reviewDetail,
        reviewText: null,
        reviewContentStatus: 'not_found',
      },
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Review text is not available')).toBeInTheDocument()
    // The exact expired-variant copy must NOT render here.
    await expect(canvas.queryByText(/has expired/)).toBeNull()
    await expect(
      canvas.queryByText(/wonderful stay — the front desk went above and beyond/i),
    ).toBeNull()
  },
}

// A translated review, seen from the whole pane rather than the thread alone
// (`inbox-thread.stories.tsx` owns every side of this arrangement). What this story
// adds is that the arrangement survives the pane's own chrome on the input
// production actually sends: the guest's words are the body, Google's copy is
// one disclosure away, and BOTH are in the DOM, so nothing the pane does around
// them drops half of a review.
export const ReviewWithGoogleTranslation: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: translatedReviewDetail,
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(BG_ORIGINAL)).toBeVisible()
    await expect(canvas.queryByText(/^Translated/)).toBeNull()
    // In the DOM while folded, which is why `<details>` and not a Collapsible.
    await expect(canvas.getByText(EN_TRANSLATION)).toBeInTheDocument()
    await expect(canvas.getByText(EN_TRANSLATION)).not.toBeVisible()
    await expect(canvas.getByText('Google translation')).toBeInTheDocument()
  },
}

// No translation available (an English review) — only the original renders,
// with no caption and no empty translation block.
export const ReviewWithoutTranslation: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: reviewDetail,
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText(/wonderful stay — the front desk went above and beyond/i),
    ).toBeInTheDocument()
    await expect(canvas.queryByText(/translated by google/i)).toBeNull()
    await expect(canvas.queryByText('Google translation')).toBeNull()
  },
}

/**
 * A read-only reply, at the PANE level — the only level where this is
 * observable, because it is the pane that decides whether the Reply / Note
 * shell exists at all.
 *
 * The composer is mounted for the whole of a review the caller may reply to, in
 * EVERY reply state; only the reply SLOT is gated on there being something to
 * type into. Gating the whole shell on that would leave a published reply with
 * no control named `Internal note` anywhere — two pinned e2e journeys
 * reach for exactly that name (`inbox-triage.spec.ts:182,231`,
 * `activity-notification-facts.spec.ts:167`).
 */
export const ReadOnlyReplyKeepsTheNoteTab: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: { ...reviewDetail, reply: publishedReply },
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    // The reply is a thread message with its own action...
    await expect(
      canvas.getByRole('article', { name: 'Reply from Acme Hotel' }),
    ).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Edit reply' })).toBeVisible()
    // ...and the writable half of the pane is closed, which is precisely the
    // condition under which the tabs must stay mounted.
    await expect(canvas.queryByRole('textbox', { name: 'Public reply' })).toBeNull()

    // The shell is still here, and the note is still reachable through it.
    await expect(canvas.getByRole('tab', { name: 'Public reply' })).toBeVisible()
    const noteTab = canvas.getByRole('tab', { name: 'Internal note' })
    await userEvent.click(noteTab)
    await expect(noteTab).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByPlaceholderText('Add a note…')).toBeVisible()
  },
}

/**
 * A half-typed internal note survives a look at the reply box.
 *
 * The composer's mode segment is a real Radix tab set, and Radix unmounts the
 * panel it is not showing — so without force-mounting the note form is destroyed and rebuilt
 * on every flip, and the same click throws away an unsaved reply draft, which
 * has no hoisted copy to seed from. Both panels are force-mounted, with an
 * explicit `hidden` on the inactive one, so neither surface is torn down by a
 * glance at the other. The pane's `noteDraft` above that boundary is still what
 * carries a note across a change of SELECTION, which
 * `SelectingAnotherItemCarriesNothingOver` is the other side of.
 *
 * The middle assertion is therefore `not.toBeVisible()` and not `toBeNull()`,
 * and the two are not interchangeable: `null` is what the defect produced, so
 * asserting it would pin the bug. `hidden` is stronger than invisible anyway —
 * `display: none` from the UA stylesheet, out of the accessibility tree, out of
 * the tab order and out of every `getByRole` query the two pinned e2e journeys
 * use, which the role query beside it states directly.
 *
 * Deliberately a published (read-only) reply: the reply slot is then empty, so
 * the flip involves nothing but the note form. With a draft there it would also
 * exercise the language `Select`, whose Radix popper settles asynchronously —
 * noise this story has no reason to carry, and which `ReplyToolbarWithLanguages`
 * covers on purpose.
 *
 * `fireEvent.change` rather than `userEvent.type`: the same path
 * (`Textarea.onChange` → the field's `handleChange` → the pane), in one update
 * instead of fourteen.
 */
export const NoteSurvivesModeSwitch: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({
      detail: { ...reviewDetail, reply: publishedReply },
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('tab', { name: 'Internal note' }))
    const noteField = canvas.getByPlaceholderText('Add a note…')
    fireEvent.change(noteField, { target: { value: 'Half a thought' } })

    // Out of the manager's view and out of every role query — but still there,
    // still holding the words, because it was never torn down.
    await userEvent.click(canvas.getByRole('tab', { name: 'Public reply' }))
    await expect(noteField).not.toBeVisible()
    await expect(noteField).toHaveValue('Half a thought')
    await expect(canvas.queryByRole('textbox', { name: 'Add a note' })).toBeNull()

    await userEvent.click(canvas.getByRole('tab', { name: 'Internal note' }))
    await expect(canvas.getByRole('textbox', { name: 'Add a note' })).toHaveValue(
      'Half a thought',
    )
    // The form's own store agrees, so its submit is live again.
    await expect(canvas.getByRole('button', { name: 'Add note' })).toBeEnabled()
  },
}

// ── region 4's focus wire, and the two things fenced to the item ────────────

/**
 * The box the page's `r` / `n` shortcuts reach this pane through.
 *
 * They are bound on `window` by `InboxPageV2`, which is above the pane and
 * cannot see `mode`; the pane is below the page and cannot see the binding. So
 * the pane writes its "set the mode and take the caret" callback into a box
 * passed down, and calling `box.current(mode)` from a play function is exactly
 * what pressing the key does — the whole of it, not a stand-in for it.
 */
const editLockCaret: ComposerFocusBox = { current: null }
const selectionCaret: ComposerFocusBox = { current: null }

const EDITING_BAND = 'Editing a live reply · republishes to Google'

/**
 * The reply-edit lock, at the level that owns the state it protects.
 *
 * `reply-composer.tsx` refuses a mode switch while an edit is open, but it can
 * only refuse the ones that arrive through `onValueChange` — a click or an
 * arrow key on the segment. `focusComposer` writes `mode` directly, so an
 * unfenced `n` would go straight past that refusal: nothing visible happens
 * (the region's `resolveMode` still forces `reply` while the lock holds), and
 * then Cancel would drop the manager into the note form on a review they were
 * mid-edit on, with the edit closed and no sign of where their words went.
 *
 * Which is why the proof is the CANCEL, not the keypress. A refused `n` is
 * silent by design — the screen is identical either way — so the only
 * observable difference between fenced and unfenced is which surface the pane
 * lands on when the editor closes. The positive control first is what makes
 * that silence mean something: the same call with no edit open moves the mode
 * AND takes the caret, so the wire is demonstrably live before it is asked to
 * refuse.
 */
export const NoteShortcutIsRefusedDuringALiveEdit: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    composerFocusRef: editLockCaret,
    detailState: mkDetailState({
      detail: { ...reviewDetail, reply: publishedReply },
      notes,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const replyTab = canvas.getByRole('tab', { name: 'Public reply' })
    const noteTab = canvas.getByRole('tab', { name: 'Internal note' })

    // Positive control: with no edit open, `n` moves the mode and the caret.
    editLockCaret.current?.('note')
    await waitFor(() =>
      expect(canvas.getByRole('textbox', { name: 'Add a note' })).toHaveFocus(),
    )
    await expect(noteTab).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(replyTab)
    await expect(replyTab).toHaveAttribute('aria-selected', 'true')

    // Now open the reply editor from the thread's own message.
    await userEvent.click(canvas.getByRole('button', { name: 'Edit reply' }))
    const band = await canvas.findByText(EDITING_BAND)
    await expect(
      canvas.getByRole('textbox', { name: 'Edit published reply' }),
    ).toBeVisible()
    await expect(noteTab).toHaveAttribute('aria-disabled', 'true')
    await expect(noteTab).toHaveAttribute('aria-describedby', band.id)

    // `n` during the edit. Refused at the source, so the mode does not move.
    editLockCaret.current?.('note')
    // ...and the region refuses the click for the same reason.
    await userEvent.click(noteTab)
    await expect(replyTab).toHaveAttribute('aria-selected', 'true')
    await expect(noteTab).toHaveAttribute('aria-selected', 'false')

    // The payload: closing the editor lands back on the reply surface. If the
    // keypress had been honoured, `mode` would be `note` here and this is the
    // commit that would have shown it.
    await userEvent.click(canvas.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(canvas.queryByText(EDITING_BAND)).toBeNull())
    await expect(replyTab).toHaveAttribute('aria-selected', 'true')
    await expect(noteTab).toHaveAttribute('aria-selected', 'false')
    await expect(noteTab).not.toHaveAttribute('aria-disabled')
    await expect(canvas.getByPlaceholderText('Add a note…')).not.toBeVisible()
  },
}

/** A second review, so a change of selection is a real one. */
const nextReviewItem: InboxItem = makeInboxItem({
  id: 'rev-det-next',
  sourceType: 'review',
  status: 'open',
  rating: 5,
})

/**
 * Two selections in one mounted pane, which is the only way the per-item
 * fences are observable: `mode`, `caret` and `noteDraft` all outlive a change
 * of selection by design, so nothing about them can be seen from a story whose
 * `currentItem` never changes.
 */
function PaneAcrossTwoSelections(args: PaneProps) {
  const [selected, setSelected] = useState(0)
  const item = selected === 0 ? reviewItem : nextReviewItem
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setSelected(1)}>
        Open the next review
      </Button>
      <InboxDetailContent
        {...args}
        currentItem={item}
        detailState={{ ...args.detailState, detail: { ...reviewDetail, item } }}
      />
    </>
  )
}

const FIRST_DRAFT = 'Thank you for the kind words about the front desk.'
const FIRST_NOTE = 'Ring the guest about the spa booking'

/**
 * Nothing typed about one review reaches the next one — not the caret, not the
 * reply draft, not the note.
 *
 * All three are pane state that deliberately outlives a selection, and all
 * three needed a fence for a different reason:
 *
 *   * `caret` is a bumped counter, and both consumers' effects fire on mount
 *     whenever it is non-zero. Unfenced, one `r` and then a `j` down the list
 *     handed the caret to the NEXT item's reply box — so the keystrokes after
 *     it were typed into, and autosaved onto, a review nobody had opened.
 *   * the reply draft lives in `useReplyComposer`, below `ReplyEditor key=
 *     {currentItem.id}`, so the remount is what clears it.
 *   * `noteDraft` is hoisted above the composer, so the item id travels with
 *     the text and the form seeds from it only on a match.
 *
 * The caret half is what the extra button is here for: without the fence the
 * new item's box takes focus on mount, and `not.toHaveFocus()` is the
 * difference. The positive control immediately above it — the same request
 * honoured on the item it was made for — is what stops that assertion passing
 * for the trivial reason that the wire is dead.
 *
 * Autosave never runs in this story and that is not incidental: this review
 * has no property default and no stored reply language, so the draft's
 * language is to be DETECTED, and `updateDraft` schedules with
 * `eligible: false`. No timer, no save, no re-seed from a cache — what is
 * asserted is the remount alone.
 */
export const SelectingAnotherItemCarriesNothingOver: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    composerFocusRef: selectionCaret,
    detailState: mkDetailState({
      detail: reviewDetail,
      notes,
    }),
  },
  render: (args) => <PaneAcrossTwoSelections {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    // A note about the first review...
    await userEvent.click(canvas.getByRole('tab', { name: 'Internal note' }))
    fireEvent.change(canvas.getByRole('textbox', { name: 'Add a note' }), {
      target: { value: FIRST_NOTE },
    })
    // ...and a reply draft about it.
    await userEvent.click(canvas.getByRole('tab', { name: 'Public reply' }))
    const firstBox = canvas.getByRole('textbox', { name: 'Public reply' })
    fireEvent.change(firstBox, { target: { value: FIRST_DRAFT } })

    // The caret request, honoured on the item it was made for.
    selectionCaret.current?.('reply')
    await waitFor(() => expect(firstBox).toHaveFocus())

    await userEvent.click(canvas.getByRole('button', { name: 'Open the next review' }))

    // A different reply box, empty, and it does NOT steal the caret: the
    // standing request belongs to the review that made it.
    await waitFor(() =>
      expect(canvas.getByRole('textbox', { name: 'Public reply' })).toHaveValue(''),
    )
    const nextBox = canvas.getByRole('textbox', { name: 'Public reply' })
    await expect(nextBox).not.toBe(firstBox)
    await expect(nextBox).not.toHaveFocus()

    // And the note did not follow either — it would have been filed against
    // this review, fenced on this review's revision.
    await userEvent.click(canvas.getByRole('tab', { name: 'Internal note' }))
    await expect(canvas.getByRole('textbox', { name: 'Add a note' })).toHaveValue('')
    await expect(canvas.getByRole('button', { name: 'Add note' })).toBeDisabled()
  },
}

/** The same reply while it still waits for a manager's confirmation. */
const awaitingApprovalReply: NonNullable<InboxItemDetailResult['reply']> = {
  ...publishedReply,
  status: 'pending_approval',
  approvedBy: null,
  approvedAt: null,
  publishedAt: null,
  publicationState: null,
  publicationAttempts: 0,
  publicationCycle: 0,
  stateRevision: 2,
}

const REJECTION_REASON = 'Please name the colleague at the front desk.'

/** And after a colleague rejected it. */
const rejectedReply: NonNullable<InboxItemDetailResult['reply']> = {
  ...awaitingApprovalReply,
  status: 'rejected',
  rejectedBy: userId('99999999-9999-4999-8999-999999999999'),
  rejectionReason: REJECTION_REASON,
  stateRevision: 3,
}

/** What the reply commands answer a confirmation whose reply has moved on. */
const REPLY_MOVED_ON = 'Reply status changed concurrently'

/** What the pane is given at one moment: the open item, and its detail as read. */
type PaneRead = Readonly<{
  /** Printed above the pane, so a story can wait for this read to be rendered. */
  label: string
  item: InboxItem
  detail: InboxItemDetailResult
}>

/**
 * The story's own signal for "the pane is given its next read". Not the
 * window's `focus`, which is what makes the real detail query read again: a
 * click in a window that did not have the focus fires that too, and the story
 * decides when.
 */
const NEXT_READ_EVENT = 'inbox-detail-story:next-read'
const giveThePaneItsNextRead = () => window.dispatchEvent(new Event(NEXT_READ_EVENT))

/**
 * ONE mounted pane given a scripted sequence of reads: its detail read again,
 * or another item selected. The pane is not remounted for either, which is the
 * whole reason it has to hold and release by itself. The line above the pane
 * names the read that is rendered, because the pane must not show it while a
 * confirmation holds an earlier one.
 */
function PaneAcrossReads({
  reads,
  ...args
}: PaneProps & Readonly<{ reads: readonly [PaneRead, ...PaneRead[]] }>) {
  const [step, setStep] = useState(0)
  useEffect(() => {
    const next = () => setStep((current) => current + 1)
    window.addEventListener(NEXT_READ_EVENT, next)
    return () => window.removeEventListener(NEXT_READ_EVENT, next)
  }, [])
  const read = reads[Math.min(step, reads.length - 1)] ?? reads[0]
  return (
    <>
      <p>{read.label}</p>
      <InboxDetailContent
        {...args}
        currentItem={read.item}
        detailState={{ ...args.detailState, detail: read.detail }}
      />
      <Toaster />
    </>
  )
}

const WAITING_FOR_APPROVAL: PaneRead = {
  label: 'First read: the reply waits for approval',
  item: reviewItem,
  detail: { ...reviewDetail, reply: awaitingApprovalReply },
}

/** The colleague who rejected it deleted it: the whole thread message goes. */
const REPLY_DELETED: PaneRead = {
  label: 'Read again: the reply is gone',
  item: reviewItem,
  detail: reviewDetail,
}

const ANOTHER_ITEM: PaneRead = {
  label: 'Another review is open',
  item: nextReviewItem,
  detail: { ...reviewDetail, item: nextReviewItem },
}

const REPLY_REJECTED: PaneRead = {
  label: 'The first review again: the reply was rejected',
  item: reviewItem,
  detail: { ...reviewDetail, reply: rejectedReply },
}

const REPLY_REOPENED = {
  ...REPLY_REJECTED,
  label: 'Read again: the rejected reply is a draft',
  detail: { ...reviewDetail, reply: { ...rejectedReply, status: 'draft' as const } },
} satisfies PaneRead

const openPublishConfirmation = (canvasElement: HTMLElement): Promise<HTMLElement> =>
  openConfirmation(
    canvasElement,
    'Review & publish',
    /keeps it pending until google confirms/i,
  )

/**
 * A confirmation is drawn inside the reply it asks about, so the pane keeps
 * the reply it shows for as long as one is open (`use-reply-confirmation-hold.ts`).
 *
 * Here a colleague deletes the reply while Confirm & publish stands open. The
 * re-read is rendered and the dialog is still there, over the reply it was
 * opened on. Confirming is refused, and the refusal is said in the dialog,
 * once, with no toast. Only when the manager dismisses it does the pane show
 * what the read found: no reply, and the box to write one. Without the hold
 * the re-read unmounted the message with the dialog in it, and a refusal that
 * followed had nowhere to be read.
 */
export const AnOpenConfirmationHoldsThePaneItWasOpenedOn: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({ notes }),
  },
  render: (args) => (
    <PaneAcrossReads {...args} reads={[WAITING_FOR_APPROVAL, REPLY_DELETED]} />
  ),
  beforeEach: () => {
    // Sonner's store outlives a story: start with no toast showing.
    toast.dismiss()
    return scriptReplyCommand('approveReplyFn', async () => {
      throw new ServerFunctionError(
        'ReviewError',
        REPLY_MOVED_ON,
        'invalid_transition',
        400,
      )
    })
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(WAITING_FOR_APPROVAL.label)).toBeVisible()
    const dialog = await openPublishConfirmation(canvasElement)

    // The pane is given the re-read, and renders...
    giveThePaneItsNextRead()
    expect(await canvas.findByText(REPLY_DELETED.label)).toBeVisible()
    // ...under a dialog that is still open over the reply it was opened on.
    expect(dialog).toBeVisible()
    expect(canvas.getByText(awaitingApprovalReply.text)).toBeVisible()

    // The server refuses the reply the dialog names. Said in the dialog, once.
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm & publish' }),
    )
    expect(await within(dialog).findByText(REPLY_MOVED_ON)).toBeVisible()
    expect(dialog).toBeVisible()
    expect(within(document.body).getAllByText(REPLY_MOVED_ON)).toHaveLength(1)
    expect(document.querySelectorAll('[data-sonner-toast]')).toHaveLength(0)

    // Dismissed, the pane shows what the read found: no reply, and the box to
    // write one.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep reviewing' }))
    await waitFor(() =>
      expect(within(document.body).queryByRole('alertdialog')).toBeNull(),
    )
    await waitFor(() =>
      expect(canvas.queryByText(awaitingApprovalReply.text)).not.toBeInTheDocument(),
    )
    expect(canvas.getByRole('textbox', { name: 'Public reply' })).toHaveValue('')
  },
}

/**
 * The hold ends with its dialog, however the dialog ends. The browser's Back
 * button selects another item under an open confirmation, which takes the
 * dialog away without closing it, and the pane is not remounted. When the
 * manager comes back to the first review, the pane must show its reply as it
 * is now, not the copy a dialog that no longer exists was opened on: a reply
 * nobody can confirm any more, with a live Confirm & publish under it.
 */
export const AHoldDoesNotOutliveItsDialog: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    currentItem: reviewItem,
    detailFns,
    detailState: mkDetailState({ notes }),
  },
  render: (args) => (
    <PaneAcrossReads
      {...args}
      reads={[WAITING_FOR_APPROVAL, ANOTHER_ITEM, REPLY_REJECTED]}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await openPublishConfirmation(canvasElement)

    // Another review is selected under the open dialog. Its pane shows no
    // reply of the first one's, and the dialog went with the message.
    giveThePaneItsNextRead()
    expect(await canvas.findByText(ANOTHER_ITEM.label)).toBeVisible()
    await waitFor(() =>
      expect(within(document.body).queryByRole('alertdialog')).toBeNull(),
    )
    expect(canvas.queryByText(awaitingApprovalReply.text)).not.toBeInTheDocument()

    // Back on the first review: the reply as it is now.
    giveThePaneItsNextRead()
    expect(await canvas.findByText(REPLY_REJECTED.label)).toBeVisible()
    const message = within(await canvas.findByRole('article', { name: /^Reply from/ }))
    expect(message.getByText('Rejected')).toBeVisible()
    expect(message.getByText(REJECTION_REASON)).toBeVisible()
    expect(message.queryByRole('button', { name: 'Review & publish' })).toBeNull()
  },
}

/** The server's answer to the reopen, held until the play lets it go. */
let reopening = Promise.withResolvers<unknown>()
const reopenDraft = fn(() => reopening.promise)

/** On a phone a rejected reply has no reply control until its card opens one. */
export const RejectedReplyReopensFromItsCardOnAPhone: Story = {
  decorators: [withRole('PropertyManager')],
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  args: { currentItem: reviewItem, detailFns, detailState: mkDetailState({ notes }) },
  render: (args) => (
    <PaneAcrossReads {...args} reads={[REPLY_REJECTED, REPLY_REOPENED]} />
  ),
  beforeEach: () => {
    reopening = Promise.withResolvers<unknown>()
    reopenDraft.mockClear()
    return scriptReplyCommand('draftReplyFn', reopenDraft)
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Add a note…' })).toBeVisible()
    expect(canvas.queryByRole('tab', { name: 'Public reply' })).toBeNull()
    expect(canvas.queryByRole('button', { name: 'Reply…' })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Edit & resubmit' }))
    await waitFor(() => expect(reopenDraft).toHaveBeenCalled())
    // The note must not open in the reply's place while the answer is on its way.
    expect(canvas.queryByRole('textbox', { name: 'Add a note' })).toBeNull()
    giveThePaneItsNextRead()
    reopening.resolve(REPLY_REOPENED.detail.reply)
    await expect(
      await canvas.findByRole('textbox', { name: 'Public reply' }),
    ).toBeVisible()
  },
}
