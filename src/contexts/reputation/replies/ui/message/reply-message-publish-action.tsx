import { useState, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import type { ReplyDraftCheckDto } from '#/contexts/reputation/library/contracts'
import { ReplyDraftCheckAlerts } from '../composer/reply-draft-check-alerts'
import type { ReplyOnScreen } from './reply-message-actions'
import { useReplyConfirmationHold } from '#/contexts/reputation/replies/ui/use-reply-confirmation-hold'

type PublicationPreview = Readonly<{
  text: string
  replacesLiveReply?: boolean
  propertyName: string
  reviewName?: string
  reviewTime?: string
}>

type PublishActionProps = PublicationPreview &
  Readonly<{
    approvable: ReplyOnScreen | null
    isSaving: boolean
    blockedReason: string | null
    blockedReasonId: string
    onApprove: (expectedReply: ReplyOnScreen) => Promise<unknown>
  }>

export function ReplyMessagePublishAction({
  approvable,
  isSaving,
  blockedReason,
  blockedReasonId,
  onApprove,
  ...preview
}: PublishActionProps): ReactNode {
  // The dialog and the command describe the same revision even if the
  // selected reply refreshes while the manager reads it.
  const [confirming, setConfirming] = useState<
    (PublicationPreview & { reply: ReplyOnScreen }) | null
  >(null)
  const holdReply = useReplyConfirmationHold()
  if (approvable === null) return null

  return (
    <ConfirmationDialog
      trigger={
        <Button
          disabled={isSaving}
          aria-disabled={blockedReason !== null}
          aria-describedby={blockedReason !== null ? blockedReasonId : undefined}
          onClick={(event) => {
            if (blockedReason !== null) event.preventDefault()
          }}
        >
          <ShieldCheck aria-hidden="true" />
          Confirm &amp; publish
        </Button>
      }
      title={
        confirming?.replacesLiveReply
          ? 'Replace the live reply on Google?'
          : 'Confirm and publish this reply?'
      }
      description="This records your confirmation and starts publishing the exact reply shown here to Google. RepKey keeps it pending until Google confirms that it is live."
      cancelLabel="Keep reviewing"
      confirmLabel="Confirm & publish"
      pendingLabel="Confirming…"
      confirmDisabled={isSaving || blockedReason !== null}
      onOpenChange={(open) => {
        setConfirming(open ? { ...preview, reply: approvable } : null)
        holdReply(open)
      }}
      onConfirm={() => onApprove(confirming?.reply ?? approvable)}
    >
      {confirming && (
        <div className="min-w-0 space-y-3 rounded-lg border bg-card p-4 text-sm wrap-anywhere">
          <div className="space-y-1">
            <p className="font-semibold">{confirming.propertyName}</p>
            <p className="text-xs text-muted-foreground">
              {confirming.reviewName
                ? `Review by ${confirming.reviewName}`
                : 'Google review'}
              {confirming.reviewTime && ` · ${confirming.reviewTime}`}
            </p>
          </div>
          <p dir="auto" className="border-t pt-3 leading-relaxed whitespace-pre-wrap">
            {confirming.text}
          </p>
        </div>
      )}
    </ConfirmationDialog>
  )
}

export function ReplyMessagePublishFeedback({
  approvable,
  blockedReason,
  blockedReasonId,
  draftChecks,
}: Readonly<{
  approvable: ReplyOnScreen | null
  blockedReason: string | null
  blockedReasonId: string
  draftChecks: ReplyDraftCheckDto | null
}>): ReactNode {
  if (approvable === null) return null
  return (
    <>
      {blockedReason !== null && (
        <p id={blockedReasonId} className="mt-2 text-xs text-negative">
          {blockedReason}
        </p>
      )}
      {draftChecks ? (
        <div className="mt-2">
          <ReplyDraftCheckAlerts checks={draftChecks} />
        </div>
      ) : null}
    </>
  )
}
