import { useId } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { ButtonGroup } from '#/components/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import {
  hasPropertyDefaultOption,
  replyLanguageMenuEntries,
  selectedReplyLanguageName,
} from './reply-assist-language'
import {
  AssistSectionLabel,
  LanguageRow,
  MENU_COLLISION_PADDING_PX,
  PropertyLanguageMissingItem,
  SelectedMark,
} from './reply-assist-menu-parts'
import type { ReviewLanguageReadiness } from './reply-language-options'
import type { ReplyLanguageChoices } from '#/contexts/reputation/replies/ui/use-reply-composer'
import type { ReplyTone } from '#/contexts/reputation/replies/ui/use-reply-suggestion'

export type ReplyAiMenuProps = Readonly<{
  draftButtonRef?: React.Ref<HTMLButtonElement>
  draftDescriptionId?: string
  tone: ReplyTone
  /** Whether AI drafting is the recommended path for this review. */
  isPrimary: boolean
  /**
   * Why the recommended path is recommended — the recommended control's
   * tooltip (v1 row 8: no longer printed as prose in the resting composer).
   */
  primaryExplanation: string
  /** The composer is busy (saving, generating, adopting, loading a template). */
  disabled: boolean
  aiDisabled: boolean
  aiUnavailableReason: string | null
  isGenerating: boolean
  propertyId: string
  /**
   * `useReplyComposer().languageChoices`: the options, the selected tag, and
   * `updateLanguage`, which returns the scope it committed.
   */
  languageChoices: ReplyLanguageChoices
  /** Selects which sentence explains a missing property default. */
  reviewLanguageReadiness: ReviewLanguageReadiness
  onToneChange: (tone: ReplyTone) => void
  onRequestAi: (
    tone?: ReplyTone,
    trigger?: 'draft' | 'try_again' | 'shorter' | 'tone',
  ) => Promise<void>
}>

export const TONE_LABEL: Readonly<Record<ReplyTone, string>> = {
  professional: 'Professional',
  friendly: 'Friendly',
  casual: 'Casual',
}

export const TONES = Object.keys(TONE_LABEL) as ReadonlyArray<ReplyTone>

/**
 * `Draft with AI ▾` (plan v2.1 row 17). The dropdown holds everything the
 * draft is made WITH: the `Tone` group, then — below a separator — the
 * `Write in` group, one row per `ReplyLanguageOption`. The language used to be
 * a select of its own in the composer chrome (`reply-language-select.tsx`);
 * it moved here because the server reads it only for the two assist actions —
 * see `reply-assist-language.ts` for the file:line evidence. The rows are
 * `LanguageRow`, shared with the template menu's language switch.
 *
 * The CHEVRON is disabled only while the composer is busy, never by
 * `aiDisabled`. One of the reasons AI drafting is unavailable is "Choose a
 * supported reply language before drafting with AI"
 * (`reply-editor-compose.tsx`, `aiUnavailableReason`), and the language is now
 * inside this menu: a chevron disabled by that reason would lock the only door
 * to its fix. The primary half carries `aiDisabled` and its reason.
 */
export function ReplyAiMenu({ draftButtonRef, ...props }: ReplyAiMenuProps) {
  const reasonId = useId()
  const toneLabelId = useId()
  const writeInLabelId = useId()
  const { languageChoices } = props
  const entries = replyLanguageMenuEntries(
    languageChoices.options,
    languageChoices.selectedTag,
  )
  const languageName = selectedReplyLanguageName(entries)
  const reason = props.isGenerating
    ? 'A reply is being drafted. Press Stop to stop waiting.'
    : props.aiUnavailableReason
  const describedBy = reason ? reasonId : undefined

  return (
    <>
      <ButtonGroup>
        <Button
          ref={draftButtonRef}
          type="button"
          size="sm"
          variant="outline"
          // Blocked-with-a-reason is `aria-disabled`, not `disabled`: a natively
          // disabled button leaves the tab order and takes its
          // `aria-describedby` with it, so the one sentence saying why this
          // tool is unavailable could never be reached — the rule the Submit
          // primary (`reply-composer-footer.tsx`) and the reply actions follow.
          // `disabled` stays for an in-flight write, which has nothing to say,
          // and for a block that somehow arrives without its sentence.
          disabled={props.disabled || (props.aiDisabled && !props.aiUnavailableReason)}
          aria-disabled={props.aiDisabled || props.isGenerating || undefined}
          title={props.isPrimary ? props.primaryExplanation : undefined}
          aria-describedby={
            [describedBy, props.draftDescriptionId].filter(Boolean).join(' ') || undefined
          }
          onClick={() => {
            if (props.aiDisabled || props.isGenerating) return
            void props.onRequestAi(undefined, 'draft')
          }}
        >
          <Sparkles aria-hidden="true" />
          <span>{props.isGenerating ? 'Drafting…' : 'Draft with AI'}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-w-(--control-touch)"
              disabled={props.disabled}
              aria-label={`AI tone and language: ${TONE_LABEL[props.tone]}${languageName ? `, ${languageName}` : ''}`}
              aria-describedby={describedBy}
            >
              <span className="@max-xs/reply-workspace:sr-only">Tone</span>
              {languageName && (
                <span className="hidden @lg/reply-workspace:inline">
                  · {languageName}
                </span>
              )}
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            collisionPadding={MENU_COLLISION_PADDING_PX}
            className="w-72 max-w-[calc(100vw-1rem)]"
          >
            <DropdownMenuGroup aria-labelledby={toneLabelId}>
              <AssistSectionLabel id={toneLabelId}>Tone</AssistSectionLabel>
              {TONES.map((tone) => (
                <DropdownMenuItem
                  key={tone}
                  aria-current={tone === props.tone ? 'true' : undefined}
                  onSelect={() => props.onToneChange(tone)}
                >
                  {TONE_LABEL[tone]}
                  {tone === props.tone && <SelectedMark className="ml-auto" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup aria-labelledby={writeInLabelId}>
              <AssistSectionLabel id={writeInLabelId}>Write in</AssistSectionLabel>
              {entries.map((entry) => (
                <LanguageRow
                  key={entry.tag}
                  entry={entry}
                  updateLanguage={(tag) => languageChoices.updateLanguage(tag)}
                />
              ))}
              {!hasPropertyDefaultOption(languageChoices.options) && (
                <PropertyLanguageMissingItem
                  propertyId={props.propertyId}
                  reviewLanguageReadiness={props.reviewLanguageReadiness}
                  isAutoDetecting={languageChoices.isAutoDetecting}
                />
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
      {reason && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  )
}

/** Stop removes its button; return keyboard focus to the drafting control. */
export function stopReplyDraft(
  stop: () => void,
  button: React.RefObject<HTMLButtonElement | null>,
) {
  stop()
  button.current?.focus()
}
