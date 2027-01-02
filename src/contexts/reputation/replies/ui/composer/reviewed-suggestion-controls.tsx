import { useId, type ReactNode } from 'react'
import { ChevronDown, Languages, ShieldCheck, Sparkles } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { useIsWritingView } from './composer-presentation'
import { AssistSectionLabel } from './reply-assist-menu-parts'
import { DraftWaitingLines } from './reply-draft-waiting'
import { SITUATION_LABEL } from '../../../library/ui/reply-scenario-situations'
import { languageDisplayName } from './reply-language-options'
import type { PreviewState } from './reviewed-preview-session'
import type { ReviewedSession } from './use-reviewed-editor'
import type { ReviewedSuggestions } from './use-reviewed-suggestions'
import { WritingSuggestion } from './writing-suggestion'

type Controls = Readonly<{
  live: ReviewedSession
  assist: ReviewedSuggestions
  disabled: boolean
}>
const stage = {
  reading: 'Reading the review…',
  waiting: 'Waiting for a drafting slot…',
  writing: 'Writing a reply…',
  checking: 'Checking the reply…',
  template_choice: 'Checking the template…',
}
const reason: Record<NonNullable<PreviewState['reason']>, string> = {
  changed: 'The review or reply changed. Check the latest version before trying again.',
  unavailable:
    'No suggestion is available. You can write your own reply or choose a template.',
  choose_language: 'Choose a language for the reply.',
  phrase_opening_unavailable:
    'No approved short reply matches your opening. You can write a reply or choose a template.',
  phrase_style_unavailable: 'No approved short reply matches your settings.',
  shorter_unavailable:
    'We couldn’t keep your signature choice. Your draft hasn’t changed.',
  in_progress:
    'This draft was already requested. Check the current reply before trying again.',
  expired: 'This suggestion expired. Request a fresh preview.',
  cancelled: 'Drafting stopped.',
  deferred: 'Drafting is busy. You can try again later or write your own reply.',
  review_required: 'Review the current reply before trying again.',
}

function localScreen(live: ReviewedSession) {
  const { screen } = live.state.base
  return screen.route === 'rating' || screen.route === 'short_phrase' ? screen : null
}

type Language = ReviewedSession['state']['base']['screen']['targets'][number]

const inLanguage = (assist: ReviewedSuggestions, tag: Language) => () =>
  void assist.request({ trigger: 'language', target: { kind: 'explicit', tag } })

/**
 * Where a language must be chosen first nothing else on the screen asks for it,
 * so this stays a button in the tool row. In a phone's writing view it is the filled one
 * while the box is empty, and a glyph once there are words; where nothing has to be chosen
 * `Preview reply` takes its place. Over an emptied reply neither is filled: that one waits
 * for the manager.
 */
