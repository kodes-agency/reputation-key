// Inbox detail — the reviewed edit-and-republish editor for a reply that already
// reached Google (property-reply-voice design, "Edit a published reply with an
// attached detail"). The sibling of `ReviewReplyPublishedEditor`
// (`reply-editor-views.tsx`) for replies whose screen carries reviewed
// references: it opens on frozen references, asks the server to compare the
// edit (`preview_edit`, a read), shows the published original, the edit with
// every affected detail highlighted and the exact result, takes one explicit
// decision per affected group and only then commits (`edit_text`).
//
// The caller owns the outcome: it runs the mutation in `onCommit`, closes the
// editor and refreshes on its success. A preview never closes anything and is
// discarded on typing, on an answer about other words or references, when its
// dialog closes, and when the caller reports the screen `invalidated`. A scope
// change unmounts the editor in the caller.

import {
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { ConsentCheckbox } from '#/components/forms/consent-checkbox'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { Textarea } from '#/components/ui/textarea'
import { ReplyVoiceLeavePrompt } from '#/contexts/reputation/library/ui/reply-voice-scope'
import { unfilledReplySlotsMessage } from '#/contexts/reputation/replies/contracts'
import type { ReplyDetailWarningGroup } from '#/contexts/reputation/replies/reply-detail.contracts'
import type {
  CommitReplyEdit,
  ReviewedCycle,
} from '#/contexts/reputation/replies/reviewed-reply.contracts'
import { useReplyConfirmationHold } from '#/contexts/reputation/replies/ui/use-reply-confirmation-hold'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { actionErrorMessage } from '#/components/hooks/use-action-mutation'
import { putCaretIn, returnCaretTo } from './composer-caret'
import {
  DOCK_SURFACE_CLASS,
  useDockTextareaClass,
  useDockTextRowClass,
} from './composer-dock-rows'
import { useIsWritingView } from './composer-presentation'
import { PublishedReplyFooter, publishedReplyConfirmation } from './reply-editor-views'
import { ReplyDetailHighlights } from './reply-detail-highlights'
import {
  blockedMessage,
  commitInput,
  groupDecision,
  initialEditorState,
  mergedHighlights,
  previewInput,
  reduceEditor,
  type EditorReview,
  type EditorState,
  type PreviewReplyEdit,
  type PublishedEditPreview,
} from './reviewed-published-editor-state'

export type { PublishedEditPreview } from './reviewed-published-editor-state'

export type ReviewedPublishedEditorProps = Readonly<{
  /** The references the editor opened on; frozen at mount. */
  screen: ReviewedCycle
  /** The published reply text the editor opened on; frozen at mount. */
  text: string
  /** A refresh changed what the screen showed: nothing can be reviewed or committed. */
  invalidated: boolean
  isSaving: boolean
  onPreview: (input: PreviewReplyEdit) => Promise<PublishedEditPreview>
  onCommit: (input: CommitReplyEdit) => Promise<void>
  onCancel: () => void
}>

const INVALIDATED = {
  title: 'This reply changed',
  description:
    'It changed after you opened the editor, so this edit cannot update Google. Copy any words you want to keep, then cancel and edit the reply again.',
} as const

/** Caret in the field as the editor opens, revealed within region 4 only (`putCaretIn`). */
function useOpenFocus() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const field = ref.current?.querySelector('textarea')
    if (field) putCaretIn(field)
  }, [])
  return ref
}

/**
 * Focus back on Review changes once a comparison settles without a dialog: the
 * button was natively disabled while it ran, which dropped focus to `<body>`.
 */
function useFocusAfterReview(review: EditorReview, box: RefObject<HTMLElement | null>) {
  const button = useRef<HTMLButtonElement>(null)
  const previous = useRef(review.status)
  useEffect(() => {
    const was = previous.current
    previous.current = review.status
    if (was === 'pending' && review.status !== 'ready' && review.status !== 'pending')
      returnCaretTo(button.current, box.current)
  }, [review.status, box])
  return button
}

/** The pane keeps the reply it shows while the confirmation is open (`use-reply-confirmation-hold.ts`). */
function useHoldWhileOpen(open: boolean) {
  const holdReply = useReplyConfirmationHold()
  useEffect(() => {
    if (!open) return
    holdReply(true)
    return () => holdReply(false)
  }, [open, holdReply])
}

