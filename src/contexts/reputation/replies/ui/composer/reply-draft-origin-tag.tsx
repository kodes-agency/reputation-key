import { ChevronDown, Globe2, ShieldCheck, Sparkles } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MENU_COLLISION_PADDING_PX,
} from '#/components/ui/dropdown-menu'
import { cn } from '#/shared/class-names/utils'
import { WRITING_LABEL_CLASS, WRITING_LABEL_GLYPH_CLASS } from './composer-dock-rows'
import { useIsWritingView } from './composer-presentation'
import { replyLanguageMenuEntries } from './reply-assist-language'
import type { ReplyDraftOrigin } from './reply-draft-origin'
import {
  regenerateChoices,
  replyDraftOriginParts,
  type ReplyDraftOriginParts,
} from './reply-draft-origin-view'
import type { ReplyLanguageChoices } from '#/contexts/reputation/replies/ui/use-reply-composer'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { PHONE_TOUCH_PAD } from '#/components/ui/touch-pad'

type Props = Readonly<{
  origin: ReplyDraftOrigin
  languageChoices: ReplyLanguageChoices
  draftDescriptionId?: string
  /**
   * Whether an AI request can run at all: a generator is wired and the review
   * has enough text for the governed language check. The composer's own
   * `aiUnavailableReason` is NOT reused — one of its reasons is "choose a
   * supported reply language", which a regenerate row answers itself by
   * naming the language it acts in.
   */
  canRegenerate: boolean
  /** The composer is busy (saving, generating, adopting, loading a template). */
  disabled: boolean
  /**
   * Request a fresh AI draft in `languageTag` WITHOUT selecting it — the
   * composer's `regenerateIn`; the language commits only if the preview is
   * adopted (`regenerateScope`, `reply-composer-transitions.ts`).
   */
  onRegenerate: (languageTag: string) => void
  onAnotherWording?: () => Promise<void>
  anotherWordingNeedsConfirmation?: boolean
}>

/**
 * The canvas's `.aitag`: 12 px medium, `10px 12px 0` of inset so it lines up
 * with the text under it (whose own top inset the composer drops to 4 px
 * while a tag is shown). The separating spaces sit OUTSIDE the quiet spans for
 * the reason `reply-ai-menu.tsx`'s `LanguageRow` records: accessible names are
 * computed per element and trimmed, so a space inside the span is lost and the
 * name reads `AI draft· Bulgarian`.
 */
const TAG_CLASS =
  'inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 self-start px-3 pt-2.5 text-xs font-medium'

/** A phone's writing view has the height for one line of it, on the 16 px edge. */
const WRITING_TAG_CLASS = `inline-flex max-w-full min-w-0 items-start self-start pl-4 ${WRITING_LABEL_CLASS}`

const TRIGGER_CLASS =
  'rounded-sm text-(--accent) hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50'
/** The line may not grow in the writing view, so the tap area is drawn around it. */
const TRIGGER_SIZE = { dock: 'pb-0.5 max-md:min-h-11', writing: PHONE_TOUCH_PAD }

function QuietPart({ text }: Readonly<{ text: string | null }>) {
  if (text === null) return null
  return (
    <>
      {' '}
      <span className="font-normal text-muted-foreground">· {text}</span>
    </>
  )
}

function TagWords({ parts }: Readonly<{ parts: ReplyDraftOriginParts }>) {
  const isWriting = useIsWritingView()
  return (
    <span className={isWriting ? 'min-w-0 truncate' : 'min-w-0 wrap-anywhere'}>
      {parts.kind}
      <QuietPart text={parts.title} />
      <QuietPart text={parts.language} />
    </span>
  )
}

