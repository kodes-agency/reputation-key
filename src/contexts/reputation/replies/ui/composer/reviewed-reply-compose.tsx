import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { Textarea } from '#/components/ui/textarea'
import { unfilledReplySlotsMessage } from '#/contexts/reputation/replies/contracts'
import { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { useReplyDraftChecks } from '../use-reply-draft-checks'
import { putCaretIn } from './composer-caret'
import {
  DOCK_SURFACE_CLASS,
  DOCK_TEXT_ROW_CLASS,
  DOCK_TEXTAREA_CLASS,
  DOCK_FOOT_ROW_CLASS,
} from './composer-dock-rows'
import { useComposerSaveStateReport } from './composer-mode-row'
import { ReplyAiMenu } from './reply-ai-menu'
import { ReplyComposerFooter, useReplyPreview } from './reply-composer-footer'
import { ReplyDetailRepair } from './reply-detail-repair'
import { ReplyDraftCheckAlerts } from './reply-draft-check-alerts'
import { ReplyDraftOriginTag } from './reply-draft-origin-tag'
import type { ReplyDraftOrigin } from './reply-draft-origin'
import type { ReplyAutosaveStatus } from '../use-reply-autosave'
import type { ReviewLanguageReadiness } from './reply-language-options'
import { reviewLanguageReadiness } from './reply-language-options'
import { fromDetail, type ReviewedBase } from './reviewed-acknowledgement'
import { readReviewedScreen } from './reviewed-screen'
import { ReviewedLibraryMenu } from './reviewed-library-menu'
import { LocalReplyControl, ReviewedSuggestion } from './reviewed-suggestion-controls'
import {
  useReviewedEditor,
  type ReviewedComposeProps,
  type ReviewedSession,
} from './use-reviewed-editor'
import {
  useReviewedSuggestions,
  type ReviewedSuggestions,
} from './use-reviewed-suggestions'

const DRAFT_NOTICE =
  'The same AI provider checks the current redacted review. You write the reply for serious reports. For other reviews, AI may draft and revise it once. If the check is uncertain or AI declines for safety, no automatic template is offered. You can always write your own reply. Nothing publishes automatically.'

// A fixed button can be reachable while the notice is clipped by a nested
// scroller. Check the whole notice at the click or timeout, including before
// the browser has delivered a pending IntersectionObserver notification.
function draftNoticeInView(element: HTMLElement | null) {
  if (!element || !element.isConnected || element.ownerDocument.hidden) return false
  const { documentElement: viewport, defaultView } = element.ownerDocument
  const text = element.getBoundingClientRect()
  if (
    !defaultView ||
    text.width <= 0 ||
    text.height <= 0 ||
    text.top < 0 ||
    text.left < 0 ||
    text.bottom > viewport.clientHeight ||
    text.right > viewport.clientWidth
  )
    return false
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowX, overflowY, visibility } = defaultView.getComputedStyle(parent)
    if (visibility !== 'visible') return false
    const clip = parent.getBoundingClientRect()
    if (overflowX !== 'visible' && (text.left < clip.left || text.right > clip.right))
      return false
    if (overflowY !== 'visible' && (text.top < clip.top || text.bottom > clip.bottom))
      return false
  }
  return true
}

/** One screen per selected review. Once mounted, the editor also owns
 * changes of guest input and temporary failures of the detail read. */
