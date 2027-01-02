// The desktop detail panel and, for phone recovery, the mobile detail sheet.
// Use a static InboxDetailState for individual states and real detail queries
// for interruptions, retries and writes.
import type { Meta, StoryObj } from '@storybook/react'
import { onlineManager, type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { InboxDetailPanel as BareInboxDetailPanel } from '#/contexts/reputation/inbox/ui/inbox-detail-panel'
import { InboxDetailSheet as BareInboxDetailSheet } from './inbox-detail-sheet'
import {
  autosaveDuringRefresh,
  interruptedReply,
  refusedSubmission,
  suggestionDuringRefresh,
  type InterruptedDraft,
} from './inbox-detail-panel.stories.play'
import { resubmitAfterFailure } from './inbox-reply-resubmit.stories.play'
import { withInboxDetailPaneEnv } from '#/contexts/reputation/inbox/ui/inbox-detail-pane-story'
import { makeInboxItem } from '../../../../../.storybook/in-memory/inbox-container'
import { mockServerFn } from '../../../../../.storybook/mocks/mock-action'
import * as draftStream from '../../../../../.storybook/stubs/ai-reply-suggestion-stream'
import { scriptReplyCommand } from '../../../../../.storybook/stubs/review-reply-server'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { inboxKeys } from '#/shared/queries/query-keys'
import { useInboxDetailQueries } from './use-inbox-detail-queries'
import { inboxCachePolicy } from './page/inbox-cache-policy'
import { useSelectedItemDeparture } from './page/inbox-state-helpers'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import type { Action } from '#/components/hooks/use-action'
import type { InboxDetailState } from './use-inbox-detail'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { pendingReplyFixture } from '../../replies/ui/composer/reply-editor.stories.play'
import {
  editorRead,
  savedReply,
  scope,
} from '../../replies/ui/composer/reviewed-editor-fixtures'

// Mirrors the server fns' { data } payloads (same as the detail-content
// stories): updateStatus takes a status, escalate/resolveEscalation take only
// the id. Output is InboxItem, matching the use-case returns.
type StatusInput = {
  data: {
    inboxItemId: string
    status: 'open' | 'closed'
    expectedCommandRevision: number
  }
}
type IdInput = { data: { inboxItemId: string; expectedCommandRevision: number } }
type AssignInput = {
  data: {
    inboxItemId: string
    assignedToUserId: string | null
    expectedCommandRevision: number
  }
}

function makeStatusAction(
  overrides: { isPending?: boolean; error?: unknown; isSuccess?: boolean } = {},
): Action<StatusInput, InboxItem> {
  const impl = async (_input: StatusInput): Promise<InboxItem> => item
  return Object.assign(impl, {
    isPending: overrides.isPending ?? false,
    error: overrides.error ?? null,
    isSuccess: overrides.isSuccess ?? false,
    data: null,
  })
}

function makeIdAction(
  overrides: { isPending?: boolean; error?: unknown; isSuccess?: boolean } = {},
): Action<IdInput, InboxItem> {
  const impl = async (_input: IdInput): Promise<InboxItem> => item
  return Object.assign(impl, {
    isPending: overrides.isPending ?? false,
    error: overrides.error ?? null,
    isSuccess: overrides.isSuccess ?? false,
    data: null,
  })
}

function makeAssignAction(
  overrides: { isPending?: boolean; error?: unknown; isSuccess?: boolean } = {},
): Action<AssignInput, InboxItem> {
  const impl = async (_input: AssignInput): Promise<InboxItem> => item
  return Object.assign(impl, {
    isPending: overrides.isPending ?? false,
    error: overrides.error ?? null,
    isSuccess: overrides.isSuccess ?? false,
    data: null,
  })
}

const unusedFeedbackAction = Object.assign(
  async () => {
    throw new Error('Story action only')
  },
  { isPending: false, error: null, isSuccess: false, data: null },
)

const detailFns = {
  // Never invoked in these stories: detailState is mocked, so the only caller
  // (the revision-conflict retry) cannot run.
  getInboxItemDetail: mockServerFn(async () => {
    throw new Error('Story action only')
  }) as unknown as InboxServerFns['getInboxItemDetail'],
  addInboxNote: mockServerFn(async () => ({
    ok: true,
  })) as unknown as InboxServerFns['addInboxNote'],
  getInboxItemHistory: mockServerFn(async () => ({
    inboxItemId: item.id,
    entries: [],
    truncated: false,
  })) as unknown as InboxServerFns['getInboxItemHistory'],
}

const item = makeInboxItem({
  id: 'rev-panel',
  sourceType: 'review',
  status: 'open',
  rating: 4,
})

const VIEWER_ID = 'user-panel-viewer'
const assignmentOptions = [
  { userId: 'user-grace', name: 'Grace Hopper' },
  { userId: 'user-ada', name: 'Ada Lovelace' },
]

// Faithful InboxDetailState (the useInboxDetail return shape) —
// every key the hook returns, no dead keys, no casts.
function makeDetailState(overrides: Partial<InboxDetailState> = {}): InboxDetailState {
  return {
    detail: null,
    notes: [],
    notesUnavailable: false,
    isLoading: false,
    currentItem: item,
    updateStatus: makeStatusAction(),
    escalate: makeIdAction(),
    resolveEscalation: makeIdAction(),
    assign: makeAssignAction(),
    setPriority: makeIdAction(),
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

const InboxDetailPanel = withInboxDetailPaneEnv(BareInboxDetailPanel)
const InboxDetailSheet = withInboxDetailPaneEnv(BareInboxDetailSheet)

const meta: Meta<typeof InboxDetailPanel> = {
  title: 'Inbox/Detail Panel',
  component: InboxDetailPanel,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    viewport: { defaultViewport: 'desktopManager' },
  },
}
export default meta
type Story = StoryObj<typeof InboxDetailPanel>

const panelDetail: InboxItemDetailResult = {
  item,
  reviewText: 'Great location and very clean rooms.',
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

const headerOf = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('button', { name: 'Close detail' }).closest('header')

// Populated review — renders InboxDetailContent (PM grants reply.manage).
export const Populated: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    selectedItem: item,
    showPropertyName: false,
    detailState: makeDetailState({
      detail: panelDetail,
      notes: [],
      notesUnavailable: false,
    }),
    onClose: () => {},
    detailFns,
    currentUser: { id: VIEWER_ID },
    assignmentOptions,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(headerOf(canvasElement)).toHaveTextContent(/^Google review$/)
    await userEvent.click(canvas.getByRole('button', { name: 'Assignment: Unassigned' }))
    const body = within(document.body)
    const first = await body.findByRole('menuitem', { name: 'Assign to me' })
    await waitFor(() => expect(first).toBeVisible())
    // The directory arrived intact, not as the empty default.
    await expect(body.getByRole('menuitem', { name: 'Grace Hopper' })).toBeVisible()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body.queryByRole('menuitem')).toBeNull())
  },
}

