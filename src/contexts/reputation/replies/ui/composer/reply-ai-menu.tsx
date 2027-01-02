import { useId, type ReactNode } from 'react'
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
  MENU_COLLISION_PADDING_PX,
} from '#/components/ui/dropdown-menu'
import { ExplainInfo } from '#/components/ui/explain-trigger'
import { useIsWritingView } from './composer-presentation'
import {
  hasPropertyDefaultOption,
  replyLanguageMenuEntries,
  selectedReplyLanguageName,
} from './reply-assist-language'
import {
  AssistSectionLabel,
  LanguageRow,
  PropertyLanguageMissingItem,
  SelectedMark,
} from './reply-assist-menu-parts'
import type { ReviewLanguageReadiness } from './reply-language-options'
import type { ReplyLanguageChoices } from '#/contexts/reputation/replies/ui/use-reply-composer'
import type { ReplySuggestionFixTarget } from './reply-suggestion-contract'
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
  /** The visible line that says `aiUnavailableReason`; the caller draws it. */
  unavailableReasonId?: string
  /** Actions on the adopted AI draft, drawn first in the menu. */
  draftItems?: ReactNode
  /** The box holds words. In a phone's writing view `Draft with AI` is then in the menu. */
  hasText?: boolean
  /** Set where a message outside opens the menu too. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** The last request was refused until a setting changes. */
  errorFixTarget?: ReplySuggestionFixTarget | null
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

const DRAFT_NOTICE_LABEL = 'How AI drafting works'
const DRAFT_NOTICE =
  'The AI service that can also analyze your reviews reads this one, with contact details and the customer’s name removed. It may write a draft and fix it once. If that fails, or for some serious or unclear reviews, it may offer a template or leave the reply to you. Nothing is published on its own.'

const TONE_LABEL: Readonly<Record<ReplyTone, string>> = {
  professional: 'Professional',
  friendly: 'Friendly',
  casual: 'Casual',
}

const TONES = Object.keys(TONE_LABEL) as ReadonlyArray<ReplyTone>

/** Why the row's first tool cannot be used, in words under it. */
export function AiUnavailableReason({
  id,
  children,
}: Readonly<{ id: string; children: ReactNode }>) {
  return (
    <p id={id} className="basis-full px-1.5 text-xs text-muted-foreground">
      {children}
    </p>
  )
}

/** `Draft with AI`. In a phone's writing view it is there only while the box is empty. */
function DraftButton({
  buttonRef,
  variant,
  describedBy,
  ...props
}: ReplyAiMenuProps &
  Readonly<{
    buttonRef?: React.Ref<HTMLButtonElement>
    variant: 'default' | 'outline'
    describedBy: string | undefined
  }>) {
  return (
    <Button
      ref={buttonRef}
      type="button"
      size="sm"
      variant={variant}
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
  )
}

/** The (i) beside what sends the review to AI, described by the same words under `id`. */
export function DraftNotice({ id }: Readonly<{ id: string }>) {
  return (
    <ExplainInfo label={DRAFT_NOTICE_LABEL} descriptionId={id}>
      {DRAFT_NOTICE}
    </ExplainInfo>
  )
}

function AiMenuContent({
  entries,
  offersDraftItem,
  ...props
}: ReplyAiMenuProps &
  Readonly<{
    entries: ReturnType<typeof replyLanguageMenuEntries>
    /** The button is not there, so the menu starts a draft too. */
    offersDraftItem: boolean
  }>) {
  const toneLabelId = useId()
  const writeInLabelId = useId()
  const { languageChoices } = props
  return (
    <DropdownMenuContent
      align="start"
      collisionPadding={MENU_COLLISION_PADDING_PX}
      className="w-72 max-w-[calc(100vw-1rem)]"
    >
      {offersDraftItem || props.draftItems ? (
        <>
          <DropdownMenuGroup>
            {offersDraftItem && (
              <DropdownMenuItem
                aria-describedby={props.draftDescriptionId}
                onSelect={() => void props.onRequestAi(undefined, 'draft')}
              >
                Draft with AI
              </DropdownMenuItem>
            )}
            {props.draftItems}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
        </>
      ) : null}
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
  )
}

/**
 * Filled only where a press sends the review to AI, which is what the notice explains. After
 * a refusal that a setting has to fix, the strongest button must not ask for it again.
 */
function sendsReview(props: ReplyAiMenuProps): boolean {
  return (
    !props.aiDisabled &&
    !props.aiUnavailableReason &&
    !props.errorFixTarget &&
    props.draftDescriptionId !== undefined
  )
}

/**
 * `Draft with AI ▾` (plan v2.1 row 17). The dropdown holds the actions on the
 * adopted draft and everything a draft is made WITH: the `Tone` group, then — below a separator — the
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
 *
 * In a phone's writing view this is the filled tool while the box is empty. Once it holds
 * words the chevron alone is left, as `AI ▾`. It is the same button in every state, so an
 * open menu stays open and its focus has somewhere to return to.
 */
export function ReplyAiMenu({ draftButtonRef, ...props }: ReplyAiMenuProps) {
  const isWriting = useIsWritingView()
  const isMenuOnly = isWriting && props.hasText === true
  const isFilled = isWriting && !isMenuOnly && sendsReview(props)
  const variant = isFilled ? 'default' : 'outline'
  const offersDraftItem = isMenuOnly && !props.aiDisabled
  const reasonId = useId()
  const { languageChoices } = props
  const entries = replyLanguageMenuEntries(
    languageChoices.options,
    languageChoices.selectedTag,
  )
  const languageName = selectedReplyLanguageName(entries)
  const unavailableId = props.aiUnavailableReason ? props.unavailableReasonId : undefined
  const describedBy = props.isGenerating ? reasonId : unavailableId

  return (
    <>
      <div className="inline-flex items-center gap-1">
        <ButtonGroup filled={isFilled}>
          {!isMenuOnly && (
            <DraftButton
              {...props}
              buttonRef={draftButtonRef}
              variant={variant}
              describedBy={describedBy}
            />
          )}
          <DropdownMenu open={props.open} onOpenChange={props.onOpenChange}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size={isMenuOnly ? 'sm' : 'icon-sm'}
                variant={variant}
                iconBelow={isMenuOnly ? '@tight' : undefined}
                disabled={props.disabled}
                aria-label={`AI tone and language: ${TONE_LABEL[props.tone]}${languageName ? `, ${languageName}` : ''}`}
                aria-describedby={describedBy}
              >
                {isMenuOnly && (
                  <>
                    <Sparkles aria-hidden="true" />
                    <span className="@max-[22.5rem]:hidden">AI</span>
                  </>
                )}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <AiMenuContent
              {...props}
              entries={entries}
              offersDraftItem={offersDraftItem}
            />
          </DropdownMenu>
        </ButtonGroup>
        {props.draftDescriptionId && <DraftNotice id={props.draftDescriptionId} />}
      </div>
      {props.isGenerating && (
        <span id={reasonId} className="sr-only">
          A reply is being drafted. Press Stop to stop waiting.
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