export function ReviewedPublishedEditor({
  screen,
  text,
  invalidated,
  isSaving,
  onPreview,
  onCommit,
  onCancel,
}: ReviewedPublishedEditorProps) {
  const [state, dispatch] = useReducer(reduceEditor, undefined, () =>
    initialEditorState(screen, text),
  )
  const lastRequest = useRef(0)
  const headingId = useId()
  const slotsReasonId = useId()
  const openRef = useOpenFocus()
  const reviewButton = useFocusAfterReview(state.review, openRef)
  const dialogOpen = state.review.status === 'ready'
  const textClass = useDockTextareaClass()
  const textRowClass = useDockTextRowClass()
  useHoldWhileOpen(dialogOpen)

  const slotsReason = unfilledReplySlotsMessage(state.text)
  // Reasons the manager can act on keep the trigger focusable (aria-disabled),
  // as in `ReviewReplyPublishedEditor`; saving and reviewing disable it natively.
  const isBlocked =
    invalidated || replyCommentProblem(state.text) !== null || slotsReason !== null

  const requestPreview = async () => {
    lastRequest.current += 1
    const id = lastRequest.current
    dispatch({ type: 'requested', id })
    try {
      const result = await onPreview(previewInput(state.origin.screen, state.text))
      dispatch({ type: 'settled', id, result })
    } catch (error) {
      dispatch({ type: 'failed', id, error })
    }
  }

  return (
    <div ref={openRef} className={DOCK_SURFACE_CLASS}>
      {/* Saved nowhere until the update is confirmed, as in `ReviewReplyPublishedEditor`. */}
      <ReplyVoiceLeavePrompt
        dirty={state.text !== text}
        description="Your changes to the published reply will be lost."
      />
      <div className={textRowClass}>
        <h2 id={headingId} className="sr-only">
          Edit published reply
        </h2>
        <EditorNotice review={state.review} invalidated={invalidated} />
        <Textarea
          aria-labelledby={headingId}
          dir="auto"
          className={textClass}
          value={state.text}
          onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
          rows={4}
          disabled={isSaving}
        />
      </div>
      <PublishedReplyFooter
        text={state.text}
        isSaving={isSaving}
        onCancel={onCancel}
        blockedReason={slotsReason}
        blockedReasonId={slotsReasonId}
        problem={
          state.review.status === 'failed' ? actionErrorMessage(state.review.error) : null
        }
        action={
          <Button
            ref={reviewButton}
            size="sm"
            disabled={isSaving}
            pending={state.review.status === 'pending'}
            pendingLabel="Reviewing…"
            aria-disabled={isBlocked}
            aria-describedby={isBlocked ? slotsReasonId : undefined}
            onClick={() => {
              if (!isBlocked) void requestPreview()
            }}
          >
            Review changes
          </Button>
        }
      >
        {state.review.status === 'failed' && (
          <div className="basis-full">
            <FormErrorBanner error={state.review.error} />
          </div>
        )}
      </PublishedReplyFooter>
      <ReviewDialog
        state={state}
        open={dialogOpen}
        invalidated={invalidated}
        isSaving={isSaving}
        onDecide={(group, checked) => dispatch({ type: 'decided', group, checked })}
        onDismiss={() => dispatch({ type: 'dismissed' })}
        onCommit={onCommit}
        onClosed={() => reviewButton.current?.focus({ preventScroll: true })}
      />
    </div>
  )
}

/** Why there is nothing to confirm: a changed screen, a blocked result or no change at all. */
function EditorNotice({
  review,
  invalidated,
}: Readonly<{ review: EditorReview; invalidated: boolean }>) {
  if (invalidated) return <Notice tone="warning" {...INVALIDATED} />
  if (review.status === 'unchanged')
    return (
      <Notice
        tone="info"
        title="Nothing to update"
        description="The result matches the reply on Google now, so nothing is republished."
      />
    )
  if (review.status !== 'blocked') return null
  const { editedText, preview } = review.result
  const words = blockedMessage(preview.reason)
  return (
    <Notice tone="warning" {...words}>
      {preview.groups.length > 0 && (
        <>
          <HighlightedEdit text={editedText} groups={preview.groups} />
          <ul className="list-disc space-y-1 pl-4">
            {preview.groups.map((group) => (
              <li key={group.blockIds.join(' ')}>{groupDecision(group).explanation}</li>
            ))}
          </ul>
        </>
      )}
    </Notice>
  )
}

