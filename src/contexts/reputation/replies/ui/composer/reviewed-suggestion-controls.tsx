import { useId, type ReactNode } from 'react'
import { ChevronDown, ShieldCheck, Sparkles } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { AssistSectionLabel } from './reply-assist-menu-parts'
import { SITUATION_LABEL } from '../../../library/ui/reply-scenario-situations'
import { languageDisplayName } from './reply-language-options'
import type { PreviewState } from './reviewed-preview-session'
import type { ReviewedSession } from './use-reviewed-editor'
import type { ReviewedSuggestions } from './use-reviewed-suggestions'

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
 * so this stays a button in the tool row.
 */
export function LocalReplyControl({ live, assist, disabled }: Controls) {
  const screen = localScreen(live)
  if (!screen?.localReason || screen.targets.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={disabled}>
          Choose language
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
export function LocalReplyItems({ live, assist, disabled }: Controls) {
  const labelId = useId()
  const screen = localScreen(live)
  if (!screen || screen.localReason) return null
  return (
    <>
      <DropdownMenuItem disabled={disabled} onSelect={() => void assist.request()}>
        Preview reply
      </DropdownMenuItem>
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

function LocalSuggestionNotice({
  screen,
}: {
  screen: ReviewedSession['state']['base']['screen']
}) {
  const code = screen.localReason
  if (!code || (code === 'choose_language' && screen.targets.length)) return null
  const gap = code === 'choose_language'
  return (
    <p className="px-3 pt-2 text-sm text-muted-foreground">
      {gap
        ? screen.route === 'short_phrase'
          ? reason.phrase_style_unavailable
          : reason.unavailable
        : reason[code]}
    </p>
  )
}

function suggestionProgressText({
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

export function ReviewedSuggestion({
  live,
  assist,
  disabled,
  draftDescriptionId,
}: Controls & Readonly<{ draftDescriptionId?: string }>) {
  const { suggestion, session, state } = live
  const { phase, visible, preview, request } = suggestion
  const { screen, reply } = state.base
  if (!visible) return <LocalSuggestionNotice screen={screen} />
  const dismiss = (
    <Button
      size="sm"
      type="button"
      variant="ghost"
      disabled={disabled}
      onClick={session.dismiss}
    >
      {phase === 'running' ? 'Stop' : 'Dismiss'}
    </Button>
  )
  if (!preview || !request)
    return <SuggestionProgress live={live} disabled={disabled} dismiss={dismiss} />
  const writer = preview.status === 'writer_preview'
  const newLanguage =
    reply?.replyLanguageTag && reply.replyLanguageTag !== preview.languageTag
  const options = {
    target: preview.target,
    targetTag: preview.languageTag,
    tone: request.tone,
    includeContact: request.includeContact,
  }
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
        {newLanguage && (
          <p className="text-sm text-muted-foreground">
            The language changed. Check the signature and contact details in this version
            before using it.
          </p>
        )}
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
                {preview.overrides.map((option) => (
                  <DropdownMenuItem
                    key={option}
                    aria-describedby={draftDescriptionId}
                    onSelect={() =>
                      void assist.request({
                        ...options,
                        trigger: 'override',
                        override: option,
                      })
                    }
                  >
                    {SITUATION_LABEL[option]}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem
                  aria-describedby={draftDescriptionId}
                  onSelect={() =>
                    void assist.request({
                      ...options,
                      trigger: 'contact',
                      includeContact: false,
                    })
                  }
                >
                  Omit contact details
                </DropdownMenuItem>
                <DropdownMenuItem
                  aria-describedby={draftDescriptionId}
                  onSelect={() =>
                    void assist.request({
                      ...options,
                      trigger: 'contact',
                      includeContact: true,
                    })
                  }
                >
                  Use confirmed contact if available
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {dismiss}
        </div>
      </section>
    </div>
  )
}