/**
 * Row 18 — what the draft in the box was made FROM, in which language.
 *
 * `AI draft · Bulgarian ▾` is a menu trigger whose rows regenerate in the
 * OTHER target (`regenerateChoices`). A row asks without committing: the tag
 * and text keep naming the draft's current language while the preview (which
 * names its own) is open. `Template · <title> · Bulgarian` is
 * plain text: a template has no "other language" of the same template — the
 * list is per-language (`reply-template-operations.ts:137`) — so the way to a
 * Turkish template is the `Templates in` switch above the templates in More.
 *
 * Colour follows the contract's rule that purple is interactive-only: the AI
 * trigger takes the accent ink because it IS a control; the template tag, and
 * an AI tag with nothing to offer, are facts and print in the foreground.
 *
 * An AI tag becomes plain text rather than an empty or all-disabled menu when
 * nothing can be regenerated — no generator, a review too short for the
 * language check, or no second target (a property with no review language to
 * offer). A trigger that opens onto nothing is a control that lies about
 * being one. The plan's row names only the menu; this is the case it did not
 * draw, recorded in the PR report.
 *
 * The trigger's focus ring is INSET: the tag sits flush with the text row's
 * scroller, whose `overflow` clips anything drawn outside it, so an outer ring
 * lost its top and left edges (measured: a 3 px ring at the scrollport edge).
 *
 * Mobile: the one tappable thing on this line is a 44 px target (`TRIGGER_SIZE`), and the
 * menu's rows are 44 px like every other assist menu row.
 */
export function ReplyDraftOriginTag(props: Props) {
  const parts = replyDraftOriginParts(props.origin)
  const { languageChoices } = props
  const isWriting = useIsWritingView()
  const tagClass = isWriting ? WRITING_TAG_CLASS : TAG_CLASS
  const glyphClass = isWriting ? WRITING_LABEL_GLYPH_CLASS : 'size-3.5 shrink-0'
  const choices = regenerateChoices(
    replyLanguageMenuEntries(languageChoices.options, languageChoices.selectedTag),
    props.origin.languageTag,
  )
  const isMenu =
    props.origin.kind === 'ai_draft' && props.canRegenerate && choices.length > 0
  const Glyph = props.origin.kind === 'ai_draft' ? Sparkles : ShieldCheck

  if (!isMenu) {
    return (
      <div className={cn('flex items-center gap-2', isWriting ? 'pr-2' : 'flex-wrap')}>
        <p className={cn(tagClass, 'text-foreground', isWriting && 'self-center')}>
          <Glyph aria-hidden="true" className={glyphClass} />
          <TagWords parts={parts} />
        </p>
        {props.origin.kind === 'template' &&
        props.origin.templateId &&
        props.onAnotherWording ? (
          props.anotherWordingNeedsConfirmation ? (
            <ConfirmationDialog
              trigger={
                <Button type="button" size="xs" variant="ghost" disabled={props.disabled}>
                  Another wording
                </Button>
              }
              title="Replace your edits?"
              description="Loading another wording replaces the text you edited."
              cancelLabel="Keep edits"
              confirmLabel="Load another wording"
              pendingLabel="Loading…"
              tone="neutral"
              onConfirm={props.onAnotherWording}
            />
          ) : (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={props.disabled}
              onClick={() => void props.onAnotherWording?.()}
            >
              Another wording
            </Button>
          )
        ) : null}
      </div>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        disabled={props.disabled}
        className={`${tagClass} ${TRIGGER_CLASS} ${TRIGGER_SIZE[isWriting ? 'writing' : 'dock']}`}
      >
        <Glyph aria-hidden="true" className={glyphClass} />
        <TagWords parts={parts} />
        <ChevronDown
          aria-hidden="true"
          className={cn('size-3.5 shrink-0', isWriting && 'mt-0.5')}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={MENU_COLLISION_PADDING_PX}
        className="w-72 max-w-[calc(100vw-1rem)]"
      >
        {choices.map((choice) => (
          <DropdownMenuItem
            key={choice.tag}
            aria-describedby={props.draftDescriptionId}
            onSelect={() => props.onRegenerate(choice.tag)}
          >
            <Globe2 aria-hidden="true" />
            <span className="min-w-0">
              {choice.label}
              {choice.source !== null && (
                <>
                  {' '}
                  <span className="text-muted-foreground">· {choice.source}</span>
                </>
              )}
            </span>
            {/* No check mark: none of these rows is the current language —
                `regenerateChoices` removed that one. */}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
