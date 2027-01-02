// The foot of the reviewed reply box: what this box puts in the row that every reply box
// shares, and in a phone's writing view in the message above it.
import { useId, useState, type ComponentProps } from 'react'
import { DropdownMenuItem } from '#/components/ui/dropdown-menu'
import type { replyCommentProblem } from '#/shared/google-provider-control/reply-comment'
import { AiUnavailableReason, DraftNotice, ReplyAiMenu } from './reply-ai-menu'
import { ReplyComposerFooter } from './reply-composer-footer'
import type { ReviewLanguageReadiness } from './reply-language-options'
import type { ReviewedBase } from './reviewed-acknowledgement'
import { LibraryStatusLine, useReviewedLibraryMenu } from './reviewed-library-menu'
import { NOTICE } from './reviewed-notice'
import {
  languageChange,
  LocalReplyControl,
  LocalReplyItems,
  localSuggestionGap,
  SuggestionMoreItems,
  suggestionProgressText,
} from './reviewed-suggestion-controls'
import { useIsWritingView } from './composer-presentation'
import { useCurrentProblem } from './use-current-problem'
import type { ReviewedComposeProps, ReviewedSession } from './use-reviewed-editor'
import type { ReviewedSuggestions } from './use-reviewed-suggestions'
import type { WayOut } from './writing-foot'
import { MessageAction, type WritingMessage } from './writing-messages'

type FootProps = Pick<
  ComponentProps<typeof ReplyComposerFooter>,
  | 'preview'
  | 'status'
  | 'canSubmit'
  | 'submitBlockedReason'
  | 'isSubmitting'
  | 'onSubmit'
  | 'onRetrySave'
  | 'onDelete'
>

/** The same way on where AI drafts nothing. */
const EMPTIED = 'Undo or write something first.'

/**
 * Why "Draft with AI" has to wait, in the words shown beside it. The writing view offers the
 * way on with them, and for an emptied reply that is `Undo`, whatever else is missing.
 */
function draftWaitsFor(
  hasTarget: boolean,
  cleared: boolean,
  isWriting: boolean,
): string | null {
  if (!hasTarget && !(isWriting && cleared))
    return 'Choose a supported language to draft a reply.'
  return cleared ? 'Undo or write something before drafting with AI.' : null
}

/** What takes the place of the tools in a phone's writing view. */
function suggestionWayOut(
  { suggestion, session }: ReviewedSession,
  disabled: boolean,
  draftDescriptionId: string | undefined,
): WayOut | null {
  const { visible, phase } = suggestion
  if (!visible || phase === 'failed' || phase === 'idle') return null
  const run = () => session.dismiss()
  if (phase === 'running')
    return { label: 'Stop', run, disabled, words: suggestionProgressText(suggestion) }
  // More asks AI for another one only once there is one.
  const explains = phase === 'ready' && draftDescriptionId !== undefined
  return {
    label: 'Dismiss',
    run,
    disabled,
    beside: explains && <DraftNotice id={draftDescriptionId} />,
  }
}

/** A draft that stopped before there was a suggestion, with the one way on. */
function suggestionMessage(
  { suggestion, session, state }: ReviewedSession,
  disabled: boolean,
  openTemplates: () => void,
): WritingMessage {
  const key = 'suggestion'
  const { visible, phase, reason } = suggestion
  if (!visible || phase === 'running' || phase === 'ready' || phase === 'idle')
    return { key, text: state.problem === 'preview' ? NOTICE.preview : null }
  const said = { key, text: suggestionProgressText(suggestion), isAnswer: true }
  if (phase === 'choice')
    return {
      ...said,
      quiet: true,
      action: (
        <MessageAction disabled={disabled} onPress={session.choose}>
          Preview a checked template
        </MessageAction>
      ),
    }
  if (phase === 'disconnected')
    return {
      ...said,
      action: (
        <MessageAction disabled={disabled} onPress={session.reconnect}>
          Reconnect
        </MessageAction>
      ),
    }
  return {
    ...said,
    action: (reason === null || reason === 'unavailable' || reason === 'deferred') && (
      <MessageAction onPress={openTemplates}>Use a template</MessageAction>
    ),
  }
}