function Notice({
  tone,
  title,
  description,
  children,
}: Readonly<{
  tone: 'warning' | 'info'
  title: string
  description: string
  children?: ReactNode
}>) {
  const isWriting = useIsWritingView()
  return (
    <div className={isWriting ? 'shrink-0 px-4 pt-2' : 'shrink-0 px-2 pt-2'}>
      <Alert variant={tone}>
        <AlertTitle wrap>{title}</AlertTitle>
        <AlertDescription spaced>
          <p>{description}</p>
          {children}
        </AlertDescription>
      </Alert>
    </div>
  )
}

function HighlightedEdit({
  text,
  groups,
}: Readonly<{ text: string; groups: readonly ReplyDetailWarningGroup[] }>) {
  return (
    <div className="w-full rounded-md border bg-background px-3 py-2 text-foreground">
      <ReplyDetailHighlights text={text} ranges={mergedHighlights(groups)} />
    </div>
  )
}

function Compared({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="grid gap-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="rounded-md border bg-muted/40 px-3 py-2 text-sm break-words whitespace-pre-wrap">
        {children}
      </dd>
    </div>
  )
}

type ReviewDialogProps = Readonly<{
  state: EditorState
  open: boolean
  invalidated: boolean
  isSaving: boolean
  onDecide: (group: number, checked: boolean) => void
  onDismiss: () => void
  onCommit: (input: CommitReplyEdit) => Promise<void>
  onClosed: () => void
}>

/**
 * The confirmation for a ready comparison. With affected details it shows the
 * three texts and one decision per group; with none it is the ordinary update
 * confirmation over the published text and the update.
 */
function ReviewDialog({
  state,
  open,
  invalidated,
  isSaving,
  onDecide,
  onDismiss,
  onCommit,
  onClosed,
}: ReviewDialogProps) {
  const idBase = useId()
  const ready = state.review.status === 'ready' ? state.review : null
  // The last ready comparison stays drawn while the dialog animates shut, so its
  // words do not vanish under the closing frame. Only `commit` decides anything.
  const [review, setReview] = useState(ready)
  if (ready !== null && ready !== review) setReview(ready)
  const googleReplyAbsent = review?.result.removalRevision !== undefined
  const groups = review?.result.preview.groups ?? []
  const hasDetails = groups.length > 0
  const commit = commitInput(state)
  return (
    <ConfirmationDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onDismiss()
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        onClosed()
      }}
      {...publishedReplyConfirmation(googleReplyAbsent, hasDetails)}
      cancelLabel="Keep editing"
      pendingLabel="Confirming…"
      confirmDisabled={commit === null || invalidated || isSaving}
      onConfirm={() => (commit === null ? undefined : onCommit(commit))}
    >
      {invalidated && (
        <Alert variant="warning">
          <AlertTitle wrap>{INVALIDATED.title}</AlertTitle>
          <AlertDescription>{INVALIDATED.description}</AlertDescription>
        </Alert>
      )}
      {review !== null && (
        <dl className="grid gap-3">
          <Compared label={googleReplyAbsent ? 'Previously published' : 'On Google now'}>
            {state.origin.publishedText}
          </Compared>
          {hasDetails && (
            <Compared label="Your edit">
              <ReplyDetailHighlights
                text={review.result.editedText}
                ranges={mergedHighlights(groups)}
              />
            </Compared>
          )}
          <Compared label="Update for Google">
            {review.result.preview.resultText}
          </Compared>
        </dl>
      )}
      {review !== null &&
        groups.map((group, index) => {
          const decision = groupDecision(group)
          return (
            <ConsentCheckbox
              key={group.blockIds.join(' ')}
              id={`${idBase}-group-${index}`}
              checked={review.decided[index] === true}
              onCheckedChange={(checked) => onDecide(index, checked)}
              description={decision.explanation}
              disabled={isSaving}
            >
              {decision.label}
            </ConsentCheckbox>
          )
        })}
    </ConfirmationDialog>
  )
}
