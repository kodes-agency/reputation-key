import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  actionErrorMessage,
  useActionMutation,
} from '#/components/hooks/use-action-mutation'
import type { Action } from '#/components/hooks/use-action'
import { HTTP_STATUS } from '#/shared/http/status'
import { isServerFunctionError } from '#/shared/auth/server-function-error'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  inboxCachePolicy,
  patchCachedDetail,
  type InboxReplyCacheChange,
} from '#/contexts/reputation/inbox/ui/page/inbox-cache-policy'
import { useReplyPublicationChangeDetection } from '#/contexts/reputation/replies/ui/use-reply-publication-change'
import { useInboxDetailQueries } from '#/contexts/reputation/inbox/ui/use-inbox-detail-queries'
import {
  createInboxItemStatusObserver,
  type InboxItemStatusObserver,
} from '#/contexts/reputation/inbox/ui/inbox-item-status-observer'
import { useFeedbackHandlingMutations } from '#/contexts/reputation/inbox/ui/use-feedback-handling-mutations'
import {
  useGoogleReviewCheck,
  type GoogleReviewCheck,
} from '#/contexts/reputation/inbox/ui/use-google-review-check'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxPriorityMenuBox } from '#/contexts/reputation/inbox/ui/inbox-case-toolbar-props'
import { isInboxRevisionConflictResult } from '#/contexts/reputation/inbox/contracts'
import type {
  InboxItem,
  FeedbackHandlingCommandResult,
  InboxItemDetailResult,
  InboxNoteView,
  InboxRevisionConflictResult,
} from '#/contexts/reputation/public-api'

type RevisionedCommandInput = Readonly<{
  data: Readonly<{ expectedCommandRevision: number }>
}>

type SuccessfulCommandResult<T> = Exclude<Awaited<T>, InboxRevisionConflictResult>

function applyRevisionConflict(
  qc: QueryClient,
  id: string,
  conflict: InboxRevisionConflictResult,
): void {
  patchCachedDetail(qc, id, (current) =>
    current
      ? {
          ...current,
          item: {
            ...current.item,
            commandRevision: conflict.currentCommandRevision,
            status: conflict.currentStatus,
          },
        }
      : current,
  )
}

/**
 * Runs a revision-fenced command against the authoritative revision returned
 * by the command store. A second conflict is surfaced; this never polls or
 * retries more than once.
 *
 * The second conflict is thrown as the 4xx refusal it is: the `_tag` and the
 * 409 the server maps `revision_conflict` to (`inboxErrorStatus`,
 * `inbox-shared.ts`) are the shape `actionErrorMessage` shows verbatim, so the
 * escalate / resolve / assign toast says this sentence rather than the generic
 * failure, and `isExpectedRefusal` keeps it out of Sentry. `retried` still
 * rides on it, so the error remains an `InboxRevisionConflictResult` too.
 */
export function withFreshCommandRevision<TInput extends RevisionedCommandInput, TResult>(
  qc: QueryClient,
  id: string,
  command: (input: TInput) => Promise<TResult>,
): (input: TInput) => Promise<SuccessfulCommandResult<TResult>> {
  return async (input) => {
    const result = await command(input)
    if (!isInboxRevisionConflictResult(result)) {
      return result as SuccessfulCommandResult<TResult>
    }

    applyRevisionConflict(qc, id, result)
    const retryInput = {
      ...input,
      data: {
        ...input.data,
        expectedCommandRevision: result.currentCommandRevision,
      },
    } as TInput
    const retried = await command(retryInput)
    if (!isInboxRevisionConflictResult(retried)) {
      return retried as SuccessfulCommandResult<TResult>
    }

    applyRevisionConflict(qc, id, retried)
    throw Object.assign(
      new Error('This item changed again while you were working. Please try again.'),
      retried,
      { _tag: 'InboxError', status: HTTP_STATUS.CONFLICT },
    )
  }
}

export type UseInboxDetailOptions = Readonly<{
  finding?: boolean
  autoMarkRead?: boolean
  selectedItemId?: string
  onItemStatusChanged?: (updated: InboxItem) => void
}>