/**
 * The draft and the templates share one line, which answers what was pressed last. Templates
 * that failed stay failed until they are opened again, so that message goes once a draft is
 * asked for, or answers. A later failure comes first, and when it is over the draft's message
 * is back: its button is nowhere else.
 */
function useSuggestionMessages(
  suggestion: WritingMessage,
  { visible, phase }: ReviewedSession['suggestion'],
  { text, failed, isInView }: ReturnType<typeof useReviewedLibraryMenu>['status'],
  between: readonly WritingMessage[],
): readonly WritingMessage[] {
  const unanswered = useCurrentProblem(failed ? text : null, visible)
  const failure = useCurrentProblem(unanswered, visible && phase !== 'running')
  const library: WritingMessage = {
    key: 'library',
    text: failed ? failure : text,
    quiet: !failed,
    unseen: !isInView,
  }
  return failure === null
    ? [suggestion, ...between, library]
    : [library, { ...suggestion, isAnswer: false }, ...between]
}

/** The ways to the saved reply that the dock offers in a notice over the text. */
function LostSaveItems({
  live,
  displayed,
}: Readonly<{ live: ReviewedSession; displayed: ReviewedBase['screen'] | null }>) {
  const isWriting = useIsWritingView()
  const { state, editor } = live
  if (!isWriting || state.problem !== 'retry') return null
  return (
    <DropdownMenuItem
      disabled={state.busy !== null}
      onSelect={() => void editor.reviewLatest(displayed === null, displayed)}
    >
      {displayed ? 'Use latest saved reply' : 'Refresh review'}
    </DropdownMenuItem>
  )
}

