import { stopReplyDraft } from './reply-ai-menu'
import {
  DraftWaitingLines,
  ReplyDraftWaiting,
  draftStepText,
} from './reply-draft-waiting'
import { replyBodyWords, shorterReplyMaxWords } from '#/shared/domain/reply-frame'
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ReplyRecoveryContext,
  useReplyDraftSession,
} from '../reply-draft-session-context'
import type { RecoveredReplyDraft } from '../../contracts'
import { staleTab } from '#/shared/stale-tab/stale-tab'
import { Textarea } from '#/components/ui/textarea'
import type { ReplyTemplateListResultDto as ReplyTemplateListResult } from '#/contexts/reputation/library/contracts'
import { cn } from '#/shared/class-names/utils'
import {
  useDockTextareaClass,
  useDockTextRowClass,
  WRITING_FIELD_UNDER_LABEL_CLASS,
} from './composer-dock-rows'
import { useComposerSaveStateReport } from './composer-mode-row'
import { useIsWritingView } from './composer-presentation'
import {
  hasPropertyDefaultOption,
  languageAction,
  unresolvedLanguageSubmitReason,
} from './reply-assist-language'
import { ReplyComposerFooter, useReplyPreview } from './reply-composer-footer'
import { ReplyDraftOriginTag } from './reply-draft-origin-tag'
import type {
  ReplyLanguageTarget,
  ReviewLanguageReadiness,
} from './reply-language-options'
import {
  ReplySuggestionMoreItems,
  ReplySuggestionNotices,
  ReplySuggestionTool,
  type ReplySuggestionProps,
} from './reply-suggestion-controls'
import { ReplySuggestionPreview, templateInsteadReason } from './reply-suggestion-preview'
import { useAssistMessages } from './writing-assist-messages'
import type { WayOut } from './writing-foot'
import { MessageAction } from './writing-messages'
import { returnCaretAfterWait } from './writing-touch'
import { useReplyComposer } from '#/contexts/reputation/replies/ui/use-reply-composer'
import type {
  LoadedReplyTemplateDraft,
  ReplySuggestionGenerate,
} from './reply-suggestion-contract'
import { ReplyDraftCheckAlerts } from './reply-draft-check-alerts'

export type {
  ReplySuggestionResult,
  ReplyTone,
} from '#/contexts/reputation/replies/ui/use-reply-suggestion'

export type ReplyComposeProps = Readonly<{
  propertyId: string
  propertyName?: string | null
  caretRequest?: number
  initialBodyFrame?: import('#/contexts/reputation/replies/ui/reply-autosave-coordinator').ReplyDraftSnapshot['bodyFrame']
  initialText: string
  initialLanguageTag: string | null
  initialMeasurementBaseReplyRevision?: number | null
  initialMeasurementGenerationId?: string | null
  initialAiGenerated?: boolean
  propertyDefaultReplyLanguage: string | null
  reviewReplyLanguage: string | null
  /** Whether the original review contains enough text for governed detection. */
  reviewLanguageReadiness: ReviewLanguageReadiness
  /** Any command on this reply is in flight: the text and the row wait for it. */
  isSaving: boolean
  /** That command is the submit, so the main button says it is sending. */
  isSubmitting: boolean
  onSaveDraft: (
    text: string,
    provenanceToken?: string,
    replyLanguageTag?: string,
    measurementGenerationId?: string | null,
  ) => Promise<unknown>
  onSubmit: (
    metric?: import('#/contexts/reputation/replies/ui/reply-measurement').BrowserDraftEditMetric,
  ) => Promise<unknown>
  onDelete?: () => Promise<unknown>
  onMeasure?: (
    event: import('#/shared/domain/draft-measurement').DraftMeasurementEvent,
  ) => void
  onGenerateSuggestion?: ReplySuggestionGenerate
  onListTemplates?: (target: ReplyLanguageTarget) => Promise<ReplyTemplateListResult>
  onLoadTemplate?: (
    templateId: string,
    target: ReplyLanguageTarget,
    excludeWordingKeys?: readonly string[],
  ) => Promise<LoadedReplyTemplateDraft>
  onCheckDraft?: (
    text: string,
  ) => Promise<import('#/contexts/reputation/library/contracts').ReplyDraftCheckDto>
}>

const PRIMARY_EXPLANATIONS: Readonly<Record<ReviewLanguageReadiness, string>> = {
  no_review_text: 'A template is recommended because this review has no text.',
  insufficient_language_evidence:
    'A template is recommended because this review is too short to identify its language.',
  detectable: 'AI drafting is recommended because this review has enough specific text.',
}