/** With several properties on screen the header also says which one this is. */
export const HeaderNamesTheProperty: Story = {
  ...Populated,
  args: { ...Populated.args, showPropertyName: true },
  play: async ({ canvasElement }) => {
    await expect(headerOf(canvasElement)).toHaveTextContent(/^Google review· Acme Hotel$/)
  },
}

const publishedAt = new Date('2026-09-11T09:05:00Z')
const replacement = pendingReplyFixture(
  {
    reply: 'reply-1',
    review: item.sourceId,
    organization: item.organizationId,
    author: VIEWER_ID,
  },
  'I am sorry about the noise. We have moved the delivery time.',
  new Date('2026-09-12T10:00:00Z'),
  { status: 'draft', submittedAt: null, publicationCycle: 2 },
)
const publicAnswer = 'Thank you for staying with us.'
const liveGoogleReply = {
  kind: 'google_observation',
  id: 'public-answer',
  reviewId: replacement.reviewId,
  organizationId: replacement.organizationId,
  status: 'published',
  source: 'google_sync',
  text: publicAnswer,
  publishedAt,
  updatedAt: publishedAt,
} as const

export const ReturnedEditKeepsThePublicReplyVisible: Story = {
  decorators: [withRole('PropertyManager')],
  args: {
    ...Populated.args,
    detailState: makeDetailState({
      detail: {
        ...panelDetail,
        reviewText: 'Great location but the morning delivery woke us up.',
        reply: { ...replacement, liveGoogleReply },
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText('Live on Google')).toBeVisible()
    expect(canvas.getByText(publicAnswer)).toBeVisible()
    expect(await canvas.findByRole('textbox', { name: 'Public reply' })).toHaveValue(
      replacement.text,
    )
    expect(canvas.queryByRole('button', { name: 'Edit reply' })).toBeNull()
  },
}

function PanelWithReads({
  review,
  reads,
  onClient,
  phone = false,
}: {
  phone?: boolean
  review: InboxItem
  reads: typeof detailFns & Pick<InboxServerFns, 'getInboxNotes'>
  onClient?: (client: QueryClient) => void
}) {
  const client = useQueryClient()
  useEffect(() => {
    onClient?.(client)
  }, [client, onClient])
  const queries = useInboxDetailQueries(reads, review.id, true, review)
  const detailState = makeDetailState({
    ...queries,
    onReplyMutated: (change) => inboxCachePolicy.onReplyChanged(client, change),
  })
  return phone ? (
    <InboxDetailSheet
      open
      item={review}
      showPropertyName={false}
      detailFns={reads}
      onOpenChange={() => {}}
      detailState={detailState}
    />
  ) : (
    <InboxDetailPanel
      selectedItem={review}
      showPropertyName={false}
      detailFns={reads}
      onClose={() => {}}
      detailState={detailState}
    />
  )
}

// A failed refresh can offer a copy of the user's own draft. A refusal
// must leave no text field, and neither case may enable the reply editor.
function expectDraftDuringRetry(canvas: ReturnType<typeof within>, text?: string) {
  const field = canvas.queryByRole('textbox')
  if (!text) {
    expect(field).toBeNull()
    return
  }
  expect(field).toHaveAccessibleName('Unsaved internal note')
  expect(field).toHaveAttribute('readonly')
  expect(field).toHaveValue(text)
}

function deleteFailedEdit(reviewed: boolean, failure?: 503 | 403): Story {
  const failed = savedReply({
    status: 'publish_failed',
    text: replacement.text,
    publicationCycle: 2,
    publicationState: 'terminal',
    publicationLastErrorClass: 'terminal_rejection',
  })
  const empty = savedReply({
    stateRevision: failed.stateRevision + 1,
    text: '',
    publicationCycle: 2,
    publicationState: 'cancelled',
    replyLanguageTag: null,
  })
  const review = {
    ...item,
    sourceId: scope.reviewId,
    propertyId: scope.propertyId,
    organizationId: failed.organizationId,
  }
  function detail(row: typeof failed): InboxItemDetailResult {
    const editor = editorRead(row)
    const action =
      row === failed && editor.action
        ? { ...editor.action, decision: { kind: 'retry' } as const }
        : editor.action
    return {
      ...panelDetail,
      item: review,
      reply: {
        ...row,
        liveGoogleReply: {
          ...liveGoogleReply,
          reviewId: row.reviewId,
          organizationId: row.organizationId,
        },
      },
      ...(reviewed && {
        replyInputVersion: scope.replyInputVersion,
        replyEditor: { ...editor, action },
      }),
    }
  }
  let current = failed
  let interrupted = false
  let releaseNotes: () => void
  const reads = {
    ...detailFns,
    getInboxItemDetail: mockServerFn(async () => {
      if (interrupted && failure) {
        throw new ServerFunctionError(
          'InboxError',
          'Detail unavailable',
          failure === 403 ? 'forbidden' : 'offline',
          failure,
        )
      }
      return detail(current)
    }) as unknown as InboxServerFns['getInboxItemDetail'],
    getInboxNotes: mockServerFn(async () => {
      if (failure === 503) {
        if (current === failed) throw new Error('Notes unavailable')
        await new Promise<void>((resolve) => {
          releaseNotes = resolve
        })
      }
      return []
    }) as unknown as InboxServerFns['getInboxNotes'],
  }
  return {
    decorators: [withRole('PropertyManager')],
    beforeEach: () => {
      current = failed
      interrupted = false
      const reset = scriptReplyCommand('deleteReplyFn', async () => {
        current = empty
        interrupted = true
        return { restarted: { id: empty.id, stateRevision: empty.stateRevision } }
      })
      return () => {
        reset()
        toast.dismiss()
      }
    },
    render: () => <PanelWithReads review={review} reads={reads} />,
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      expect(await canvas.findByText(failed.text)).toBeVisible()
      const note = 'Ask the night manager'
      if (failure) {
        await userEvent.click(canvas.getByRole('tab', { name: 'Internal note' }))
        await userEvent.type(canvas.getByRole('textbox', { name: 'Add a note' }), note)
      }
      await userEvent.click(canvas.getByRole('button', { name: 'Delete reply' }))
      if (failure) {
        const retry = await canvas.findByRole('button', { name: 'Try again' })
        expect(canvas.queryByText(publicAnswer)).toBeNull()
        expectDraftDuringRetry(canvas, failure === 503 ? note : undefined)
        expect(canvas.queryByRole('button', { name: 'Delete reply' })).toBeNull()
        interrupted = false
        await userEvent.click(retry)
        if (failure === 503) {
          // Detail has recovered, but notes have no cached data and are still loading.
          const pending = await canvas.findByRole('region', { name: 'Conversation' })
          expect(pending).toHaveAttribute('aria-busy', 'true')
          releaseNotes()
        }
        const notes = await canvas.findByRole('tab', { name: 'Internal note' })
        if (failure === 503) expect(notes).toHaveAttribute('aria-selected', 'true')
        else await userEvent.click(notes)
        expect(canvas.getByRole('textbox', { name: 'Add a note' })).toHaveValue(
          failure === 503 ? note : '',
        )
        await userEvent.click(canvas.getByRole('tab', { name: 'Public reply' }))
      }
      const field = await canvas.findByRole('textbox', { name: 'Public reply' })
      expect(field).toBeEnabled()
      expect(field).not.toHaveAttribute('readonly')
      expect(field).toHaveValue('')
      expect(canvas.getByText(publicAnswer)).toBeVisible()
      expect(canvas.getByText('Live on Google')).toBeVisible()
      expect(canvas.queryByText(failed.text)).toBeNull()
    },
  }
}

export const DeleteFailedEdit = deleteFailedEdit(false)
export const DeleteFailedReviewedEdit = deleteFailedEdit(true)
export const RetryAfterDeleteKeepsTheNote = deleteFailedEdit(false, 503)
export const RetryAfterReviewedDeleteKeepsTheNote = deleteFailedEdit(true, 503)
export const RefusalAfterDeleteClearsTheNote = deleteFailedEdit(false, 403)
export const RefusalAfterReviewedDeleteClearsTheNote = deleteFailedEdit(true, 403)

function checkGoogleAgain(
  previouslyLive: boolean,
  outcome: 'different_reply_on_google' | 'not_on_google',
  offline = false,
): Story {
  const failed = savedReply({
    status: 'publish_failed',
    text: replacement.text,
    publicationCycle: previouslyLive ? 2 : 1,
    publicationState: 'ambiguous',
    publicationLastErrorClass: 'ambiguous',
    publicationAttempts: 1,
  })
  const review = {
    ...item,
    sourceId: failed.reviewId,
    propertyId: scope.propertyId,
    organizationId: failed.organizationId,
  }
  const live = {
    ...liveGoogleReply,
    reviewId: failed.reviewId,
    organizationId: failed.organizationId,
  }
  const fresh = { ...live, text: 'Someone else answered on Google.' }
  const different = outcome === 'different_reply_on_google'
  let checked = false
  let interrupted = false
  const reads = {
    ...detailFns,
    getInboxItemDetail: mockServerFn(async () => {
      if (interrupted)
        throw new ServerFunctionError('InboxError', 'Unavailable', 'offline', 503)
      const previous = previouslyLive ? { ...failed, liveGoogleReply: live } : failed
      return {
        ...panelDetail,
        item: review,
        reply: checked ? (different ? fresh : failed) : previous,
      }
    }) as unknown as InboxServerFns['getInboxItemDetail'],
    getInboxNotes: mockServerFn(
      async () => [],
    ) as unknown as InboxServerFns['getInboxNotes'],
  }
  function MovedFromWaiting() {
    // The automatic checks have ended and the row no longer appears in Waiting.
    const departure = useSelectedItemDeparture(useQueryClient(), 'waiting', review.id, 0)
    if (checked && departure === 'close') return null
    return <PanelWithReads review={review} reads={reads} />
  }
  return {
    decorators: [withRole('PropertyManager')],
    beforeEach: () => {
      checked = false
      interrupted = false
      const reset = scriptReplyCommand('checkReplyPublicationFn', async () => {
        checked = true
        if (offline) onlineManager.setOnline(false)
        interrupted = !offline
        return {
          reply: different
            ? { ...failed, status: 'draft', publicationState: 'cancelled' }
            : failed,
          outcome,
          checkedAt: publishedAt,
          nextAutomaticCheckAt: null,
        }
      })
      return () => {
        if (offline) onlineManager.setOnline(true)
        reset()
        toast.dismiss()
      }
    },
    render: () => <MovedFromWaiting />,
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const note = 'Ask the night manager'
      await userEvent.click(await canvas.findByRole('tab', { name: 'Internal note' }))
      await userEvent.type(canvas.getByRole('textbox', { name: 'Add a note' }), note)
      await userEvent.click(canvas.getByRole('button', { name: 'Check Google again' }))
      const retry = await canvas.findByRole('button', { name: 'Try again' })
      expectDraftDuringRetry(canvas, note)
      expect(canvas.queryByText(publicAnswer)).toBeNull()
      expect(canvas.queryByText(failed.text)).toBeNull()
      interrupted = false
      if (offline) onlineManager.setOnline(true)
      else await userEvent.click(retry)
      expect(await canvas.findByText(different ? fresh.text : failed.text)).toBeVisible()
      expect(canvas.queryByRole('textbox', { name: 'Public reply' })).toBeNull()
      expect(canvas.queryByText(publicAnswer)).toBeNull()
      await userEvent.click(canvas.getByRole('tab', { name: 'Internal note' }))
      expect(canvas.getByRole('textbox', { name: 'Add a note' })).toHaveValue(note)
    },
  }
}