/** The reply's tool row, with what this editor puts in it. */
// fallow-ignore-next-line complexity -- one foot coordinates the states of the saved reply, the suggestion and the template library
export function ReviewedFoot({
  live,
  assist,
  actions,
  readiness,
  written,
  disabled,
  disableStart,
  savesBeside,
  waiting,
  locked,
  draftDescriptionId,
  focus,
  onDiscard,
  invalid,
  savedReason,
  displayed,
  ...footer
}: FootProps & {
  live: ReviewedSession
  assist: ReviewedSuggestions
  actions: ReviewedComposeProps['actions']
  readiness: ReviewLanguageReadiness
  written: boolean
  disabled: boolean
  disableStart: boolean
  /** A save runs, and only what it would refuse is disabled by it. */
  savesBeside: boolean
  waiting: boolean
  locked: boolean
  draftDescriptionId: string | undefined
  focus: () => void
  onDiscard: () => void
  invalid: ReturnType<typeof replyCommentProblem>
  /** Why the saved words cannot be sent. The dock says it over or under the text. */
  savedReason: string | null
  displayed: ReviewedBase['screen'] | null
}) {
  const { state, editor, session, suggestion, canChoose } = live
  const { dirty } = state
  const { screen } = state.base
  const { languageChoices } = assist
  const isWriting = useIsWritingView()
  const [moreOpen, setMoreOpen] = useState(false)
  const [aiMenuOpen, setAiMenuOpen] = useState(false)
  const unavailableReasonId = useId()
  const library = useReviewedLibraryMenu({
    editor,
    state,
    actions,
    disabled: disableStart || savesBeside,
    languageChoices,
    reviewLanguageReadiness: readiness,
    target: assist.libraryTarget,
    onStart: session.supersede,
    onLoaded: focus,
  })
  const changeMoreOpen = (open: boolean) => {
    if (open) library.openList()
    setMoreOpen(open)
  }
  // Undoing words that cannot be saved removes them for good, so it asks first.
  const discards = dirty && !!invalid && invalid !== 'empty'
  const undo = () => {
    session.supersede()
    if (discards) onDiscard()
    else void editor.undo().then(focus)
  }
  // An emptied box waits for the manager: a draft would otherwise be written over
  // a saved reply they may still want back.
  const cleared = dirty && invalid === 'empty' && !locked
  const aiUnavailableReason = draftWaitsFor(Boolean(assist.target), cleared, isWriting)
  const hasText = state.text.trim() !== ''
  const cannotChoose = disabled || !canChoose
  const wayOut = suggestionWayOut(live, cannotChoose, draftDescriptionId)
  const toolsComeNext = !hasText && wayOut === null && !footer.preview?.open
  const messages = useSuggestionMessages(
    suggestionMessage(live, cannotChoose, () => changeMoreOpen(true)),
    suggestion,
    library.status,
    [
      {
        key: 'unavailable',
        id: unavailableReasonId,
        text: written
          ? aiUnavailableReason
          : cleared
            ? EMPTIED
            : localSuggestionGap(screen),
        quiet: true,
        unseen: !toolsComeNext,
        action: cleared ? (
          <MessageAction disabled={disabled} onPress={undo}>
            Undo
          </MessageAction>
        ) : (
          written && (
            <MessageAction onPress={() => setAiMenuOpen(true)}>
              Choose language
            </MessageAction>
          )
        ),
      },
      { key: 'language', text: languageChange(live), quiet: true },
    ],
  )
  const local = { live, assist, disabled: disableStart, hasText }
  return (
    <>
      {library.confirmation}
      <ReplyComposerFooter
        {...footer}
        error={null}
        disabled={disabled}
        tools={
          <>
            {written && (
              <ReplyAiMenu
                tone={assist.tone}
                isPrimary
                primaryExplanation="Preview a reply using this property’s settings."
                draftDescriptionId={draftDescriptionId}
                disabled={disableStart}
                aiDisabled={!assist.target}
                aiUnavailableReason={aiUnavailableReason}
                unavailableReasonId={unavailableReasonId}
                hasText={hasText}
                open={aiMenuOpen}
                onOpenChange={setAiMenuOpen}
                draftItems={
                  assist.canShorten ? (
                    <DropdownMenuItem
                      disabled={disableStart}
                      aria-describedby={draftDescriptionId}
                      onSelect={assist.shorten}
                    >
                      Shorter
                    </DropdownMenuItem>
                  ) : undefined
                }
                isGenerating={waiting}
                propertyId={screen.propertyId}
                languageChoices={languageChoices}
                reviewLanguageReadiness={readiness}
                onToneChange={assist.onToneChange}
                onRequestAi={() => assist.request()}
              />
            )}
            <LocalReplyControl {...local} cleared={cleared} />
          </>
        }
        moreItems={
          <>
            <LostSaveItems live={live} displayed={displayed} />
            <SuggestionMoreItems
              live={live}
              assist={assist}
              disabled={cannotChoose}
              draftDescriptionId={draftDescriptionId}
            />
            {library.items}
            <LocalReplyItems {...local} />
          </>
        }
        notices={
          <>
            {written && aiUnavailableReason && !footer.preview?.open && (
              <AiUnavailableReason id={unavailableReasonId}>
                {aiUnavailableReason}
              </AiUnavailableReason>
            )}
            <LibraryStatusLine status={library.status} />
          </>
        }
        moreOpen={moreOpen}
        onMoreOpenChange={changeMoreOpen}
        undo={
          (state.canUndo || dirty) && !locked
            ? { run: undo, opensDialog: discards }
            : null
        }
        deleteOpensDialog
        deleteWaits={savesBeside}
        writing={{
          saveProblem: state.problem === 'retry' ? NOTICE.retry : null,
          blockedReason: savedReason,
          messages,
          wayOut,
          isDrafting: suggestion.visible && suggestion.phase === 'running',
          adopt:
            suggestion.visible && suggestion.preview
              ? {
                  run: () => void assist.accept(),
                  pending: state.busy === 'adopt',
                  disabled: cannotChoose,
                }
              : null,
        }}
      />
    </>
  )
}