export type InboxDetailState = Readonly<{
  detail: InboxItemDetailResult | null
  refetch: () => void
  /** `refetch` is reading after a failure; the error block stays, its button busy. */
  retrying: boolean
  pausedReply?: InboxItemDetailResult | null
  keepNoteOnRetry?: boolean
  canCopyNote?: boolean
  notes: ReadonlyArray<InboxNoteView>
  /**
   * The notes read failed, as opposed to returning none.
   *
   * `notes` is `data ?? []` either way, so without this flag a failed read is
   * indistinguishable from a case nobody has written on — the thread renders a
   * complete-looking ledger with a colleague's note missing from it, and the
   * manager files a duplicate onto it. The pane already tells this truth about
   * Handling History (`inbox-thread.tsx`); notes are held to the same standard.
   */
  notesUnavailable: boolean
  notesRefresh?: 'failed' | 'reading'
  isLoading: boolean
  currentItem: InboxItem | null
  updateStatus: Action<Parameters<InboxServerFns['updateInboxStatus']>[0], InboxItem>
  escalate: Action<Parameters<InboxServerFns['escalateInboxItem']>[0], InboxItem>
  resolveEscalation: Action<Parameters<InboxServerFns['resolveEscalation']>[0], InboxItem>
  assign: Action<Parameters<InboxServerFns['assignInboxItem']>[0], InboxItem>
  /** Sets or clears the manager priority (ADR 0071). */
  setPriority: Action<Parameters<InboxServerFns['setInboxItemPriority']>[0], InboxItem>
  /** Where the Priority menu keeps its opener for the `p` shortcut. */
  priorityMenu?: InboxPriorityMenuBox
  markFeedbackHandled: Action<
    Parameters<InboxServerFns['markFeedbackHandled']>[0],
    FeedbackHandlingCommandResult
  >
  correctFeedbackHandlingOutcome: Action<
    Parameters<InboxServerFns['correctFeedbackHandlingOutcome']>[0],
    FeedbackHandlingCommandResult
  >
  onReplyMutated: (change: InboxReplyCacheChange) => void
  /**
   * "Check on Google" for the open review, and the check on return from "Open on
   * Google". Optional so a pane built without a Google (a story, a test) simply
   * offers neither.
   */
  googleCheck?: GoogleReviewCheck
  error: string | null
  lastMarkedId: string | null
}>

function useInboxAutoCloseDetection(
  qc: QueryClient,
  id: string,
  polledStatus: string | undefined,
  observer: InboxItemStatusObserver,
): void {
  useEffect(() => {
    if (id && observer.observe({ itemId: id, status: polledStatus })) {
      inboxCachePolicy.onItemFolderChanged(qc, id)
    }
  }, [id, observer, polledStatus, qc])
}

/**
 * The item commands sharing one success handler (policy + list sync). Assign
 * belongs here despite leaving the status untouched: it returns the same
 * authoritative snapshot, so it needs the same fence, cache write and list sync.
 */
function useInboxStatusMutations(
  inboxFns: Pick<
    InboxServerFns,
    | 'updateInboxStatus'
    | 'escalateInboxItem'
    | 'resolveEscalation'
    | 'assignInboxItem'
    | 'setInboxItemPriority'
  >,
  id: string,
  qc: QueryClient,
  statusObserver: InboxItemStatusObserver,
  onItemStatusChanged?: (updated: InboxItem) => void,
) {
  const handleStatusChanged = useCallback(
    (updated: InboxItem) => {
      statusObserver.accept({ itemId: updated.id, status: updated.status })
      inboxCachePolicy.onItemStatusChanged(qc, updated)
      onItemStatusChanged?.(updated)
    },
    [qc, statusObserver, onItemStatusChanged],
  )
  const updateStatus = useActionMutation(
    withFreshCommandRevision(qc, id, inboxFns.updateInboxStatus),
    {
      successMessage: 'Status updated',
      // No `errorMessage`: this command's caller in the pane is
      // `InboxReopenDialog`, which catches the refusal and shows the server's
      // own reason in its `FormErrorBanner`. A toast here would report one
      // refused reopen twice.
      onSuccess: handleStatusChanged,
    },
  )
  const escalate = useActionMutation(
    withFreshCommandRevision(qc, id, inboxFns.escalateInboxItem),
    {
      successMessage: 'Escalated',
      // Escalate, resolve and assign are issued from the toolbar, and the first
      // two from the `e` shortcut; both narrow them to `() => void`
      // (`buildInboxCaseToolbarProps`, `bindEscalationShortcutCommands`), so the
      // Action's `.error` reaches no renderer. Without a toast a refused command
      // would leave the strip on its OLD value with nothing said — the manager
      // would believe the item had moved. Same wording as the reply commands
      // (`use-reply-actions.ts`): the server's sentence for a refusal, a generic
      // one for a failure; a second revision conflict is refused in the same
      // shape (`withFreshCommandRevision`).
      errorMessage: actionErrorMessage,
      onSuccess: handleStatusChanged,
    },
  )
  const resolveEscalation = useActionMutation(
    withFreshCommandRevision(qc, id, inboxFns.resolveEscalation),
    {
      successMessage: 'Escalation resolved',
      errorMessage: actionErrorMessage,
      onSuccess: handleStatusChanged,
    },
  )
  const assign = useActionMutation(
    withFreshCommandRevision(qc, id, inboxFns.assignInboxItem),
    {
      successMessage: 'Assignment updated',
      errorMessage: actionErrorMessage,
      onSuccess: handleStatusChanged,
    },
  )
  // A colleague's change to the priority itself is a thrown 409, which the one
  // revision retry above never replays. Re-read the detail, so the
  // manager checks the level as it is now and chooses again.
  const setPriority = useActionMutation(
    withFreshCommandRevision(qc, id, inboxFns.setInboxItemPriority),
    {
      successMessage: 'Priority updated',
      errorMessage: actionErrorMessage,
      onSuccess: handleStatusChanged,
      onError: (error, input) => {
        if (!isServerFunctionError(error) || error.code !== 'priority_changed') return
        void qc.invalidateQueries({
          queryKey: inboxKeys.detail(input.data.inboxItemId),
          exact: true,
        })
      },
    },
  )
  return { updateStatus, escalate, resolveEscalation, assign, setPriority }
}