export function ReviewedReplyCompose(props: ReviewedComposeProps) {
  const [first, setFirst] = useState(() => fromDetail(props.detail))
  if (!first) {
    const initial = fromDetail(props.detail)
    if (initial) setFirst(initial)
    return (
      <div className="p-3">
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

function ReviewNotice({
  live,
  displayed,
}: {
  live: ReviewedSession
  displayed: ReviewedBase['screen'] | null
}) {
  const { editor, state } = live
  const { problem, busy, base, dirty } = state
  const messages = {
    guest:
      'The customer changed the review. Read the new review and rating above before continuing.',
    reply:
      'The saved reply changed while you were editing. Choose which words to review.',
    unavailable: 'We couldn’t verify the latest review. Your words are still here.',
    review_only:
      'These words are for review only. Edit them or choose a new suggestion to save a reply.',
    load: 'We couldn’t confirm the template load. Check the latest saved reply before continuing.',
    retry: 'We couldn’t confirm the save. Try saving again or check the latest reply.',
    preview: 'That preview is no longer available. Request another one.',
    submit: 'We couldn’t submit the reply. Check the saved draft before trying again.',
    access: 'Access to this review changed.',
  }
  const stale = base.screen.action?.staleSelection && !dirty
  if (!problem && !stale) return null
  const review = problem && problem !== 'access' && problem !== 'preview'
  return (
    <div className="px-3 pt-2">
      <Alert variant="warning">
        <AlertDescription>
          {problem
            ? messages[problem]
            : 'This wording is no longer available. Edit it or choose a new suggestion before submitting.'}
        </AlertDescription>
        {review && !displayed && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!!busy}
            onClick={() => void editor.reviewLatest(true, null)}
          >
            Refresh review
          </Button>
        )}
        {review && displayed && (
          <div className="flex flex-wrap gap-2">
            {problem !== 'review_only' && problem !== 'retry' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() => void editor.reviewLatest(true, displayed)}
              >
                {problem === 'guest'
                  ? 'I reviewed the changes'
                  : 'Keep my text for review'}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!!busy}
              onClick={() => void editor.reviewLatest(false, displayed)}
            >
              Use latest saved reply
            </Button>
          </div>
        )}
      </Alert>
    </div>
  )
}

function useDraftDisclosure(session: ReviewedSession['session'], written: boolean) {
  const notice = useRef<HTMLDivElement>(null)
  const noticeId = useId()
  useEffect(() => {
    const element = notice.current
    if (!written || !element || typeof IntersectionObserver === 'undefined') return
    const doc = element.ownerDocument
    let intersects = false
    // The dwell restarts after either visibility signal drops. Read the current
    // dock at dispatch too, before an observer callback could report a change.
    const stillVisible = () => draftNoticeInView(element)
    const syncVisibility = () => {
      session.setDraftNoticeVisibility(intersects && !doc.hidden ? stillVisible : null)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          intersects =
            entry.intersectionRatio >= 1 &&
            entry.intersectionRect.width > 0 &&
            entry.intersectionRect.height > 0
          syncVisibility()
        }
      },
      { threshold: 1 },
    )
    observer.observe(element)
    doc.addEventListener('visibilitychange', syncVisibility)
    return () => {
      observer.disconnect()
      doc.removeEventListener('visibilitychange', syncVisibility)
      session.setDraftNoticeVisibility(null)
    }
  }, [session, written])
  return { notice, noticeId }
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

function submissionReason(
  text: string,
  invalid: ReturnType<typeof replyCommentProblem>,
  checks: ReturnType<typeof useReplyDraftChecks>,
) {
  if (invalid === 'too_long') return 'Shorten the reply before submitting.'
  if (invalid && invalid !== 'empty')
    return 'Remove the unsupported character before submitting.'
  return unfilledReplySlotsMessage(text) ?? checks?.blocks[0]?.message ?? null
}

