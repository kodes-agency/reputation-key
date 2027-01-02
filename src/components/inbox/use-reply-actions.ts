import {
  createDraftRevisionFence,
  matchesExpectedReply,
  replyRevisionOnScreen,
  type ReplyRevision,
  type DraftEditBase,
} from '#/contexts/reputation/replies/contracts'
import { savedReplyFields } from '#/contexts/reputation/replies/saved-reply.contracts'
import type { ReviewedEditorActions } from '#/contexts/reputation/replies/ui/composer/reviewed-editor-actions'
import {
  afterDraftChange,
  readReviewedScreen,
  sameAction,
  sameCycle,
  screenChanged,
  screenCommand,
} from '#/contexts/reputation/replies/ui/composer/reviewed-screen'
import { inboxDetailQueryOptions } from '#/contexts/reputation/inbox/ui/use-inbox-detail-queries'
import type { InboxDetailFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { readDraftStream, type DraftStream } from './reply-draft-stream'
import { useEffect, useMemo, useRef } from 'react'

// Server import exception per src/components/CONTEXT.md "Server-function boundary" —
// this hook owns the reply command family (8 commands) plus the template
// list/load actions. The reply's read-only states render in the thread while the
// draft lives in the composer, so both surfaces drive one cohesive workflow;
// value imports stay centralized here instead of prop drilling the same ten
// server functions through two regions of the detail pane.

import {
  draftReplyFn,
  submitReplyFn,
  approveReplyFn,
  rejectReplyFn,
  deleteReplyFn,
  retryPublishFn,
  checkReplyPublicationFn,
  editPublishedReplyFn,
} from '#/contexts/reputation/server/reply'
import { useQueryClient } from '@tanstack/react-query'
import {
  actionErrorMessage,
  useActionMutation,
} from '#/components/hooks/use-action-mutation'
import type { ReplyPublicationCheckResult } from '#/contexts/reputation/public-api'
import type { ReplyTemplateListResultDto as ReplyTemplateListResult } from '#/contexts/reputation/library/contracts'
import {
  inboxCachePolicy,
  type InboxReplyCacheChange,
} from '../../contexts/reputation/inbox/ui/page/inbox-cache-policy'
import { replyCheckMutationOptions } from '../../contexts/reputation/replies/ui/message/reply-check-feedback'
import type { ReplyLanguageTarget } from '../../contexts/reputation/replies/ui/composer/reply-language-options'
import type { ReplyOnScreen } from '../../contexts/reputation/replies/ui/message/reply-message-actions'
import type { LoadReplyTemplate } from '../../contexts/reputation/replies/ui/composer/reply-suggestion-contract'

type ReplyTemplateServer = typeof import('#/contexts/reputation/server/reply-templates')

const listReplyTemplatesLazily = async (
  input: Parameters<ReplyTemplateServer['listReplyTemplatesFn']>[0],
): Promise<Awaited<ReturnType<ReplyTemplateServer['listReplyTemplatesFn']>>> =>
  (await import('#/contexts/reputation/server/reply-templates')).listReplyTemplatesFn(
    input,
  )

const loadReplyTemplateLazily = async (
  input: Parameters<ReplyTemplateServer['loadReplyTemplateFn']>[0],
): Promise<Awaited<ReturnType<ReplyTemplateServer['loadReplyTemplateFn']>>> =>
  (await import('#/contexts/reputation/server/reply-templates')).loadReplyTemplateFn(
    input,
  )

const checkReplyDraftLazily = async (
  input: Parameters<ReplyTemplateServer['checkReplyDraftFn']>[0],
): Promise<Awaited<ReturnType<ReplyTemplateServer['checkReplyDraftFn']>>> =>
  (await import('#/contexts/reputation/server/reply-templates')).checkReplyDraftFn(input)

export type ReplyActions = Readonly<{
  reviewed?: ReviewedEditorActions
  screen?: ReturnType<typeof readReviewedScreen>
  outdated?: boolean
  isSaving: boolean
  isSubmitting: boolean
  measureDraft: (
    event: import('#/shared/domain/draft-measurement').DraftMeasurementEvent,
  ) => void
  saveDraft: (
    text: string,
    provenanceToken?: string,
    replyLanguageTag?: string,
    measurementGenerationId?: string | null,
  ) => Promise<unknown>
  submitReply: (
    metric?: import('#/contexts/reputation/replies/ui/reply-measurement').BrowserDraftEditMetric,
  ) => Promise<unknown>
  deleteDraft: () => Promise<unknown>
  /**
   * Confirm & publish `expectedReply`: the reply the pane showed when the
   * manager opened the confirmation, and its state revision. The server
   * refuses when the stored reply is another one, or has moved past it.
   */
  approve: (expectedReply: ReplyOnScreen) => Promise<unknown>
  reject: (reason?: string) => Promise<unknown>
  /** Resolves what the check found; rejects (after its toast) only on an error. */
  check: () => Promise<ReplyPublicationCheckResult>
  retry: () => Promise<unknown>
  saveEdit: (text: string, expectedRemovalRevision?: number) => Promise<unknown>
  listTemplates: (targetLanguage: ReplyLanguageTarget) => Promise<ReplyTemplateListResult>
  loadTemplate: LoadReplyTemplate
  checkDraft: (
    text: string,
  ) => Promise<import('#/contexts/reputation/library/contracts').ReplyDraftCheckDto>
}>

type CommandInput = Readonly<{ data: Readonly<{ reviewId: string }> }>

type Input = Readonly<{
  reviewed?: Readonly<{
    itemId: string
    detail: InboxItemDetailResult
    latest: InboxItemDetailResult | null
    fns: InboxDetailFns
  }>
  reviewId: string
  reply?: InboxReplyCacheChange['reply']
  resumeBase?: DraftEditBase | undefined
  onDraftRevision?: ((base: DraftEditBase) => void) | undefined
  onReplyChanged: (change: InboxReplyCacheChange) => void
}>

/**
 * The reply command family as one bag of callbacks. `check` and `retry` are
 * different server functions: `checkReplyPublicationFn` only reads Google and
 * returns what it found, while `retryPublishFn` starts a new publication cycle
 * and refuses any reply Google may already have (plan D5). `isSaving`
 * deliberately excludes the draft, template-list and template-load mutations so
 * an autosave in flight never disables the action row. `isSubmitting` is the
 * submit alone: the one command that may say it is sending the reply.
 *
 * Every command a manager issues re-reads the reply when it is refused or
 * fails (`reread`, `inboxCachePolicy.onReplyCommandFailed`): a refusal usually
 * means the pane is behind, and the pane must not go on offering the command
 * it was just refused.
 *
 * Who says the refusal follows the one rule (`use-action-mutation.ts`). Submit,
 * reject, delete, retry and the check are immediate actions: a toast
 * (`errorMessage`), and the call sites only guard the promise, because `Action`
 * is `mutateAsync`. Approve and update are confirmed in a dialog, which stays
 * open and says the refusal itself (`ui/confirmation-dialog.tsx`), so they pass
 * no `errorMessage` and their call sites return the promise to the dialog
 * (`reply-message-actions.tsx`, `reply-editor-views.tsx`): a toast as well
 * would tell it twice. Those two dialogs are drawn inside the reply they ask
 * about, and the re-read above would unmount them with the sentence in them,
 * so the pane keeps the reply it shows while one is open
 * (`use-reply-confirmation-hold.ts`).
 *
 * The draft and template mutations stay silent and re-read nothing: autosave
 * reports its own state in the composer, runs on every pause in typing, and
 * fails for want of a network far more often than for a stale pane.
 */
export function useReplyActions(input: Input): ReplyActions {
  const { reviewId, onReplyChanged, onDraftRevision } = input
  const qc = useQueryClient()
  const resume = input.resumeBase?.fence.reviewId === reviewId ? input.resumeBase : null
  const editor = resume ? resume.editor + 1 : 0
  const revisionFence = useMemo(
    () => resume?.fence ?? createDraftRevisionFence(reviewId),
    [reviewId, resume],
  )
  useEffect(() => {
    const revision = replyRevisionOnScreen(input.reply)
    if (input.reply && input.reply.status !== 'draft') {
      revisionFence.showReadOnly(revision)
    } else {
      // Recovery must compare with the editor's own revision. A background
      // read can already show a different writer's draft in the cache.
      const expected = revisionFence.beforeWrite(revision)
      if (expected !== undefined)
        onDraftRevision?.({ revision: expected, fence: revisionFence, editor })
    }
  }, [revisionFence, input.reply, onDraftRevision, editor])
  const enqueue = <T>(write: () => Promise<T>) => revisionFence.enqueue(write, editor)
  const enqueueReplyWrite = <T extends ReplyRevision>(write: () => Promise<T>) =>
    enqueue(async () => {
      const saved = await write()
      revisionFence.didWrite(saved)
      return saved
    })
  const savedRevision = useRef<{
    reviewId: string
    id: string
    stateRevision: number
  } | null>(null)
  // The review a result belongs to comes from the command's own input, never
  // from `reviewId` above: a command that settles after the manager opened
  // another item runs these callbacks as that item's render built them
  // (`InboxReplyCacheChange.reviewId`).
  const changed =
    (kind: InboxReplyCacheChange['kind']) =>
    (reply: InboxReplyCacheChange['reply'], command: CommandInput) => {
      if (
        reply &&
        'stateRevision' in reply &&
        command.data.reviewId === revisionFence.reviewId
      ) {
        revisionFence.didWrite(reply)
      } else if (
        kind === 'state_changed' &&
        command.data.reviewId === revisionFence.reviewId
      ) {
        revisionFence.didDelete()
      }
      onReplyChanged({ kind, reply, reviewId: command.data.reviewId })
    }
  // Likewise the review a refusal is about: the command's own input.
  const refreshReply = (id: string) => {
    void inboxCachePolicy.onReplyCommandFailed(qc, id)
  }
  const reread = (_error: unknown, command: CommandInput) =>
    refreshReply(command.data.reviewId)
  // Receipts and acceptance credentials must never enter the mutation cache.
  const draft = async (command: Parameters<typeof draftReplyFn>[0]) => {
    const saved = await draftReplyFn(command)
    if (!('id' in saved)) throw Error('Refresh the reply before saving again.')
    if (!('kind' in command.data) && !command.data.provenanceToken) {
      revisionFence.recordAutosave(saved)
    }
    changed('draft_saved')(saved, command)
    return saved
  }
  const submit = useActionMutation(submitReplyFn, {
    // Plan v2.1 row 14: the line under the composer that said a reply
    // "publishes only after approval" is gone. The guarantee now lives on
    // `Send for approval`'s tooltip (`reply-composer-footer.tsx`) and HERE —
    // a phone never opens a tooltip, and this toast fires on every device at
    // the one moment the sentence is true of what the manager just did.
    successMessage: 'Sent for approval. Nothing is published until you confirm it.',
    errorMessage: actionErrorMessage,
    // Keep this draft paused until it can be compared with the re-read.
    // Otherwise an edit can clear the refusal before the new reply arrives.
    onError: (_error, command) =>
      inboxCachePolicy.onReplyCommandFailed(qc, command.data.reviewId),
    onSuccess: changed('state_changed'),
  })
  // Approve and edit are confirmed in a dialog that stays open and says a refusal
  // itself, so they pass no `errorMessage`: a toast as well would tell it twice.
  // A refused one re-reads the reply like every other command: the pane was
  // behind, and the manager confirms the reply as it is only after reopening
  // the dialog on it.
  const approve = useActionMutation(approveReplyFn, {
    successMessage: 'Confirmation recorded. Waiting for Google',
    onError: reread,
    onSuccess: changed('state_changed'),
  })
  const reject = useActionMutation(rejectReplyFn, {
    successMessage: 'Reply rejected',
    errorMessage: actionErrorMessage,
    onError: reread,
    onSuccess: changed('state_changed'),
  })
  const del = useActionMutation(deleteReplyFn, {
    successMessage: 'Reply deleted',
    errorMessage: actionErrorMessage,
    onError: reread,
    onSuccess: (deleted, command) => {
      changed('state_changed')(null, command)
      // A failed reply is emptied in its row, and the next draft names it.
      if (deleted.restarted && command.data.reviewId === revisionFence.reviewId) {
        revisionFence.didWrite(deleted.restarted)
      }
    },
  })
  const check = useActionMutation(
    checkReplyPublicationFn,
    replyCheckMutationOptions({
      reviewId,
      onReplyChanged,
      onCheckFailed: refreshReply,
    }),
  )
  const retry = useActionMutation(retryPublishFn, {
    successMessage: 'Publishing restarted',
    errorMessage: actionErrorMessage,
    onError: reread,
    onSuccess: changed('state_changed'),
  })
  const edit = useActionMutation(
    async (command: Parameters<typeof editPublishedReplyFn>[0]) => {
      const result = await editPublishedReplyFn(command)
      if (!('id' in result)) throw Error('Refresh the reply before publishing again.')
      return result
    },
    {
      successMessage: 'Update confirmed. Waiting for Google',
      onError: reread,
      onSuccess: changed('state_changed'),
    },
  )
  // Previews and loads carry private confirmations or receipts. Call the lazy
  // functions directly so neither side enters the shared mutation cache.
  const checkDraft = useActionMutation(checkReplyDraftLazily)
  const isSaving = [submit, approve, reject, del, check, retry, edit].some(
    (mutation) => mutation.isPending,
  )

  const source = input.reviewed
  const screen = readReviewedScreen(source?.detail)
  const current = readReviewedScreen(source?.latest)
  const currentAction = screen?.action
  const actionMatches =
    !!screen &&
    !screenChanged(screen, current) &&
    sameAction(currentAction, current?.action)
  const requireCurrent = (expected: ReplyRevision | null) => {
    const seen = revisionFence.beforeWrite(replyRevisionOnScreen(input.reply))
    if (!source || seen === undefined || !matchesExpectedReply(seen, expected))
      throw new Error('Review the latest saved reply before continuing.')
  }
  const failStale = () => {
    throw new Error('This review or reply changed. Refresh and review it again.')
  }
  const reviewed: ReviewedEditorActions | undefined = source
    ? {
        refresh: async () => {
          const options = inboxDetailQueryOptions(
            source.itemId,
            source.fns.getInboxItemDetail,
          )
          const result = await qc.fetchQuery({ ...options, retry: false })
          if (result.item.id !== source.itemId || result.item.sourceId !== reviewId)
            return failStale()
          return result
        },
        reread: () => refreshReply(reviewId),
        reviewedBase: (reviewedScreen) => {
          if (
            reviewedScreen.reviewId !== reviewId ||
            reviewedScreen.propertyId !== source.detail.item.propertyId
          )
            return failStale()
          if (reviewedScreen.expectedReply)
            revisionFence.didWrite(reviewedScreen.expectedReply)
          else revisionFence.didDelete()
        },
        transport: async (data, signal) => {
          const { generateReplySuggestionStreamFn } =
            await import('#/contexts/ai/server/reply-suggestion-stream')
          signal.throwIfAborted()
          return generateReplySuggestionStreamFn({ data, signal })
        },
        ordinary: async (data, signal) => {
          if (!source.fns.requestDraft || data.reviewId !== reviewId) return failStale()
          const answer = await source.fns.requestDraft({ data, signal })
          if (
            'code' in answer ||
            answer.status === 'ready' ||
            answer.status === 'fallback'
          )
            return failStale()
          return answer
        },
        send: (data) =>
          enqueue(async () => {
            if (data.reviewId !== reviewId) return failStale()
            if (
              data.kind === 'return_for_review' &&
              (!actionMatches ||
                currentAction?.decision.kind !== 'return' ||
                !sameCycle(currentAction, data))
            )
              return failStale()
            requireCurrent(data.expectedReply)
            const answer = await draftReplyFn({ data })
            if ('id' in answer) return failStale()
            return answer
          }),
        acknowledge: (before, row, transition) => {
          if (before.reviewId !== reviewId || (row && row.reviewId !== reviewId))
            return failStale()
          if (row) revisionFence.didWrite(row)
          else revisionFence.didDelete()
          onReplyChanged({
            kind: transition ? 'state_changed' : 'draft_saved',
            reviewId,
            reply: row ? savedReplyFields(row) : null,
            reviewed: {
              before: before.expectedReply,
              after: afterDraftChange(before, row),
            },
          })
        },
        submit: (data) =>
          enqueue(async () => {
            requireCurrent(data.expectedReply)
            if (data.reviewId !== reviewId) return failStale()
            // The advisory generation belongs to this editor. Never retain it
            // in shared mutation variables.
            const saved = await submitReplyFn({ data })
            if (
              saved.id !== data.expectedReply.id ||
              saved.reviewId !== reviewId ||
              saved.status !== 'pending_approval' ||
              saved.stateRevision !== data.expectedReply.stateRevision + 1
            )
              return failStale()
            changed('state_changed')(savedReplyFields(saved), { data })
            return saved
          }),
        remove: (expectedReply) =>
          enqueue(async () => {
            requireCurrent(expectedReply)
            const deleted = await deleteReplyFn({ data: { reviewId, expectedReply } })
            if (deleted.restarted) return failStale()
          }),
        measure: (event) => {
          void import('#/contexts/ai/server/draft-measurement')
            .then(({ recordDraftMeasurementFn }) =>
              recordDraftMeasurementFn({ data: { reviewId, ...event } }),
            )
            .catch(() => undefined)
        },
        check: (text) => checkReplyDraftLazily({ data: { reviewId, text } }),
        list: (data) => listReplyTemplatesLazily({ data }),
        load: (data) =>
          enqueue(async () => {
            if (
              data.reviewId !== reviewId ||
              !data.replyInputVersion ||
              !('reviewed' in data)
            )
              return failStale()
            requireCurrent(data.expectedReply)
            return loadReplyTemplateLazily({ data })
          }),
        previewEdit: async (data) => {
          if (
            !actionMatches ||
            currentAction?.decision.kind !== 'edit' ||
            !sameCycle(currentAction, data)
          )
            return failStale()
          const result = await editPublishedReplyFn({ data })
          return 'kind' in result && result.kind === 'edit_preview' ? result : failStale()
        },
        commitEdit: (data) =>
          enqueue(async () => {
            if (
              !actionMatches ||
              currentAction?.decision.kind !== 'edit' ||
              !sameCycle(currentAction, data)
            )
              return failStale()
            const saved = await editPublishedReplyFn({ data })
            if (
              !('id' in saved) ||
              saved.id !== data.expectedReply.id ||
              saved.reviewId !== reviewId ||
              saved.stateRevision !== data.expectedReply.stateRevision + 1 ||
              saved.text !== data.reviewedResult
            )
              return failStale()
            changed('state_changed')(savedReplyFields(saved), { data })
          }),
      }
    : undefined

  return {
    isSaving,
    isSubmitting: submit.isPending,
    reviewed,
    ...(reviewed
      ? {
          screen,
          outdated:
            !!screen &&
            (screenChanged(screen, current) !== null ||
              (!!screen.action && !actionMatches)),
        }
      : {}),
    saveDraft: async (text, provenanceToken, replyLanguageTag, measurementGenerationId) =>
      enqueueReplyWrite(async () => {
        const saved = await draft({
          data: {
            reviewId,
            text,
            expectedReply: revisionFence.beforeWrite(replyRevisionOnScreen(input.reply)),
            measurementGenerationId,
            ...(replyLanguageTag ? { replyLanguageTag } : {}),
            ...(provenanceToken ? { provenanceToken } : {}),
          },
        })
        // Measurement bookkeeping only: an unexpected answer must never fail the save.
        savedRevision.current = saved
          ? { reviewId, id: saved.id, stateRevision: saved.stateRevision }
          : null
        return saved
      }),
    measureDraft: (event) => {
      void import('#/contexts/ai/server/draft-measurement')
        .then(({ recordDraftMeasurementFn }) =>
          recordDraftMeasurementFn({ data: { reviewId, ...event } }),
        )
        .catch(() => undefined)
    },
    submitReply: (metric) => {
      // Capture the confirmed draft now. A later write or read must not
      // switch the approval request to words the manager never selected.
      const expectedReply = revisionFence.beforeWrite(replyRevisionOnScreen(input.reply))
      return enqueueReplyWrite(() => {
        const saved = savedRevision.current
        const measurement =
          metric && saved?.reviewId === reviewId
            ? { ...metric, replyId: saved.id, replyRevision: saved.stateRevision }
            : undefined
        return submit({
          data: { reviewId, measurement, expectedReply: expectedReply ?? undefined },
        })
      })
    },
    deleteDraft: () =>
      enqueue(async () => {
        const deleted = await del({
          data: {
            reviewId,
            expectedReply: revisionFence.beforeWrite(replyRevisionOnScreen(input.reply)),
          },
        })
        if (!deleted.restarted) revisionFence.didDelete()
        return deleted
      }),
    approve: (expectedReply) =>
      enqueueReplyWrite(() => {
        if (!source) return approve({ data: { reviewId, expectedReply } })
        if (
          !actionMatches ||
          currentAction?.decision.kind !== 'approve' ||
          !matchesExpectedReply(expectedReply, currentAction.expectedReply)
        )
          return failStale()
        return approve({ data: screenCommand(currentAction) })
      }),
    reject: (reason) => enqueueReplyWrite(() => reject({ data: { reviewId, reason } })),
    check: () => enqueue(() => check({ data: { reviewId } })),
    retry: () =>
      enqueueReplyWrite(() => {
        if (!source) return retry({ data: { reviewId } })
        if (!actionMatches || currentAction?.decision.kind !== 'retry') return failStale()
        return retry({ data: screenCommand(currentAction) })
      }),
    saveEdit: (text, expectedRemovalRevision) =>
      enqueueReplyWrite(() =>
        edit({
          data: {
            reviewId,
            text,
            ...(expectedRemovalRevision === undefined ? {} : { expectedRemovalRevision }),
          },
        }),
      ),
    listTemplates: async (targetLanguage) => {
      const result = await listReplyTemplatesLazily({
        data: { reviewId, targetLanguage },
      })
      if ('kind' in result) throw new Error('Expected the template list.')
      return result
    },
    loadTemplate: (templateId, targetLanguage, excludeWordingKeys) =>
      enqueueReplyWrite(async () => {
        try {
          const data = {
            reviewId,
            templateId,
            expectedReply: revisionFence.beforeWrite(replyRevisionOnScreen(input.reply)),
            targetLanguage,
            ...(excludeWordingKeys
              ? { excludeWordingKeys: [...excludeWordingKeys] }
              : {}),
          }
          const result = await loadReplyTemplateLazily({ data })
          const { acknowledgement, duplicateCheck, hasAlternativeWording, ...reply } =
            result
          if (
            acknowledgement ||
            reply.reviewId !== reviewId ||
            reply.status !== 'draft' ||
            reply.templateRef !== templateId
          )
            throw new Error('Review the saved draft before continuing.')
          changed('draft_saved')(reply, { data })
          return { ...reply, duplicateCheck, hasAlternativeWording }
        } catch (error) {
          refreshReply(reviewId)
          throw error
        }
      }),
    checkDraft: (text: string) => checkDraft({ data: { reviewId, text } }),
  }
}

export const streamReplyDraft: DraftStream = async (data, signal, receive) => {
  const { generateReplySuggestionStreamFn } =
    await import('#/contexts/ai/server/reply-suggestion-stream')
  if (signal.aborted) return
  const response = await generateReplySuggestionStreamFn({ data, signal })
  await readDraftStream(response, signal, receive)
}