function templateUnavailableReason(
  hasTarget: boolean,
  canLoadTemplates: boolean,
): string | null {
  if (!hasTarget) {
    return 'Choose a supported reply language before loading a template.'
  }
  return canLoadTemplates ? null : 'The property template library is unavailable.'
}

function aiUnavailableReason(
  hasTarget: boolean,
  canGenerate: boolean,
  readiness: ReviewLanguageReadiness,
): string | null {
  // No language makes AI possible for these reviews, so they never ask for one.
  if (readiness === 'no_review_text') {
    return 'AI drafting needs review text.'
  }
  if (readiness === 'insufficient_language_evidence') {
    return 'AI drafting needs enough review text to verify its language.'
  }
  if (!hasTarget) {
    return 'Choose a supported reply language before drafting with AI.'
  }
  return canGenerate ? null : 'AI drafting is unavailable.'
}

/** Only where a press on `Draft with AI` sends this review to the AI service. */
function explainsDrafting(
  readiness: ReviewLanguageReadiness,
  canGenerate: boolean,
  draftingOn: boolean,
): boolean {
  return readiness === 'detectable' && canGenerate && draftingOn
}

/** What takes the place of the tools in a phone's writing view. */
function draftWayOut(
  ai: ReturnType<typeof useReplyComposer>['ai'],
  isDrafting: boolean,
  disabled: boolean,
): WayOut | null {
  const words = ai.stream.state.slow ? undefined : draftStepText(ai.stream.state)
  if (isDrafting) return { label: 'Stop', run: ai.stop, words }
  return ai.suggestion ? { label: 'Dismiss', run: () => ai.dismiss(), disabled } : null
}

// The dock's TEXT and FOOT rows, and the borderless textarea, live in
// `composer-dock-rows.ts`: every writing surface in the dock — this one, the
// note form and the published-reply editor — draws the same two rows, so the
// geometry that keeps the primary pinned is spelled once.