export function useInboxDetail(
  item: InboxItem | null,
  active: boolean,
  inboxFns: Pick<
    InboxServerFns,
    | 'getInboxItemDetail'
    | 'getInboxNotes'
    | 'getInboxItemHistory'
    | 'updateInboxStatus'
    | 'escalateInboxItem'
    | 'resolveEscalation'
    | 'assignInboxItem'
    | 'setInboxItemPriority'
    | 'markFeedbackHandled'
    | 'correctFeedbackHandlingOutcome'
    | 'checkReviewOnGoogle'
  >,
  options?: UseInboxDetailOptions,
): InboxDetailState {
  const qc = useQueryClient()
  const { onItemStatusChanged, selectedItemId } = options ?? {}
  const id = selectedItemId ?? item?.id ?? ''
  const enabled = active && !!id
  const [statusObserver] = useState(createInboxItemStatusObserver)
  const priorityMenu = useRef<(() => void) | null>(null)

  const queries = useInboxDetailQueries(inboxFns, id, enabled, item, options?.finding)
  useInboxAutoCloseDetection(qc, id, queries.polledStatus, statusObserver)
  const acceptReplyMutation = useReplyPublicationChangeDetection(
    qc,
    id,
    queries.polledReply,
  )
  const mutations = useInboxStatusMutations(
    inboxFns,
    id,
    qc,
    statusObserver,
    onItemStatusChanged,
  )
  const feedbackMutations = useFeedbackHandlingMutations(
    inboxFns,
    qc,
    statusObserver,
    onItemStatusChanged,
  )

  // Only a pane that is showing an item: with nothing selected the cached
  // fallback item is gone and so is the watch.
  const googleCheck = useGoogleReviewCheck({
    item: enabled ? queries.currentItem : null,
    checkReviewOnGoogle: inboxFns.checkReviewOnGoogle,
  })

  const onReplyMutated = useCallback(
    (change: InboxReplyCacheChange) => {
      // A result about another item (the manager moved on while it was in
      // flight) is not this item's baseline; the policy files it under its own
      // review either way.
      if (inboxCachePolicy.isReplyChangeForItem(qc, id, change)) {
        acceptReplyMutation(change.reply)
      }
      inboxCachePolicy.onReplyChanged(qc, change)
    },
    [acceptReplyMutation, qc, id],
  )

  return {
    detail: queries.detail,
    notes: queries.notes,
    notesUnavailable: queries.notesUnavailable,
    notesRefresh: queries.notesRefresh,
    isLoading: queries.isLoading,
    currentItem: queries.currentItem,
    updateStatus: mutations.updateStatus,
    escalate: mutations.escalate,
    resolveEscalation: mutations.resolveEscalation,
    assign: mutations.assign,
    setPriority: mutations.setPriority,
    priorityMenu,
    markFeedbackHandled: feedbackMutations.markFeedbackHandled,
    correctFeedbackHandlingOutcome: feedbackMutations.correctFeedbackHandlingOutcome,
    refetch: queries.refetch,
    retrying: queries.retrying,
    pausedReply: queries.pausedReply,
    keepNoteOnRetry: queries.keepNoteOnRetry,
    canCopyNote: queries.canCopyNote,
    onReplyMutated,
    googleCheck,
    error: queries.error,
    lastMarkedId: null,
  }
}
