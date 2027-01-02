import { useId } from 'react'
import { LayoutTemplate } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { DropdownMenuGroup, DropdownMenuItem } from '#/components/ui/dropdown-menu'
import { useIsWritingView } from './composer-presentation'
import {
  hasPropertyDefaultOption,
  offersTemplateSwitch,
  replyLanguageEntryText,
  replyLanguageMenuEntries,
  templateLanguageOptions,
  type ReplyLanguageMenuEntry,
} from './reply-assist-language'
import {
  AssistSectionLabel,
  PropertyLanguageMissingItem,
  SelectedMark,
} from './reply-assist-menu-parts'
import {
  languageDisplayName,
  type ReviewLanguageReadiness,
} from './reply-language-options'
import type { ReplyLanguageChoices } from '#/contexts/reputation/replies/ui/use-reply-composer'
import type { ReplyAssistScope } from '#/contexts/reputation/replies/ui/use-reply-suggestion'
import { cn } from '#/shared/class-names/utils'

type TemplateOption = Readonly<{ id: string; title: string }>

export type ReplyTemplateButtonProps = Readonly<{
  /** Why a template is the recommended path — the button's tooltip. */
  primaryExplanation: string
  /** The composer is busy (saving, generating, adopting, loading a template). */
  disabled: boolean
  templateDisabled: boolean
  templateUnavailableReason: string | null
  /** The visible line that says `templateUnavailableReason`; the caller draws it. */
  unavailableReasonId: string
  isLoadingTemplate: boolean
  /** The box holds words: in a phone's writing view the filled button is then `Send`. */
  hasText?: boolean
  onLoadRecommended: () => Promise<void>
}>

export type ReplyTemplateMenuItemsProps = Readonly<{
  /** The list is being read. Nothing else waits for it. */
  isListingTemplates: boolean
  /** Whether the draft's language is one a template can be asked for in. */
  hasTarget: boolean
  propertyId: string
  /** The library for the CURRENT language target (`useReplyTemplate().templates`). */
  templates: ReadonlyArray<TemplateOption>
  recommendedTemplateId: string | null
  recommendedReason: string | null
  /**
   * The language group the server returned that library in
   * (`ReplyTemplateListResult.groups[0].languageGroup`), or `null` while none
   * is loaded. The list is named by THIS, not by the selection: a
   * `review_language` target falls back to the property default's templates
   * whenever the review's language is unrecorded
   * (`reply-template-operations.ts:82-93`), and naming that list after the
   * selection printed `Templates in Turkish` over Bulgarian templates.
   */
  templateLanguageTag: string | null
  /**
   * `useReplyComposer().languageChoices`: the options, the selected tag, and
   * `updateLanguage`, which returns the scope it committed.
   */
  languageChoices: ReplyLanguageChoices
  /** Selects which sentence explains a missing property default. */
  reviewLanguageReadiness: ReviewLanguageReadiness
  /**
   * `useReplyTemplate().prepareMenu`, with the scope `updateLanguage` returned
   * when the switch changed the target in the same event.
   */
  onPrepareTemplateMenu: (scope?: Pick<ReplyAssistScope, 'target'>) => void
  onLoadTemplate: (templateId: string, title: string) => Promise<void>
  onLoadLocalSafe: () => Promise<void>
}>

type SwitchProps = Readonly<{
  entries: ReadonlyArray<ReplyLanguageMenuEntry>
  onSwitch: (languageTag: string) => void
}>

/**
 * `Templates in` — the canvas's `.mseg`: a muted track with the languages
 * side by side, the selected one raised on the background with a check. A row
 * of segments rather than two more stacked rows, because stacked rows directly
 * above the template titles would read as two more templates; a track reads as
 * a filter on the list under it, which is what it is.
 *
 * They are still menu ITEMS (Radix roving focus: arrow keys walk the segments
 * and then the list, and typeahead keeps working), each with `aria-current`
 * and a name that carries the source — visible `Turkish`, accessible
 * `Turkish · review language` (the visible word leads the name, WCAG 2.5.3).
 * The same row height as every menu item below `md` (the item's own touch height).
 *
 * `onSelect` prevents Radix's close-on-select: the point of switching is to
 * watch the list below re-scope, so the menu stays open.
 */
function TemplateLanguageSwitch({ entries, onSwitch }: SwitchProps) {
  return (
    <div className="mx-2 mb-1 flex flex-wrap gap-0.5 rounded-md bg-muted p-0.5">
      {entries.map((entry) => (
        <DropdownMenuItem
          key={entry.tag}
          disabled={entry.disabledReason !== null}
          aria-current={entry.isSelected ? 'true' : undefined}
          aria-label={replyLanguageEntryText(entry)}
          className={cn(
            'flex-1 justify-center gap-1 px-2 py-1 text-xs font-medium text-muted-foreground',
            entry.isSelected && 'bg-background text-foreground shadow-xs',
          )}
          onSelect={(event) => {
            event.preventDefault()
            if (!entry.isSelected) onSwitch(entry.tag)
          }}
        >
          {entry.isSelected && <SelectedMark className="size-3.5" />}
          {entry.name}
        </DropdownMenuItem>
      ))}
    </div>
  )
}