// fallow-ignore-next-line complexity -- the composer coordinates mutually exclusive product states behind one public surface
export function ReplyCompose(props: ReplyComposeProps) {
  const recovery = useContext(ReplyRecoveryContext)
  const onScreen = useRef<RecoveredReplyDraft | null>(null)
  const state = useReplyComposer(
    {
      initialText: props.initialText,
      initialBodyFrame: props.initialBodyFrame,
      initialLanguageTag: props.initialLanguageTag,
      initialMeasurementBaseReplyRevision: props.initialMeasurementBaseReplyRevision,
      initialMeasurementGenerationId: props.initialMeasurementGenerationId,
      initialAiGenerated: props.initialAiGenerated ?? false,
      propertyLanguage: props.propertyDefaultReplyLanguage,
      reviewLanguage: props.reviewReplyLanguage,
      reviewLanguageReadiness: props.reviewLanguageReadiness,
      onSaveDraft: props.onSaveDraft,
      onSubmit: (metric) =>
        props.onSubmit(metric).catch((error: unknown) => {
          // A refused Submit re-reads the reply. Keep the manager's words
          // available for comparison even if the draft was already saved.
          if (onScreen.current) recovery?.onSubmitFailed(onScreen.current)
          throw error
        }),
      onGenerate: props.onGenerateSuggestion,
      onMeasure: props.onMeasure,
      onListTemplates: props.onListTemplates,
      onLoadTemplate: props.onLoadTemplate,
      onCheckDraft: props.onCheckDraft,
    },
    recovery?.restore,
    recovery?.resumeBase,
  )
  // Row 16: the autosave status is produced HERE and printed in the dock's
  // head, which this component does not render. The hook reports it up through
  // the dock's context and retracts it on unmount (`composer-mode-row.tsx`
  // explains why a context and not a callback threaded through the pane).
  useComposerSaveStateReport(state.autosave.status)
  // `Use draft` unmounts the preview it sits in, taking the focused button
  // with it, and focus fell to `<body>`: a keyboard or screen-reader user's
  // next Tab started from the top of the document (PR 4 review, measured in
  // the `ai-draft-tag` story). Once an adoption this dock asked for has
  // SETTLED — `isAdopting` false and the suggestion gone — the caret goes into
  // the text it produced. Not while adopting: the textarea is disabled then,
  // and a disabled element takes no focus. A failed adoption keeps its
  // preview, and `Use draft` with it, so nothing moves.
  const draftButton = useRef<HTMLButtonElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const remember = recovery?.remember
  // A fallback template saves as ordinary text before the field updates.
  // A personalized suggestion must only be accepted with its provenance.
  const adopting =
    state.ai.isAdopting && state.ai.suggestion?.kind === 'local_fallback'
      ? state.ai.suggestion.draft
      : undefined
  const { status } = state.autosave
  const { text, languageTag } = adopting ?? state.draft
  const selectedLanguage = adopting ? languageTag : state.languageChoices.selectedTag
  // Teardown flushes pending words, including during the debounce. A saved
  // null language is meaningful and must not be changed by a later pick.
  const sentLanguage =
    adopting ||
    (state.sentLanguage === undefined && (status === 'pending' || status === 'saving'))
      ? languageTag
      : state.sentLanguage
  useLayoutEffect(() => {
    const snapshot = { text, selectedLanguage, sentLanguage }
    onScreen.current = snapshot
    remember?.(status === 'idle' || status === 'saved' || !text ? undefined : snapshot)
    return () => {
      onScreen.current = null
    }
  }, [remember, status, text, selectedLanguage, sentLanguage])
  useLayoutEffect(() => {
    if (recovery?.restore && textarea.current) staleTab.noteEdit(textarea.current)
  }, [recovery?.restore])
  const returnCaretAfterAdopt = useRef(false)
  const [moreOpen, setMoreOpen] = useState(false)
  // Opening More prepares the template list it holds.
  const changeMoreOpen = (open: boolean) => {
    if (open) state.templates.prepareMenu()
    setMoreOpen(open)
  }
  const [aiMenuOpen, setAiMenuOpen] = useState(false)
  const unavailableReasonId = useId()
  const { isAdopting, suggestion } = state.ai
  const adopt = () => {
    returnCaretAfterAdopt.current = true
    void state.ai.adopt()
  }
  useEffect(() => {
    if (!returnCaretAfterAdopt.current || isAdopting) return
    returnCaretAfterAdopt.current = false
    if (suggestion === null) returnCaretAfterWait(textarea.current, box.current)
  }, [isAdopting, suggestion])
  const busy = props.isSaving || state.ai.isAdopting || state.templates.isLoading
  // The mounted status announces progress without duplicating the head's save state.
  const waiting = state.ai.isWaiting
  const isWriting = useIsWritingView()
  /** In the same tap as the request: the draft is read without the keyboard. */
  const closeKeyboard = () => {
    if (isWriting) textarea.current?.blur()
  }
  const bodyWords = replyBodyWords(state.draft.text, state.draft.bodyFrame)
  const requestShorter = () => {
    void state.ai.request(undefined, false, undefined, 'shorter', {
      length: 'short',
      maxWords: Math.min(80, shorterReplyMaxWords(bodyWords)),
    })
    closeKeyboard()
  }
  const usesTemplatePath = props.reviewLanguageReadiness !== 'detectable'
  const isDrafting = waiting || (state.ai.isGenerating && !usesTemplatePath)
  const hasText = state.draft.text.trim() !== ''
  const wayOut = draftWayOut(state.ai, isDrafting, busy)
  /** In the writing view a suggestion stands where the text stands. */
  const isReplaced = isWriting && suggestion !== null
  // Without an AI button nothing else shows that the safe template's preview is
  // on its way; a draft session draws its own waiting box.
  const isLoadingTemplate =
    state.templates.isLoading || (usesTemplatePath && state.ai.isGenerating && !waiting)
  const templateBlockedReason = templateUnavailableReason(
    state.target !== null,
    Boolean(props.onListTemplates && props.onLoadTemplate),
  )
  const canGenerate = Boolean(props.onGenerateSuggestion || state.ai.stream.session)
  const aiBlockedReason = aiUnavailableReason(
    state.target !== null,
    canGenerate,
    props.reviewLanguageReadiness,
  )
  // Outside the provider nothing says drafting is off.
  const draftingOn = useReplyDraftSession()?.draftingAvailable ?? true
  const noticeId = useId()
  const draftDescriptionId = explainsDrafting(
    props.reviewLanguageReadiness,
    canGenerate,
    draftingOn,
  )
    ? noticeId
    : undefined
  const primaryExplanation = PRIMARY_EXPLANATIONS[props.reviewLanguageReadiness]
  const { draftOrigin, languageChoices } = state
  const preview = useReplyPreview({
    text: state.draft.text,
    propertyName: props.propertyName,
    field: textarea,
    caretRequest: props.caretRequest,
    suggestionVisible: waiting || state.ai.isGenerating || !!suggestion,
  })

  const suggestionProps: ReplySuggestionProps = {
    draftButtonRef: draftButton,
    draftDescriptionId,
    primaryMode: usesTemplatePath ? 'template' : 'ai',
    primaryExplanation,
    tone: state.ai.tone,
    disabled: busy,
    templateDisabled: templateBlockedReason !== null,
    aiDisabled: aiBlockedReason !== null,
    templateUnavailableReason: templateBlockedReason,
    aiUnavailableReason: aiBlockedReason,
    isGenerating: state.ai.isGenerating || waiting,
    isLoadingTemplate,
    isListingTemplates: state.templates.isListing,
    hasTarget: state.target !== null,
    hasAiDraft: state.hasAiDraft,
    hasText,
    aiError: state.ai.error,
    aiBusyUntil: state.ai.busyUntil,
    onRetryAi: state.ai.retry,
    aiOffersTemplate: state.ai.offersTemplate,
    onUseTemplateInstead: () => {
      void state.ai.requestTemplate()
      closeKeyboard()
    },
    bodyWordCount: bodyWords,
    onShorter: requestShorter,
    templateError: state.templates.error,
    errorFixTarget: state.ai.errorFixTarget,
    propertyId: props.propertyId,
    templates: state.templates.templates,
    recommendedTemplateId: state.templates.library?.recommendedTemplateId ?? null,
    recommendedReason: state.templates.library?.recommendedReason ?? null,
    templateLanguageTag: state.templates.library?.groups[0]?.languageGroup ?? null,
    languageChoices,
    reviewLanguageReadiness: props.reviewLanguageReadiness,
    onToneChange: state.ai.changeTone,
    onRequestAi: (tone, trigger) => {
      const request = state.ai.requestAi(tone, trigger)
      closeKeyboard()
      return request
    },
    onPrepareTemplateMenu: state.templates.prepareMenu,
    onLoadRecommended: state.templates.loadRecommended,
    onLoadTemplate: state.templates.load,
    onLoadLocalSafe: state.templates.loadLocalSafe,
  }
  // The language is chosen in whichever menu this review has. A preview has neither, so it
  // makes room for them first.
  const chooseLanguage = () => {
    preview.hide()
    if (usesTemplatePath) changeMoreOpen(true)
    else setAiMenuOpen(true)
  }
  const needsLanguage =
    languageChoices.isAutoDetecting &&
    state.submitBlockedReason ===
      unresolvedLanguageSubmitReason(hasPropertyDefaultOption(languageChoices.options))
  const assistMessages = useAssistMessages({
    ...suggestionProps,
    text: state.draft.text,
    unavailableReasonId,
    hasSuggestion: suggestion !== null,
    toolsComeNext: !hasText && !wayOut && !preview.open,
    slowDraft:
      isDrafting && state.ai.stream.state.slow
        ? draftStepText(state.ai.stream.state)
        : null,
    templateInstead: templateInsteadReason(
      suggestion,
      props.propertyDefaultReplyLanguage,
    ),
    onChooseLanguage: chooseLanguage,
    onOpenTemplates: () => changeMoreOpen(true),
  })
  const textClass = useDockTextareaClass()
  const textRowClass = useDockTextRowClass()

  return (
    // The slot's column, transparent to the region's bound: `min-h-0 grow
    // basis-auto` is the chain `reply-composer.tsx` hangs the 60 % cap on, and
    // the text row below is where it finally lands.
    //
    // WHERE THE LANGUAGE WENT (row 17). There is no language row above the box
    // any more, and no alert. The picker only ever chose between two targets —
    // `ReplyLanguageTarget` is exactly `property_default | review_language`
    // (`reply-language-options.ts`) — and the server reads the choice only for
    // the two assist actions: the template library is filtered by the target's
    // `templateGroup` (`reply-template-operations.ts:137`) and a loaded
    // template stamps `replyLanguageTag` (`:304`); an AI draft is stamped the
    // same way (`ai-suggested-draft-store.server.ts:360`); a hand-typed draft only
    // records it (`reply-operations.server.ts:325`) and nothing reads it at publish.
    // So the choice rides inside `Draft with AI ▾` (`Write in`) and above the
    // templates in More (`Templates in`), and the result tag at the top of the
    // text names the language the assist action actually used.
    //
    // The client does read it for a hand-typed reply — automatic detection
    // stops autosave and Submit. The menus keep the selection available, the
    // preview names the language it was drafted in, and Submit is described by
    // why it is refused while the language is unresolved (`submitBlockedReason`).
    <div ref={box} className="flex min-h-0 grow basis-auto flex-col">
      <div data-reload-safe={state.autosave.reloadSafe} className={textRowClass}>
        <p role="status" className="sr-only">
          {(isWriting ? isDrafting : waiting) ? draftStepText(state.ai.stream.state) : ''}
        </p>
        {isWriting && isDrafting && !hasText && <DraftWaitingLines />}
        {waiting && !isWriting && (
          <div className="px-3 pt-2.5">
            <ReplyDraftWaiting
              state={state.ai.stream.state}
              onStop={() => stopReplyDraft(state.ai.stop, draftButton)}
              onTemplates={() => changeMoreOpen(true)}
            />
          </div>
        )}
        {state.ai.suggestion && (
          // The preview's own box stays: it is a proposal ABOUT the text, not
          // the text, and the dashed/solid vocabulary of the dock does not
          // apply to it. Inset to the text's 12 px so the two line up. In the writing
          // view it takes the place of the text instead.
          <div className={isWriting ? 'contents' : 'px-3 pt-2.5'}>
            <ReplySuggestionPreview
              suggestion={state.ai.suggestion}
              frame={state.ai.stream.state.frame}
              propertyLanguage={props.propertyDefaultReplyLanguage}
              disabled={busy}
              isAdopting={state.ai.isAdopting}
              replaces={hasText}
              onAdopt={adopt}
              onDismiss={state.ai.dismiss}
            />
          </div>
        )}
        {draftOrigin && !isReplaced && (
          <ReplyDraftOriginTag
            origin={draftOrigin}
            languageChoices={languageChoices}
            canRegenerate={
              Boolean(props.onGenerateSuggestion) &&
              props.reviewLanguageReadiness === 'detectable'
            }
            disabled={busy || preview.open}
            onRegenerate={(languageTag) => void state.regenerateIn(languageTag)}
            onAnotherWording={state.anotherWording ?? undefined}
            anotherWordingNeedsConfirmation={state.anotherWordingNeedsConfirmation}
          />
        )}
        {/* Announced, not printed: the tag above already SHOWS which template
            loaded, in which language. The status stays so a screen reader still
            hears the load complete — and it is mounted unconditionally with its
            text behind the condition, because a live region inserted together
            with its first message is announced by nobody. */}
        <p role="status" className="sr-only">
          {state.templates.loadedMessage}
        </p>
        {preview.body}
        <Textarea
          hidden={preview.open || isReplaced}
          ref={textarea}
          aria-label="Public reply"
          dir="auto"
          className={cn(
            textClass,
            draftOrigin && (isWriting ? WRITING_FIELD_UNDER_LABEL_CLASS : 'pt-1'),
            isWriting && isDrafting && 'placeholder:text-transparent',
          )}
          placeholder="Write a reply…"
          value={state.draft.text}
          rows={9}
          aria-invalid={state.overLimit}
          disabled={props.isSaving || state.ai.isAdopting || state.templates.isLoading}
          onChange={(event) => state.updateText(event.target.value)}
          onBlur={state.flushOnBlur}
        />
        {state.draftChecks && !isReplaced ? (
          <div className={cn('flex flex-col gap-2 pb-2', isWriting ? 'px-4' : 'px-3')}>
            <ReplyDraftCheckAlerts checks={state.draftChecks} />
          </div>
        ) : null}
      </div>
      <ReplyComposerFooter
        preview={preview}
        status={state.autosave.status}
        error={state.autosave.error}
        canSubmit={state.canSubmit}
        submitBlockedReason={state.submitBlockedReason}
        disabled={busy}
        isSubmitting={props.isSubmitting}
        onRetrySave={state.autosave.retry}
        onSubmit={state.submit}
        tools={
          <ReplySuggestionTool
            {...suggestionProps}
            unavailableReasonId={unavailableReasonId}
            open={aiMenuOpen}
            onOpenChange={setAiMenuOpen}
          />
        }
        moreItems={<ReplySuggestionMoreItems {...suggestionProps} />}
        notices={
          <ReplySuggestionNotices
            {...suggestionProps}
            unavailableReasonId={unavailableReasonId}
            showUnavailableReason={!preview.open}
          />
        }
        moreOpen={moreOpen}
        onMoreOpenChange={changeMoreOpen}
        undo={state.historyCount > 0 ? { run: state.undo, opensDialog: false } : null}
        onDelete={props.onDelete ? () => state.deleteDraft(props.onDelete!) : undefined}
        writing={{
          blockedReason: state.textProblem,
          blockedAction: needsLanguage && (
            <MessageAction onPress={chooseLanguage}>
              {languageAction(languageChoices.options)}
            </MessageAction>
          ),
          messages: assistMessages,
          wayOut,
          isDrafting,
          adopt: suggestion && { run: adopt, pending: isAdopting, disabled: busy },
        }}
      />
    </div>
  )
}