export const OfflineAfterGoogleCheck = checkGoogleAgain(
  true,
  'different_reply_on_google',
  true,
)
export const FirstReplyReplacedOnGoogle = checkGoogleAgain(
  false,
  'different_reply_on_google',
)
export const EditedReplyReplacedOnGoogle = checkGoogleAgain(
  true,
  'different_reply_on_google',
)
export const RetryGoogleCheckKeepsTheNote = checkGoogleAgain(true, 'not_on_google')

function failedBackgroundRefresh(feedback: boolean, failure: 503 | 403 = 503): Story {
  const review = feedback
    ? makeInboxItem({ id: 'feedback', sourceType: 'feedback', status: 'open' })
    : { ...item, status: 'closed' as const }
  let client: QueryClient
  let fail = false
  const reads = {
    ...detailFns,
    getInboxItemDetail: mockServerFn(async () => {
      if (fail)
        throw new ServerFunctionError(
          'InboxError',
          'Unavailable',
          failure === 403 ? 'forbidden' : 'offline',
          failure,
        )
      if (feedback)
        return {
          ...panelDetail,
          item: review,
          reviewRating: null,
          reviewText: null,
          feedbackComment: 'I appreciated the extra pillow.',
        }
      return {
        ...panelDetail,
        item: review,
        reply: liveGoogleReply,
        replyEditor: { status: 'unavailable' },
      }
    }) as unknown as InboxServerFns['getInboxItemDetail'],
    getInboxNotes: mockServerFn(
      async () => [],
    ) as unknown as InboxServerFns['getInboxNotes'],
  }

  return {
    decorators: [withRole('PropertyManager')],
    beforeEach: () => {
      fail = false
    },
    render: () => (
      <PanelWithReads
        review={review}
        reads={reads}
        onClient={(queryClient) => {
          client = queryClient
        }}
      />
    ),
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      if (!feedback) {
        expect(await canvas.findByText(publicAnswer)).toBeVisible()
        await userEvent.click(canvas.getByRole('tab', { name: 'Internal note' }))
      }
      const note = await canvas.findByRole('textbox', { name: 'Add a note' })
      await userEvent.type(note, 'Ask the night')
      fail = true
      const queryKey = inboxKeys.detail(review.id)
      await client.invalidateQueries({ queryKey, exact: true })
      expect(client.getQueryState(queryKey)?.status).toBe('error')
      if (feedback) {
        const retry = await canvas.findByRole('button', { name: 'Try again' })
        expectDraftDuringRetry(canvas, failure === 503 ? 'Ask the night' : undefined)
        fail = false
        await userEvent.click(retry)
        expect(await canvas.findByRole('textbox', { name: 'Add a note' })).toHaveValue(
          failure === 503 ? 'Ask the night' : '',
        )
        return
      }
      await userEvent.type(note, ' manager')
      expect(canvas.getByRole('textbox', { name: 'Add a note' })).toHaveValue(
        'Ask the night manager',
      )
      expect(canvas.getByText(publicAnswer)).toBeVisible()
      expect(canvas.queryByRole('button', { name: 'Try again' })).toBeNull()
    },
  }
}

