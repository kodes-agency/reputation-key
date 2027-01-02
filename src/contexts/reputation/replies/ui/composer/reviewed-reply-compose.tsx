import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { Textarea } from '#/components/ui/textarea'
import { cn } from '#/shared/class-names/utils'
import { unfilledReplySlotsMessage } from '#/contexts/reputation/replies/contracts'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { useReplyDraftChecks } from '../use-reply-draft-checks'
import { putCaretIn } from './composer-caret'
import {
  DOCK_SURFACE_CLASS,
  useDockTextareaClass,
  useDockTextRowClass,
  WRITING_FIELD_UNDER_LABEL_CLASS,
} from './composer-dock-rows'
import { useComposerSaveStateReport } from './composer-mode-row'
import { useIsWritingView } from './composer-presentation'
import { useReplyPreview } from './reply-composer-footer'
import { ReplyDetailRepair } from './reply-detail-repair'
import { ReplyDraftCheckAlerts } from './reply-draft-check-alerts'
import { ReplyDraftOriginTag } from './reply-draft-origin-tag'
import type { ReplyDraftOrigin } from './reply-draft-origin'
import type { ReplyAutosaveStatus } from '../use-reply-autosave'
import { reviewLanguageReadiness } from './reply-language-options'
import { replyTextProblem } from './reply-text-problem'
import { useReviewChangeReport } from './review-change-channel'
import { fromDetail, type ReviewedBase } from './reviewed-acknowledgement'
import { ReviewedFoot } from './reviewed-foot'
import { ReviewNotice, savedTextProblem } from './reviewed-notice'
import { readReviewedScreen } from './reviewed-screen'
import { ReviewedSuggestion } from './reviewed-suggestion-controls'
import {
  useReviewedEditor,
  type ReviewedComposeProps,
  type ReviewedSession,
} from './use-reviewed-editor'
import { useReviewedSuggestions } from './use-reviewed-suggestions'
import { returnCaretAfterWait } from './writing-touch'

/** One screen per selected review. Once mounted, the editor also owns
 * changes of guest input and temporary failures of the detail read. */
export function ReviewedReplyCompose(props: ReviewedComposeProps) {
  const [first, setFirst] = useState(() => fromDetail(props.detail))
  const isWriting = useIsWritingView()
  if (!first) {
    const initial = fromDetail(props.detail)
    if (initial) setFirst(initial)
    return (
      <div className={isWriting ? 'flex flex-col items-start gap-2 px-4 py-3' : 'p-3'}>
        <Alert variant="warning">
          <AlertTitle>Review unavailable</AlertTitle>
          <AlertDescription>
            Refresh to check the customer’s review before drafting a reply.
          </AlertDescription>
        </Alert>
        <Button
          size="sm"
          variant="outline"
          type="button"
          onClick={() => void props.actions.refresh().catch(() => undefined)}
        >
          Refresh review
        </Button>
      </div>
    )
  }
  return <LiveComposer initial={first} {...props} />
}

function isWaiting(suggestion: ReviewedSession['suggestion']) {
  return (
    suggestion.visible && ['running', 'choice', 'disconnected'].includes(suggestion.phase)
  )
}

function editorSaveStatus(
  state: ReviewedSession['state'],
  locked: boolean,
  invalid: ReturnType<typeof replyCommentProblem>,
): ReplyAutosaveStatus {
  if (state.problem === 'retry') return 'error'
  if (state.busy === 'save' || state.busy === 'adopt' || state.busy === 'load')
    return 'saving'
  if (state.dirty) return invalid || locked ? 'unsaved' : 'pending'
  return state.base.reply?.text ? 'saved' : 'idle'
}

function submissionReason(text: string, checks: ReturnType<typeof useReplyDraftChecks>) {
  return (
    replyTextProblem(text.trim()) ??
    unfilledReplySlotsMessage(text) ??
    checks?.blocks[0]?.message ??
    null
  )
}

