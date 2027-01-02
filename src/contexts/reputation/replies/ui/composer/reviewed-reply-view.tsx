import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'
import { useIsWritingView } from './composer-presentation'
import { ReviewedPublishedEditor } from './reviewed-published-editor'
import { ReviewedReplyCompose } from './reviewed-reply-compose'
import { cycleOnScreen, readReviewedScreen, sameAction } from './reviewed-screen'
import type { ReviewedComposeProps } from './use-reviewed-editor'
import type { ReplyEditTarget } from './reply-status-view'

type Props = ReviewedComposeProps &
  Readonly<{
    editTarget: ReplyEditTarget
    invalidated: boolean
    onEditDone: () => void
  }>

function Published({ detail, actions, isSaving, invalidated, onEditDone }: Props) {
  const isWriting = useIsWritingView()
  const current = readReviewedScreen(detail)?.action
  const removalRevision =
    detail.reply?.source === 'internal'
      ? detail.reply.googleReplyRemovalRevision
      : undefined
  const [initial] = useState(() =>
    current && current.decision.kind === 'edit' && detail.reply
      ? { action: current, text: detail.reply.text, removalRevision }
      : null,
  )
  if (!initial)
    return (
      <div
        className={cn(
          'flex items-center gap-2 p-3 text-sm',
          isWriting && 'flex-wrap px-4',
        )}
      >
        <p role="status">Refresh the review before editing this reply.</p>
        <Button type="button" size="sm" variant="outline" onClick={onEditDone}>
          Close editor
        </Button>
      </div>
    )
  return (
    <ReviewedPublishedEditor
      screen={cycleOnScreen(initial.action)}
      text={initial.text}
      invalidated={
        invalidated ||
        initial.removalRevision !== removalRevision ||
        !sameAction(initial.action, current) ||
        initial.text !== detail.reply?.text
      }
      isSaving={isSaving}
      onPreview={actions.previewEdit}
      onCommit={async (input) => {
        await actions.commitEdit(input)
        onEditDone()
        toast.success('Update confirmed. Waiting for Google')
      }}
      onCancel={onEditDone}
    />
  )
}

export default function ReviewedReplyView(props: Props) {
  if (props.editTarget === 'published') return <Published {...props} />
  return <ReviewedReplyCompose {...props} />
}