function reviewedDraftOrigin(
  state: ReviewedSession['state'],
  protectedText: boolean,
): ReplyDraftOrigin | null {
  const { base, dirty } = state
  const { reply } = base
  if (!reply || dirty || protectedText || !reply.text || reply.origin === 'manual')
    return null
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
  assist,
  written,
  disableStart,
  locked,
  dialogs,
  focus,
}: {
  live: ReviewedSession
  assist: ReviewedSuggestions
  written: boolean
  disableStart: boolean
  locked: boolean
  dialogs: ReturnType<typeof useDraftDialogs>
  focus: () => void
}) {
  const { editor, session, state } = live
  const { reply } = state.base
  const { deleting, setDeleting, discarding, setDiscarding } = dialogs
  const discard = async () => {
    const { dirty, busy } = editor.read()
    if (!locked && dirty && !busy) await editor.undo()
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
      {written && assist.pendingNotice && (
        <ConfirmationDialog
          open
          title="Draft a reply with AI?"
          description={DRAFT_NOTICE}
          confirmLabel="Draft with AI"
          cancelLabel="Cancel"
          confirmDisabled={disableStart}
          onOpenChange={assist.dismissNotice}
          onConfirm={assist.confirmNotice}
        />
      )}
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

function ReviewedAssistControls({
  live,
  assist,
  actions,
  readiness,
  written,
  disabled,
  disableStart,
  waiting,
  locked,
  draftDescriptionId,
  focus,
  onDiscard,
  invalid,
}: {
  live: ReviewedSession
  assist: ReviewedSuggestions
  actions: ReviewedComposeProps['actions']
  readiness: ReviewLanguageReadiness
  written: boolean
  disabled: boolean
  disableStart: boolean
  waiting: boolean
  locked: boolean
  draftDescriptionId: string | undefined
  focus: () => void
  onDiscard: () => void
  invalid: ReturnType<typeof replyCommentProblem>
}) {
  const { state, editor, session } = live
  const { dirty } = state
  const { screen } = state.base
  const { languageChoices } = assist
  const undo = () => {
    session.supersede()
    if (dirty && invalid && invalid !== 'empty') onDiscard()
    else void editor.undo().then(focus)
  }
  const aiUnavailableReason = assist.target
    ? null
    : 'Choose a supported language to draft a reply.'
  return (
    <div className="flex min-w-0 flex-auto flex-wrap items-center gap-1">
      {written && (
        <ReplyAiMenu
          tone={assist.tone}
          isPrimary
          primaryExplanation="Preview a reply using this property’s settings."
          draftDescriptionId={draftDescriptionId}
          disabled={disableStart}
          aiDisabled={!assist.target}
          aiUnavailableReason={aiUnavailableReason}
          isGenerating={waiting}
          propertyId={screen.propertyId}
          languageChoices={languageChoices}
          reviewLanguageReadiness={readiness}
          onToneChange={assist.onToneChange}
          onRequestAi={() => assist.request()}
        />
      )}
      <LocalReplyControl live={live} assist={assist} disabled={disableStart} />
      <ReviewedLibraryMenu
        editor={editor}
        state={state}
        actions={actions}
        disabled={disableStart}
        languageChoices={languageChoices}
        reviewLanguageReadiness={readiness}
        target={assist.libraryTarget}
        onStart={session.supersede}
        onLoaded={focus}
      />
      {assist.canShorten && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disableStart}
          aria-describedby={draftDescriptionId}
          onClick={assist.shorten}
        >
          Shorter
        </Button>
      )}
      {(state.canUndo || dirty) && !locked && (
        <Button
          size="sm"
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={undo}
        >
          Undo
        </Button>
      )}
    </div>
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
  dialogs: ReturnType<typeof useDraftDialogs>,
  checks: ReturnType<typeof useReplyDraftChecks>,
) {
  const { state, suggestion, canChoose } = live
  const {
    dirty,
    text,
    busy,
    problem,
    base: { reply, screen },
  } = state
  const invalid = replyCommentProblem(text.trim())
  const waiting = isWaiting(suggestion)
  const disabled = isSaving || !!busy || dialogs.deleting || dialogs.discarding
  const protectedText = problem === 'review_only' || problem === 'access'
  const locked = !canChoose || protectedText
  const status = editorSaveStatus(state, locked, invalid)
  useComposerSaveStateReport(status)
  const warnings = reply?.warnings ?? []
  const needsReview = !!(warnings.length || screen.action?.staleSelection) && !dirty
  const reason = submissionReason(text, invalid, checks)
  const origin = reviewedDraftOrigin(state, protectedText)
  const canSubmit = !locked && !needsReview && !invalid && !reason && !disabled
  const disableStart =
    disabled || !canChoose || waiting || (dirty && !!invalid && !protectedText)
  return {
    invalid,
    waiting,
    disabled,
    locked,
    status,
    warnings,
    reason,
    origin,
    canSubmit,
    disableStart,
  }
}

function ReviewedTextField({
  preview,
  live,
  display,
  container,
  field,
  isSaving,
  checks,
}: {
  live: ReviewedSession
  display: ReturnType<typeof useComposerDisplay>
  preview: ReturnType<typeof useReplyPreview>
  container: React.RefObject<HTMLDivElement | null>
  field: React.RefObject<HTMLTextAreaElement | null>
  isSaving: boolean
  checks: ReturnType<typeof useReplyDraftChecks>
}) {
  const { state, session, editor } = live
  const {
    text,
    dirty,
    busy,
    base: { reply },
  } = state
  const { invalid, warnings, disabled, locked } = display
  return (
    <>
      {preview.body ?? (
        <Textarea
          aria-label="Public reply"
          lang={reply?.replyLanguageTag ?? undefined}
          ref={field}
          className={DOCK_TEXTAREA_CLASS}
          placeholder="Write a reply…"
          rows={9}
          value={text}
          aria-invalid={!!invalid && invalid !== 'empty'}
          disabled={
            isSaving || busy === 'submit' || busy === 'remove' || busy === 'repair'
          }
          onChange={(event) => {
            session.supersede()
            editor.type(event.target.value)
          }}
          onBlur={(event) => {
            if (!container.current?.contains(event.relatedTarget)) void editor.flush()
          }}
        />
      )}
      {warnings.length > 0 && (
        <div className="px-3 pb-2">
          <ReplyDetailRepair
            text={reply?.text ?? ''}
            warnings={warnings}
            disabled={disabled || locked || dirty}
            onPreview={editor.previewRepair}
            onResolve={editor.resolveRepair}
          />
        </div>
      )}
      {checks && (
        <div className="px-3 pb-2">
          <ReplyDraftCheckAlerts checks={checks} />
        </div>
      )}
    </>
  )
}

function LiveComposer({
  initial,
  ...props
}: ReviewedComposeProps & { initial: ReviewedBase }) {
  const { actions, detail, caretRequest, isSaving } = props
  const live = useReviewedEditor(initial, props)
  const { state, editor, session, canChoose, available } = live
  const { base, text, busy, problem, dirty } = state
  const { screen, reply } = base
  const dialogs = useDraftDialogs()
  const container = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const written = screen.route === 'written' && available && problem !== 'access'
  const { notice, noticeId } = useDraftDisclosure(session, written)
  const focus = () => {
    requestAnimationFrame(() => {
      if (field.current) putCaretIn(field.current)
    })
  }
  useEffect(() => {
    if (caretRequest && field.current) putCaretIn(field.current)
  }, [caretRequest])
  const checks = useReplyDraftChecks(text, canChoose ? actions.check : undefined)
  const preview = useReplyPreview({
    text,
    propertyName: detail.item.propertyName,
    field,
    caretRequest,
    suggestionVisible: live.suggestion.visible,
  })
  const readiness = reviewLanguageReadiness(detail.reviewText)
  const assist = useReviewedSuggestions(live, readiness, focus, () =>
    draftNoticeInView(notice.current),
  )
  const display = useComposerDisplay(live, isSaving, dialogs, checks)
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
  const onDelete = canDeleteReviewedDraft(reply, locked)
    ? async () => dialogs.setDeleting(true)
    : undefined
  const submit = async () => {
    session.supersede()
    if (await editor.submit())
      toast.success(
        'Submitted for approval — nothing publishes until a manager approves it',
      )
  }
  if (problem === 'access') return <ReviewNotice live={live} displayed={null} />
  return (
    <div ref={container} className={DOCK_SURFACE_CLASS}>
      <DraftConfirmations
        live={live}
        assist={assist}
        written={written}
        disableStart={disableStart}
        locked={locked}
        dialogs={dialogs}
        focus={focus}
      />
      <div
        data-reload-safe={!dirty && !busy && problem !== 'retry'}
        className={DOCK_TEXT_ROW_CLASS}
      >
        {written && (
          <div className="shrink-0 px-3 pt-2">
            <Alert variant="info">
              <AlertDescription ref={notice} id={noticeId}>
                {DRAFT_NOTICE}
              </AlertDescription>
            </Alert>
          </div>
        )}
        <ReviewNotice live={live} displayed={readReviewedScreen(detail)} />
        <ReviewedSuggestion
          live={live}
          assist={assist}
          disabled={disabled || !canChoose}
          draftDescriptionId={draftDescriptionId}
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
          checks={checks}
        />
      </div>
      <div className={DOCK_FOOT_ROW_CLASS}>
        <div hidden={preview.open} className="flex w-full min-w-0 px-1 py-1">
          <ReviewedAssistControls
            live={live}
            assist={assist}
            actions={actions}
            readiness={readiness}
            written={written}
            disabled={disabled}
            disableStart={disableStart}
            waiting={waiting}
            locked={locked}
            draftDescriptionId={draftDescriptionId}
            focus={focus}
            onDiscard={() => dialogs.setDiscarding(true)}
            invalid={invalid}
          />
        </div>
        <div className="w-full min-w-0 border-t px-1 pt-2">
          <ReplyComposerFooter
            preview={preview}
            status={status}
            error={null}
            disabled={disabled}
            isSubmitting={busy === 'submit'}
            canSubmit={canSubmit}
            submitBlockedReason={reason}
            onSubmit={submit}
            onRetrySave={async () => {
              if (await editor.retry()) focus()
            }}
            onDelete={onDelete}
          />
        </div>
      </div>
    </div>
  )
}