function reviewedDraftOrigin(
  state: ReviewedSession['state'],
  isHidden: boolean,
): ReplyDraftOrigin | null {
  const { base, dirty } = state
  const { reply } = base
  if (!reply || dirty || isHidden || !reply.text || reply.origin === 'manual') return null
  if (reply.origin === 'provider')
    return { kind: 'ai_draft', languageTag: reply.replyLanguageTag }
  return {
    kind: 'template',
    templateId: null,
    title: base.title ?? null,
    languageTag: reply.replyLanguageTag,
  }
}

function useDraftDialogs() {
  const [deleting, setDeleting] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  return { deleting, setDeleting, discarding, setDiscarding }
}

function DraftConfirmations({
  live,
  locked,
  dialogs,
  focus,
}: {
  live: ReviewedSession
  locked: boolean
  dialogs: ReturnType<typeof useDraftDialogs>
  focus: () => void
}) {
  const { editor, session, state } = live
  const { reply } = state.base
  const { deleting, setDeleting, discarding, setDiscarding } = dialogs
  const discard = async () => {
    if (!locked && editor.read().dirty) await editor.undo()
    setDiscarding(false)
    focus()
  }
  const remove = async () => {
    session.supersede()
    await editor.remove()
    setDeleting(false)
    focus()
  }
  return (
    <>
      {discarding && (
        <ConfirmationDialog
          open
          title="Discard unsaved changes?"
          description={
            reply
              ? 'Undo restores the last saved reply and removes your changes.'
              : 'This reply could not be saved. Undo removes everything you typed.'
          }
          cancelLabel="Keep editing"
          confirmLabel="Discard changes"
          pendingLabel="Discarding…"
          onOpenChange={setDiscarding}
          onConfirm={discard}
        />
      )}
      {deleting && (
        <ConfirmationDialog
          open
          title="Delete this draft?"
          description="This removes the saved draft and your unsaved edits."
          cancelLabel="Keep draft"
          confirmLabel="Delete draft"
          pendingLabel="Deleting…"
          onOpenChange={setDeleting}
          onConfirm={remove}
        />
      )}
    </>
  )
}

function canDeleteReviewedDraft(reply: ReviewedBase['reply'], locked: boolean) {
  return (
    reply?.text &&
    reply.publicationCycle === 0 &&
    reply.publicationState === null &&
    !locked
  )
}

function useComposerDisplay(
  live: ReviewedSession,
  isSaving: boolean,
  isReplaced: boolean,
  dialogs: ReturnType<typeof useDraftDialogs>,
  checks: ReturnType<typeof useReplyDraftChecks>,
) {
  const { state, suggestion, canChoose } = live
  const {
    dirty,
    text,
    busy,
    problem,
    base: { reply },
  } = state
  const invalid = replyCommentProblem(text.trim())
  const waiting = isWaiting(suggestion)
  // A save starts at every pause. In a phone's writing view that leaves the buttons as they
  // are: what is pressed meanwhile waits for it.
  const savesBeside = useIsWritingView() && busy === 'save'
  const disabled =
    isSaving || (!!busy && !savesBeside) || dialogs.deleting || dialogs.discarding
  const protectedText = problem === 'review_only' || problem === 'access'
  const locked = !canChoose || protectedText
  const status = editorSaveStatus(state, locked, invalid)
  useComposerSaveStateReport(status)
  const warnings = reply?.warnings ?? []
  const savedReason = savedTextProblem(state)
  const reason = submissionReason(text, checks)
  const origin = reviewedDraftOrigin(state, protectedText || isReplaced)
  const canSubmit = !locked && !savedReason && !invalid && !reason && !disabled
  const disableStart =
    disabled || !canChoose || waiting || (dirty && !!invalid && !protectedText)
  return {
    invalid,
    waiting,
    disabled,
    savesBeside,
    locked,
    status,
    warnings,
    savedReason,
    reason,
    origin,
    canSubmit,
    disableStart,
  }
}

