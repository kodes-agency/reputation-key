// Inbox detail — reply orchestrator. The reply command family lives in
// `use-reply-actions.ts`, which carries the sanctioned server-import exception
// (src/components/CONTEXT.md "Server-function boundary"): the read-only states
// render in the thread while the draft lives in the composer, so the mutations
// cannot belong to either one. This file only routes the current reply state to
// its view and hands the actions on.
//
// It does NOT build those actions. `useReplyActions` is called once, by
// `inbox-detail-content.tsx`, and the bag arrives here as a prop: the thread's
// message and this editor are co-mounted whenever an editor is open, and two
// `useMutation` sets would give them two independent `isSaving` flags — a write
// started in one surface leaving the other's buttons live on the same reply.

import { lazy, Suspense, type ComponentProps } from 'react'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { useIsWritingView } from './composer-presentation'
import { ReplyStatusView, resolveReplyView } from './reply-status-view'
import type { ReplyData, ReplyEditTarget } from './reply-status-view'
import type { ReplyActions } from '../../../../../components/inbox/use-reply-actions'
import type { ReviewLanguageReadiness } from './reply-language-options'

import type { GenerateReplySuggestionCall } from '../../../inbox/ui/page/types'
import type { ReplySuggestionGenerate } from './reply-suggestion-contract'
export type { ReplyData } from './reply-status-view'

const ReviewedReplyView = lazy(() => import('./reviewed-reply-view'))

type ReplyEditorProps = Readonly<{
  reviewedDetail?: InboxItemDetailResult
  propertyId: string
  propertyName?: string | null
  reviewId: string
  reply: ReplyData | null
  loading: boolean
  propertyDefaultReplyLanguage: string | null
  reviewReplyLanguage: string | null
  reviewLanguageReadiness: ReviewLanguageReadiness
  /** Which existing reply this editor is opened on — the pane's state, not
   *  this component's: the thread's message is what raises it. */
  editTarget: ReplyEditTarget
  /** Bumped when the pane is asked to put the caret in the composer — by a
   *  click in the thread or by the `r` shortcut. A counter, not a flag, so the
   *  same ask can be repeated: the composer is mounted for every draft, and
   *  only the pane knows which of those the user actually asked for. */
  caretRequest: number
  /** The pane's single reply command family — never rebuilt here. */
  actions: ReplyActions
  onEditDone: () => void
  generateReplySuggestion?: GenerateReplySuggestionCall
}>

function generateForReview(
  reviewId: string,
  generate?: GenerateReplySuggestionCall,
): ReplySuggestionGenerate | undefined {
  if (!generate) return undefined
  return async (tone, targetLanguage, templateOnly, idempotencyKey, trigger) => {
    const result = await generate({
      data: {
        reviewId,
        tone,
        targetLanguage,
        idempotencyKey,
        trigger,
        ...(templateOnly ? { templateOnly: true } : {}),
      },
    })
    if (result.status === 'ready' || result.status === 'fallback' || 'code' in result)
      return result
    throw new Error('Review the current reply before continuing.')
  }
}

/** A line in the place of the box. In a phone's writing view it stands where the text will. */
function BoxLine({ className, ...line }: ComponentProps<'p'>) {
  const isWriting = useIsWritingView()
  return (
    <p
      {...line}
      className={isWriting ? 'mx-4 my-2.5 text-sm text-muted-foreground' : className}
    />
  )
}

function showsReviewedEditor(
  reply: ReplyEditorProps['reply'],
  editTarget: ReplyEditorProps['editTarget'],
) {
  const view = resolveReplyView(reply)
  return (
    view.kind === 'compose' || (view.kind === 'published' && editTarget === 'published')
  )
}

export function ReplyEditor({
  reviewedDetail,
  propertyId,
  propertyName,
  reviewId,
  reply,
  loading,
  propertyDefaultReplyLanguage,
  reviewReplyLanguage,
  reviewLanguageReadiness,
  editTarget,
  caretRequest,
  actions,
  onEditDone,
  generateReplySuggestion,
}: ReplyEditorProps) {
  if (loading) {
    // No `border-t` any more: this placeholder sits inside region 4, which
    // draws the rule that used to separate the composer from the thread.
    return <BoxLine className="text-sm text-muted-foreground">Loading reply...</BoxLine>
  }

  if (reviewedDetail?.replyEditor || actions.reviewed) {
    if (!reviewedDetail || !actions.reviewed)
      return <BoxLine role="status">Refresh the review before drafting a reply.</BoxLine>
    if (!showsReviewedEditor(reply, editTarget)) return null
    return (
      <Suspense fallback={<BoxLine role="status">Loading reply…</BoxLine>}>
        <ReviewedReplyView
          detail={reviewedDetail}
          actions={actions.reviewed}
          caretRequest={caretRequest}
          isSaving={actions.isSaving}
          invalidated={!!actions.outdated}
          editTarget={editTarget}
          onEditDone={onEditDone}
        />
      </Suspense>
    )
  }
  return (
    <ReplyStatusView
      propertyId={propertyId}
      propertyName={propertyName}
      view={resolveReplyView(reply)}
      editTarget={editTarget}
      caretRequest={caretRequest}
      isSaving={actions.isSaving}
      isSubmitting={actions.isSubmitting}
      propertyDefaultReplyLanguage={propertyDefaultReplyLanguage}
      reviewReplyLanguage={reviewReplyLanguage}
      reviewLanguageReadiness={reviewLanguageReadiness}
      onSaveDraft={actions.saveDraft}
      onSubmitReply={actions.submitReply}
      // A missing reply has no draft to delete, so the composer shows no Delete.
      // Neither has one cleared by Delete reply: it is the row of a failed reply,
      // kept empty, and the box looks as it does for a review with no reply.
      onDeleteDraft={reply && reply.text !== '' ? actions.deleteDraft : undefined}
      onSaveEdit={actions.saveEdit}
      onEditDone={onEditDone}
      onListTemplates={actions.listTemplates}
      onLoadTemplate={actions.loadTemplate}
      onCheckDraft={actions.checkDraft}
      onMeasure={actions.measureDraft}
      onGenerateSuggestion={generateForReview(reviewId, generateReplySuggestion)}
    />
  )
}