export function LocalReplyControl({
  live,
  assist,
  disabled,
  hasText,
  cleared,
}: Controls & Readonly<{ hasText: boolean; cleared: boolean }>) {
  const isWriting = useIsWritingView()
  const screen = localScreen(live)
  if (!screen) return null
  const variant = isWriting && !hasText && !cleared ? 'default' : 'outline'
  if (!screen.localReason)
    return isWriting && !hasText ? (
      <Button
        type="button"
        size="sm"
        variant={variant}
        disabled={disabled}
        onClick={() => void assist.request()}
      >
        Preview reply
      </Button>
    ) : null
  if (screen.targets.length === 0) return null
  const isGlyph = isWriting && hasText
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={variant}
          disabled={disabled}
          aria-label={isGlyph ? 'Choose language' : undefined}
        >
          {isGlyph ? <Languages aria-hidden="true" /> : 'Choose language'}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {screen.targets.map((tag) => (
          <DropdownMenuItem key={tag} onSelect={inLanguage(assist, tag)}>
            {languageDisplayName(tag)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** `Preview reply` and `Preview in`, in the reply's More menu. */
export function LocalReplyItems({
  live,
  assist,
  disabled,
  hasText,
}: Controls & Readonly<{ hasText: boolean }>) {
  const isButton = useIsWritingView() && !hasText
  const labelId = useId()
  const screen = localScreen(live)
  if (!screen || screen.localReason) return null
  return (
    <>
      {!isButton && (
        <DropdownMenuItem disabled={disabled} onSelect={() => void assist.request()}>
          Preview reply
        </DropdownMenuItem>
      )}
      {screen.targets.length > 0 && (
        <DropdownMenuGroup aria-labelledby={labelId}>
          <AssistSectionLabel id={labelId}>Preview in</AssistSectionLabel>
          {screen.targets.map((tag) => (
            <DropdownMenuItem
              key={tag}
              disabled={disabled}
              onSelect={inLanguage(assist, tag)}
            >
              {languageDisplayName(tag)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      )}
    </>
  )
}

/** Why there is nothing to preview for this review, or null. */
export function localSuggestionGap(
  screen: ReviewedSession['state']['base']['screen'],
): string | null {
  const code = screen.localReason
  if (!code || (code === 'choose_language' && screen.targets.length)) return null
  if (code !== 'choose_language') return reason[code]
  return screen.route === 'short_phrase'
    ? reason.phrase_style_unavailable
    : reason.unavailable
}

export function suggestionProgressText({
  phase,
  step,
  reason: refusal,
}: ReviewedSession['suggestion']) {
  switch (phase) {
    case 'choice':
      return 'The AI draft didn’t pass the checks. A template is available for this review.'
    case 'disconnected':
      return 'Drafting was interrupted. Reconnect to the same request.'
    case 'failed':
      return reason[refusal ?? 'unavailable']
    default:
      return stage[step ?? 'reading']
  }
}

function SuggestionProgress({
  live,
  disabled,
  dismiss,
}: Pick<Controls, 'live' | 'disabled'> & { dismiss: ReactNode }) {
  const { suggestion, session } = live
  const { phase } = suggestion
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 pt-2">
      <p role="status" className="min-w-0 flex-auto text-sm">
        {suggestionProgressText(suggestion)}
      </p>
      {phase === 'choice' && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={session.choose}
        >
          Preview a checked template
        </Button>
      )}
      {phase === 'disconnected' && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={session.reconnect}
        >
          Reconnect
        </Button>
      )}
      {dismiss}
    </div>
  )
}

/** The suggestion on screen, with what a request for another one keeps of it. */
function shownSuggestion({ suggestion }: ReviewedSession) {
  const { visible, preview, request } = suggestion
  if (!visible || !preview || !request) return null
  return {
    preview,
    writer: preview.status === 'writer_preview',
    options: {
      target: preview.target,
      targetTag: preview.languageTag,
      tone: request.tone,
      includeContact: request.includeContact,
    },
  }
}

/** Said where a suggestion is not in the language of the words it would replace. */
export function languageChange(live: ReviewedSession): string | null {
  const shown = shownSuggestion(live)
  const saved = live.state.base.reply?.replyLanguageTag
  return shown && saved && saved !== shown.preview.languageTag
    ? 'The language changed. Check the signature and contact details in this version before using it.'
    : null
}

type SuggestionControls = Controls & Readonly<{ draftDescriptionId?: string }>

/** The choices of `Adjust draft`: another situation, or the contact details. */
function AdjustDraftItems({
  live,
  assist,
  disabled,
  draftDescriptionId,
}: SuggestionControls) {
  const shown = shownSuggestion(live)
  if (!shown) return null
  const { preview, options } = shown
  return (
    <>
      {preview.overrides.map((option) => (
        <DropdownMenuItem
          key={option}
          disabled={disabled}
          aria-describedby={draftDescriptionId}
          onSelect={() =>
            void assist.request({ ...options, trigger: 'override', override: option })
          }
        >
          {SITUATION_LABEL[option]}
        </DropdownMenuItem>
      ))}
      {[false, true].map((includeContact) => (
        <DropdownMenuItem
          key={String(includeContact)}
          disabled={disabled}
          aria-describedby={draftDescriptionId}
          onSelect={() =>
            void assist.request({ ...options, trigger: 'contact', includeContact })
          }
        >
          {includeContact ? 'Use confirmed contact if available' : 'Omit contact details'}
        </DropdownMenuItem>
      ))}
    </>
  )
}

/** In a phone's writing view these stand in More, over the templates. */
export function SuggestionMoreItems(props: SuggestionControls) {
  const isWriting = useIsWritingView()
  const labelId = useId()
  const shown = shownSuggestion(props.live)
  if (!isWriting || !shown) return null
  return (
    <>
      <DropdownMenuItem
        disabled={props.disabled}
        aria-describedby={props.draftDescriptionId}
        onSelect={() =>
          void props.assist.request({ ...shown.options, trigger: 'try_again' })
        }
      >
        Try again
      </DropdownMenuItem>
      {shown.writer && (
        <DropdownMenuGroup aria-labelledby={labelId}>
          <AssistSectionLabel id={labelId}>Adjust draft</AssistSectionLabel>
          <AdjustDraftItems {...props} />
        </DropdownMenuGroup>
      )}
      <DropdownMenuSeparator />
    </>
  )
}

/**
 * The same in a phone's writing view: a suggestion stands where the text stands, AI at work
 * leaves three lines in an empty box, and the row and its message say the rest.
 */
function WritingReviewedSuggestion({
  live,
  hasText,
}: Readonly<{ live: ReviewedSession; hasText: boolean }>) {
  const shown = shownSuggestion(live)
  const { suggestion } = live
  const isRunning = suggestion.visible && suggestion.phase === 'running'
  return (
    <>
      <p role="status" className="sr-only">
        {isRunning ? suggestionProgressText(suggestion) : ''}
      </p>
      {isRunning && !hasText && <DraftWaitingLines />}
      {shown && (
        <WritingSuggestion
          isAi={shown.writer}
          language={languageDisplayName(shown.preview.languageTag)}
          languageTag={shown.preview.languageTag}
          situation={SITUATION_LABEL[shown.preview.scenario]}
          replaces={hasText}
        >
          {shown.preview.text}
        </WritingSuggestion>
      )}
    </>
  )
}

export function ReviewedSuggestion(
  props: SuggestionControls & Readonly<{ hasText: boolean }>,
) {
  const { live, assist, disabled, draftDescriptionId } = props
  const isWriting = useIsWritingView()
  const { suggestion, session, state } = live
  if (isWriting) return <WritingReviewedSuggestion live={live} hasText={props.hasText} />
  if (!suggestion.visible) {
    const gap = localSuggestionGap(state.base.screen)
    return gap && <p className="px-3 pt-2 text-sm text-muted-foreground">{gap}</p>
  }
  const dismiss = (
    <Button
      size="sm"
      type="button"
      variant="ghost"
      disabled={disabled}
      onClick={session.dismiss}
    >
      {suggestion.phase === 'running' ? 'Stop' : 'Dismiss'}
    </Button>
  )
  const shown = shownSuggestion(live)
  if (!shown)
    return <SuggestionProgress live={live} disabled={disabled} dismiss={dismiss} />
  const { preview, writer, options } = shown
  const newLanguage = languageChange(live)
  return (
    <div className="px-3 pt-2.5">
      <section
        aria-label="Draft suggestion"
        className="flex min-w-0 flex-col gap-2 rounded-lg border bg-muted/30 p-3"
      >
        <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
          {writer ? (
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
          ) : (
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
          )}
          <span>
            {writer ? 'AI suggestion' : 'Template'} ·{' '}
            {languageDisplayName(preview.languageTag)}
          </span>
          <span className="text-muted-foreground">
            · {SITUATION_LABEL[preview.scenario]}
          </span>
        </div>
        {newLanguage && <p className="text-sm text-muted-foreground">{newLanguage}</p>}
        <div
          lang={preview.languageTag}
          dir="auto"
          tabIndex={0}
          role="region"
          aria-label="Suggested reply"
          className="max-h-[28svh] overflow-y-auto overscroll-contain text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {preview.text}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            pending={state.busy === 'adopt'}
            pendingLabel="Saving…"
            onClick={() => void assist.accept()}
          >
            Use draft
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            aria-describedby={draftDescriptionId}
            onClick={() => void assist.request({ ...options, trigger: 'try_again' })}
          >
            Try again
          </Button>
          {writer && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="sm" variant="ghost" disabled={disabled}>
                  Adjust draft
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <AdjustDraftItems {...props} />
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {dismiss}
        </div>
      </section>
    </div>
  )
}