function useReplyFieldClass(isUnderLabel: boolean, isDrafting: boolean): string {
  const isWriting = useIsWritingView()
  return cn(
    useDockTextareaClass(),
    isWriting && isUnderLabel && WRITING_FIELD_UNDER_LABEL_CLASS,
    isWriting && isDrafting && 'placeholder:text-transparent',
  )
}

function ReviewedTextField({
  preview,
  live,
  display,
  container,
  field,
  isSaving,
  isReplaced,
  isUnderLabel,
  checks,
}: {
  live: ReviewedSession
  /** A suggestion stands in the place of the text. */
  isReplaced: boolean
  /** The line that says what the words were made from stands over them. */
  isUnderLabel: boolean
  display: ReturnType<typeof useComposerDisplay>
  preview: ReturnType<typeof useReplyPreview>
  container: React.RefObject<HTMLDivElement | null>
  field: React.RefObject<HTMLTextAreaElement | null>
  isSaving: boolean
  checks: ReturnType<typeof useReplyDraftChecks>
}) {
  const { state, session, editor, suggestion } = live
  const {
    text,
    dirty,
    busy,
    base: { reply },
  } = state
  const { invalid, warnings, disabled, locked, savesBeside } = display
  const isDrafting = suggestion.visible && suggestion.phase === 'running'
  const fieldClass = useReplyFieldClass(isUnderLabel, isDrafting)
  const inset = useIsWritingView() ? 'px-4 pb-2' : 'px-3 pb-2'
  return (
    <>
      {preview.body}
      {/* Hidden and never taken away: the field keeps its undo history, and a phone its
          keyboard, across a preview and a suggestion. */}
      <Textarea
        hidden={preview.open || isReplaced}
        aria-label="Public reply"
        dir="auto"
        lang={reply?.replyLanguageTag ?? undefined}
        ref={field}
        className={fieldClass}
        placeholder="Write a reply…"
        rows={9}
        value={text}
        aria-invalid={!!invalid && invalid !== 'empty'}
        disabled={isSaving || busy === 'submit' || busy === 'remove' || busy === 'repair'}
        onChange={(event) => {
          session.supersede()
          editor.type(event.target.value)
        }}
        onBlur={(event) => {
          if (!container.current?.contains(event.relatedTarget)) void editor.flush()
        }}
      />
      {warnings.length > 0 && !isReplaced && (
        <div className={inset}>
          <ReplyDetailRepair
            text={reply?.text ?? ''}
            warnings={warnings}
            disabled={disabled || savesBeside || locked || dirty}
            onPreview={editor.previewRepair}
            onResolve={editor.resolveRepair}
          />
        </div>
      )}
      {checks && !isReplaced && (
        <div className={inset}>
          <ReplyDraftCheckAlerts checks={checks} />
        </div>
      )}
    </>
  )
}

/** The field, and the ways the caret gets into it. */
function useReplyField(caretRequest: ReviewedComposeProps['caretRequest']) {
  const container = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (caretRequest && field.current) putCaretIn(field.current)
  }, [caretRequest])
  const focus = () => {
    requestAnimationFrame(() => returnCaretAfterWait(field.current, container.current))
  }
  return { container, field, focus }
}

/** What the row of buttons does with the written words. */
function useDraftCommands(
  { editor, session, state }: ReviewedSession,
  locked: boolean,
  dialogs: ReturnType<typeof useDraftDialogs>,
  focus: () => void,
) {
  return {
    onDelete: canDeleteReviewedDraft(state.base.reply, locked)
      ? async () => dialogs.setDeleting(true)
      : undefined,
    onDiscard: () => dialogs.setDiscarding(true),
    onRetrySave: async () => {
      if (await editor.retry()) focus()
    },
    onSubmit: async () => {
      session.supersede()
      if (await editor.submit())
        toast.success('Sent for approval. Nothing is published until you confirm it.')
    },
  }
}

type Assist = ReturnType<typeof useReviewedSuggestions>