function interruptedDraft(
  scenario: InterruptedDraft | ReturnType<typeof interruptedReply>,
  phone = scenario === 'phone',
): Story {
  let client: QueryClient
  const draft =
    typeof scenario === 'string'
      ? interruptedReply(scenario, replacement, scriptReplyCommand)
      : scenario
  const reads = {
    ...detailFns,
    getInboxItemDetail: mockServerFn(async () => ({
      ...panelDetail,
      propertyDefaultReplyLanguage: 'en-Latn',
      reviewReplyLanguage: draft.reviewLanguage,
      reply: await draft.readReply(),
    })) as unknown as InboxServerFns['getInboxItemDetail'],
    getInboxNotes: mockServerFn(
      async () => [],
    ) as unknown as InboxServerFns['getInboxNotes'],
  }

  return {
    decorators: [withRole('PropertyManager')],
    ...(phone && { parameters: { viewport: { defaultViewport: 'mobileStaff' } } }),
    beforeEach: draft.beforeEach,
    render: () => (
      <PanelWithReads
        review={item}
        reads={reads}
        phone={phone}
        onClient={(queryClient) => {
          client = queryClient
        }}
      />
    ),
    play: ({ canvasElement }) =>
      draft.play(phone ? document.body : canvasElement, () =>
        client.invalidateQueries({ queryKey: inboxKeys.detail(item.id), exact: true }),
      ),
  }
}