/**
 * The `Templates` group of the reply's More menu (plan v2.1 row 17). Top to
 * bottom: the `Templates in` language switch, the template list for that
 * language, `Local safe template`.
 *
 * The switch sits at the TOP because it scopes what follows. Templates are
 * per-language — the library is filtered by the target's `templateGroup`
 * (`reply-template-operations.ts:137`) and a loaded template stamps its
 * language on the draft (`:304`) — so switching calls `updateLanguage` and
 * then `onPrepareTemplateMenu` with the scope it returned, and the list reloads
 * for the new language while the menu is still open. The scope is passed
 * rather than read from the next render because `updateLanguage` only
 * schedules its state: `prepareMenu` called bare in the same handler would
 * still fetch for the language just left (`use-reply-template.ts`, the
 * target-change effect and `prepareMenu`).
 *
 * The switch offers only languages the LIBRARY can be filtered by
 * (`templateLanguageOptions`): the property default and a review language the
 * server recorded. This comment used to claim the reload kept a Bulgarian
 * template off a draft tagged Turkish; it did not. The server resolves a
 * `review_language` target from the review's recorded language and falls back
 * to the property default otherwise (`reply-template-operations.ts:82-93`), the
 * review's language is never recorded, and so `Turkish` (detected by an AI
 * draft) and `Detect automatically` both listed the Bulgarian templates — the
 * latter while silently stopping autosave and Submit. With one such language, in
 * use, there is nothing to switch to and the switch is not drawn; the list is
 * then headed by the language the server actually returned it in.
 *
 * During the reload the list for the new target is empty and
 * `isListingTemplates` is true, so the existing loading row shows; an empty
 * library keeps the existing empty row.
 *
 * A draft saved in a language that is neither (the property changed its own
 * since) has no target, so nothing was listed and nothing can be loaded: the
 * list is left out rather than called empty, and the switch is drawn even for
 * one language (`offersTemplateSwitch`).
 */
export function ReplyTemplateMenuItems(props: ReplyTemplateMenuItemsProps) {
  const switchLabelId = useId()
  const listLabelId = useId()
  const { languageChoices } = props
  const entries = replyLanguageMenuEntries(
    templateLanguageOptions(
      languageChoices.options,
      languageChoices.isReviewLanguageRecorded,
    ),
    languageChoices.selectedTag,
  )
  const hasSwitch = offersTemplateSwitch(entries, props.hasTarget)
  const listLanguage = languageDisplayName(props.templateLanguageTag)
  const listName = listLanguage ? `Templates in ${listLanguage}` : 'Templates'
  const switchLanguage = (languageTag: string) =>
    props.onPrepareTemplateMenu(languageChoices.updateLanguage(languageTag))
  const { templates } = props

  return (
    <>
      {hasSwitch && (
        <DropdownMenuGroup aria-labelledby={switchLabelId}>
          <AssistSectionLabel id={switchLabelId}>Templates in</AssistSectionLabel>
          <TemplateLanguageSwitch entries={entries} onSwitch={switchLanguage} />
        </DropdownMenuGroup>
      )}
      {!hasPropertyDefaultOption(languageChoices.options) && (
        <PropertyLanguageMissingItem
          propertyId={props.propertyId}
          reviewLanguageReadiness={props.reviewLanguageReadiness}
          isAutoDetecting={languageChoices.isAutoDetecting}
        />
      )}
      {props.hasTarget && (
        <DropdownMenuGroup aria-label={listName}>
          {/* Without a switch the list says its language in words: the
            heading is the one place in the menu that names it. */}
          {!hasSwitch && listLanguage !== null && (
            <AssistSectionLabel id={listLabelId}>{listName}</AssistSectionLabel>
          )}
          {templates.map((template) => (
            <DropdownMenuItem
              key={template.id}
              aria-label={
                template.id === props.recommendedTemplateId && props.recommendedReason
                  ? `${template.title} · ${props.recommendedReason}`
                  : undefined
              }
              onSelect={() => void props.onLoadTemplate(template.id, template.title)}
            >
              <span className="min-w-0 flex-1">{template.title}</span>
              {template.id === props.recommendedTemplateId && props.recommendedReason ? (
                <span className="text-xs text-muted-foreground">
                  · {props.recommendedReason}
                </span>
              ) : null}
            </DropdownMenuItem>
          ))}
          {templates.length === 0 && (
            <DropdownMenuItem disabled>
              {props.isListingTemplates
                ? 'Loading property templates…'
                : 'No library templates for this review'}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      )}
      <DropdownMenuItem
        disabled={!props.hasTarget}
        onSelect={() => void props.onLoadLocalSafe()}
      >
        Local safe template
      </DropdownMenuItem>
    </>
  )
}

/**
 * One tap loads the recommended template: the first tool where a review has no
 * text, or too little of it, for an AI draft.
 */
export function ReplyTemplateButton(props: ReplyTemplateButtonProps) {
  const isWriting = useIsWritingView()
  const isFilled = isWriting && !props.hasText && !props.templateDisabled
  return (
    <Button
      type="button"
      size="sm"
      variant={isFilled ? 'default' : 'outline'}
      // Blocked-with-a-reason is `aria-disabled`, not `disabled`: a natively
      // disabled button leaves the tab order and takes its
      // `aria-describedby` with it, so the one sentence saying why this
      // tool is unavailable could never be reached — the rule the Submit
      // primary (`reply-composer-footer.tsx`) and the reply actions follow.
      // `disabled` stays for an in-flight write, which has nothing to say,
      // and for a block that somehow arrives without its sentence.
      disabled={
        props.disabled || (props.templateDisabled && !props.templateUnavailableReason)
      }
      aria-disabled={props.templateDisabled || undefined}
      title={props.primaryExplanation}
      aria-describedby={
        props.templateUnavailableReason ? props.unavailableReasonId : undefined
      }
      onClick={() => {
        if (props.templateDisabled) return
        void props.onLoadRecommended()
      }}
    >
      <LayoutTemplate
        aria-hidden="true"
        className={isWriting && props.hasText ? '@max-[22.5rem]:hidden' : undefined}
      />
      {props.isLoadingTemplate ? 'Loading…' : 'Template'}
    </Button>
  )
}