/** In a phone's writing view a suggestion is read in the place of the text. */
function useWritingAssist(
  { suggestion }: ReviewedSession,
  assist: Assist,
  field: React.RefObject<HTMLTextAreaElement | null>,
): Readonly<{ assist: Assist; isReplaced: boolean }> {
  if (!useIsWritingView()) return { assist, isReplaced: false }
  const request: Assist['request'] = (options) => {
    const asked = assist.request(options)
    // In the same tap: the suggestion is read without the keyboard.
    field.current?.blur()
    return asked
  }
  return {
    assist: { ...assist, request },
    isReplaced: suggestion.visible && suggestion.preview !== null,
  }
}

function LiveComposer({
  initial,
  ...props
}: ReviewedComposeProps & { initial: ReviewedBase }) {
  const { actions, detail, caretRequest, isSaving } = props
  const live = useReviewedEditor(initial, props)
  const { state, canChoose, available } = live
  const { base, text, busy, problem, dirty } = state
  const { screen } = base
  const dialogs = useDraftDialogs()
  const { container, field, focus } = useReplyField(caretRequest)
  const written = screen.route === 'written' && available && problem !== 'access'
  const noticeId = useId()
  const checks = useReplyDraftChecks(text, canChoose ? actions.check : undefined)
  const preview = useReplyPreview({
    text,
    propertyName: detail.item.propertyName,
    field,
    caretRequest,
    suggestionVisible: live.suggestion.visible,
  })
  const readiness = reviewLanguageReadiness(detail.reviewText)
  const { assist, isReplaced } = useWritingAssist(
    live,
    useReviewedSuggestions(live, readiness, focus),
    field,
  )
  const hasText = text.trim() !== ''
  useReviewChangeReport(problem === 'guest')
  const display = useComposerDisplay(live, isSaving, isReplaced, dialogs, checks)
  const {
    invalid,
    waiting,
    disabled,
    locked,
    status,
    reason,
    origin,
    canSubmit,
    disableStart,
  } = display
  const draftDescriptionId = written ? noticeId : undefined
  const commands = useDraftCommands(live, locked, dialogs, focus)
  const textRowClass = useDockTextRowClass()
  if (problem === 'access') return <ReviewNotice live={live} displayed={null} />
  return (
    <div ref={container} className={DOCK_SURFACE_CLASS}>
      <DraftConfirmations live={live} locked={locked} dialogs={dialogs} focus={focus} />
      <div
        data-reload-safe={!dirty && !busy && problem !== 'retry'}
        className={textRowClass}
      >
        <ReviewNotice live={live} displayed={readReviewedScreen(detail)} />
        <ReviewedSuggestion
          live={live}
          assist={assist}
          disabled={disabled || !canChoose}
          draftDescriptionId={draftDescriptionId}
          hasText={hasText}
        />
        {origin && (
          <ReplyDraftOriginTag
            origin={origin}
            languageChoices={assist.languageChoices}
            canRegenerate={written}
            disabled={disableStart || preview.open}
            draftDescriptionId={draftDescriptionId}
            onRegenerate={assist.regenerate}
          />
        )}
        <ReviewedTextField
          preview={preview}
          live={live}
          display={display}
          container={container}
          field={field}
          isSaving={isSaving}
          isReplaced={isReplaced}
          isUnderLabel={origin !== null}
          checks={checks}
        />
      </div>
      <ReviewedFoot
        live={live}
        assist={assist}
        actions={actions}
        readiness={readiness}
        written={written}
        disabled={disabled}
        disableStart={disableStart}
        savesBeside={display.savesBeside}
        waiting={waiting}
        locked={locked}
        draftDescriptionId={draftDescriptionId}
        focus={focus}
        {...commands}
        invalid={invalid}
        preview={preview}
        status={status}
        isSubmitting={busy === 'submit'}
        canSubmit={canSubmit}
        submitBlockedReason={reason}
        savedReason={display.savedReason}
        displayed={readReviewedScreen(detail)}
      />
    </div>
  )
}