export const RefusedSubmitOpensTheLatestDraft = interruptedDraft(
  refusedSubmission(replacement, scriptReplyCommand),
)
export const RefusedSubmitAfterRevisionOnlyChange = interruptedDraft(
  refusedSubmission(replacement, scriptReplyCommand, 'sameWords'),
)
export const RefusedSubmitAfterOwnEdit = interruptedDraft(
  refusedSubmission(replacement, scriptReplyCommand, 'edited'),
)
export const RefusedSubmitAfterDraftDeletion = interruptedDraft(
  refusedSubmission(replacement, scriptReplyCommand, 'deleted'),
)
export const RefusedSubmitWaitsForTheLatestRead = interruptedDraft(
  refusedSubmission(replacement, scriptReplyCommand, 'slow'),
)
export const PhoneResubmitAfterRetry = interruptedDraft(
  resubmitAfterFailure(replacement, scriptReplyCommand, 'retry'),
  true,
)
export const ResubmitAfterLostResponse = interruptedDraft(
  resubmitAfterFailure(replacement, scriptReplyCommand, 'lostResponse'),
)
export const RetryAfterUseDraftKeepsTheTemplate = interruptedDraft(
  suggestionDuringRefresh('template', replacement, scriptReplyCommand, draftStream),
)
export const RefusedAiAdoptionKeepsTheOriginalWords = interruptedDraft(
  suggestionDuringRefresh('refusedAi', replacement, scriptReplyCommand, draftStream),
)
export const StaleRetryAfterTwoAutosaves = interruptedDraft(
  autosaveDuringRefresh('older', replacement, scriptReplyCommand),
)
export const LanguagePickAfterInterruptedDebounce = interruptedDraft(
  autosaveDuringRefresh('debounce', replacement, scriptReplyCommand),
)
export const LanguagePickAfterInterruptedQueue = interruptedDraft(
  autosaveDuringRefresh('queued', replacement, scriptReplyCommand),
)
export const FreshReplyAfterRetry = interruptedDraft('clean')
export const SaveFailsWhileDetailIsUnavailable = interruptedDraft('late')
export const PhoneRetryReopensTheUnsentReply = interruptedDraft('phone')
export const RetryReturnsToTheReplyAndKeepsTheNote = interruptedDraft('note')
export const LateSaveConfirmsTheNextEditRevision = interruptedDraft('lateSuccess')
export const LateSaveKeepsTheChosenLanguage = interruptedDraft('language')
export const LateFailureRetriesInTheChosenLanguage = interruptedDraft('languageFailure')
export const EarlierAutosaveDuringOutageKeepsTheNewerEdit =
  interruptedDraft('duringOutage')
