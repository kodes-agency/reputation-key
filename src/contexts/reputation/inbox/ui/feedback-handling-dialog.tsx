import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import type { PrivateFeedbackHandlingOutcome } from '#/contexts/reputation/public-api'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { RetryButton } from '#/components/ui/region-error'
import type { InboxDetailState } from './use-inbox-detail'
import { isInboxRevisionConflictResult } from '#/contexts/reputation/inbox/contracts'
import { useInboxDialogError } from './use-inbox-dialog-error'
import { guardInboxEditorEscape } from './page/use-inbox-keyboard-shortcuts'
import {
  FeedbackHandlingForm,
  type FeedbackHandlingDecision,
  type FeedbackDraftChange,
} from './feedback-handling-form'

export type { FeedbackHandlingDecision } from './feedback-handling-form'

type Props = Readonly<{
  mode: 'mark' | 'correct'
  open: boolean
  onOpenChange: (open: boolean) => void
  initialOutcome?: PrivateFeedbackHandlingOutcome
  initialNote?: string | null
  onDraftChange?: FeedbackDraftChange
  mutation: Readonly<{ isPending: boolean; error: unknown }>
  commandRevision: number
  outcomeChanged: boolean
  refresh?: Readonly<{
    unavailable: boolean
    retrying: boolean
    readingNotes: boolean
    retry: () => void
  }>
  newNotes?: InboxDetailState['notes']
  onConfirm: (
    decision: FeedbackHandlingDecision,
    retryRevision?: number,
  ) => Promise<unknown>
}>

function blockedFeedbackReason(props: Props, conflictRevision: number | undefined) {
  if (props.outcomeChanged)
    return 'The outcome changed. Cancel and review the current outcome before deciding again.'
  if (props.refresh?.unavailable)
    return 'The latest feedback or notes couldn’t be loaded. Try again before saving.'
  if (
    props.refresh?.readingNotes ||
    (conflictRevision !== undefined && props.commandRevision < conflictRevision)
  )
    return 'This item changed. Waiting for the latest details.'
  return undefined
}

export function FeedbackHandlingDialog(props: Props) {
  const { refusal, clear, report } = useInboxDialogError(
    props.open,
    'Couldn’t confirm the outcome. Check the original feedback before trying again.',
  )
  const conflict = isInboxRevisionConflictResult(refusal) ? refusal : null
  const { refresh } = props
  const { tryAgain, reloading } = useReadRetry(() => refresh?.retry())
  const blockedReason = blockedFeedbackReason(props, conflict?.currentCommandRevision)
  const title =
    props.mode === 'mark' ? 'Mark feedback as handled' : 'Correct handling outcome'
  const description =
    props.mode === 'mark'
      ? 'Choose the result that best reflects what happened. This closes the current feedback work.'
      : 'This adds a correction to the history. The original completion time and timing result stay unchanged.'

  return (
    <Dialog
      open={props.open}
      busy={props.mutation.isPending}
      onOpenChange={props.onOpenChange}
    >
      {/* No mobile class on this dialog: controls are 36 px (WCAG 2.5.8 AA asks
          for 24; 44 is what inflated the phone pane), which is what both
          primitives already draw: `ui/select.tsx`'s `data-[size=default]:h-9`
          and `ui/button.tsx`'s default `h-9`. The outcome OPTIONS are menu
          items and keep their 44 px on the item itself
          (`feedback-handling-form.tsx`), because a Radix portal puts them
          outside this element, where no selector here could reach them.

          `showCloseButton={false}`: the form's own full-width `Cancel` is the
          exit (a dialog whose footer has Cancel may drop the corner close), and
          it keeps the pane's count of controls named exactly `Close` at zero —
          the number `inbox-triage.spec.ts:85` and `:222` assert. Escape and the overlay still dismiss. */}
      <DialogContent showCloseButton={false} onEscapeKeyDown={guardInboxEditorEscape}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {props.newNotes?.length && !refresh?.unavailable ? (
          <Alert>
            <AlertTitle>New internal notes</AlertTitle>
            <AlertDescription>
              {props.newNotes.map((note) => (
                <p key={note.id} className="whitespace-pre-wrap wrap-anywhere">
                  {note.text}
                </p>
              ))}
            </AlertDescription>
          </Alert>
        ) : null}
        <FeedbackHandlingForm
          mode={props.mode}
          initialOutcome={props.initialOutcome}
          initialNote={props.initialNote}
          onDraftChange={props.onDraftChange}
          mutation={{ isPending: props.mutation.isPending, error: refusal }}
          blockedReason={blockedReason}
          retryRead={
            refresh?.unavailable && !props.outcomeChanged ? (
              <RetryButton onRetry={tryAgain} retrying={refresh.retrying || reloading} />
            ) : null
          }
          onConfirm={async (decision) => {
            clear()
            try {
              await props.onConfirm(decision, conflict?.currentCommandRevision)
            } catch (error) {
              report(error)
              throw error
            }
            props.onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