export const ConfirmedDraftAfterRetry = interruptedDraft('confirmed')
export const OlderRetryReadAfterSave = interruptedDraft('olderRead')
export const LanguageChangeDuringSave = interruptedDraft('switchLanguage')
export const NewEditWinsOverDelayedTeardown = interruptedDraft('lateTeardown')
export const UndoBeforeRetryPreservesTheSaveQueue = interruptedDraft('undo')
export const NewerDraftBeforeInterruption = interruptedDraft('refreshed')
export const NewerDraftAfterRetry = interruptedDraft('conflict')
export const RefusalRetiresUnsentReply = interruptedDraft('refused')

export const AnsweredReviewSurvivesFailedRefresh = failedBackgroundRefresh(false)
export const FeedbackRetryKeepsTheNote = failedBackgroundRefresh(true)
export const FeedbackRefusalClearsTheNote = failedBackgroundRefresh(true, 403)

// detailState.isLoading → the toolbar row, the conversation and the composer dock
// as placeholders, so the pane keeps its three regions while it loads.
export const Loading: Story = {
  args: {
    selectedItem: item,
    detailState: makeDetailState({ isLoading: true, currentItem: null, detail: null }),
    onClose: () => {},
    detailFns,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('region', { name: 'Conversation' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    // The conversation sits between the toolbar row above it and the dock below.
    const pane = canvasElement.querySelector('[aria-busy="true"]')!.parentElement!
    expect(pane.children).toHaveLength(4)
    expect(canvas.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}

// detailState.error → region error + Try again (calls refetch).
export const ErrorState: Story = {
  args: {
    selectedItem: item,
    detailState: makeDetailState({
      error: 'This item couldn’t be loaded.',
      currentItem: item,
      detail: null,
    }),
    onClose: () => {},
    detailFns,
  },
}
