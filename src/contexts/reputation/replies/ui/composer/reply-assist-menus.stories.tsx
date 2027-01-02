// The dock's assist tools — `Draft with AI ▾`, the `Template` button, the
// template items of More and the error line — rendered in the reply's footer
// without the composer around them.
//
// Plan v2.1 rows 17-18: the reply language left the composer chrome and lives
// inside both menus (`Write in` under `Tone`; `Templates in` at the top of the
// template list in More), and the `Property reply language not set` alert became a row
// in each. The template switch is narrowed to languages the library can
// actually filter (`templateLanguageOptions`). These stories prove the menus'
// STRUCTURE and BEHAVIOUR — roles,
// names, `aria-current`, what a pick calls and what it does not — without the
// composer around them, so they hold while `reply-editor-compose.tsx` is being
// rewired and keep holding after.
//
// The Storybook Vitest project compiles no Tailwind (contract), so the phone
// collapse — both primaries to 36 px glyph squares with their words `sr-only`
// — is inert here and no play asserts a class or a pixel. What a 390 twin
// DOES prove is the claim worth making: nothing is removed below `md`, the
// words stay in the DOM as the accessible names, so the same plays pass.
//
// The composer's `languageChoices` is a stateful value (`use-reply-composer.ts`,
// `ReplyLanguageChoices`); `Harness` stands in for it with the same shape — the
// real `replyLanguageOptions`, a selected tag in state, and an `updateLanguage`
// that returns the scope it committed, built from the real
// `targetForReplyLanguage`.
import { useId, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { withPermissions } from '../../../../../../.storybook/AuthedRouterDecorator'
import { paneWidthDecorator } from '../../../../../../.storybook/PaneWidthDecorator'
import {
  AUTO_DETECT_REVIEW_LANGUAGE,
  replyLanguageOptions,
  targetForReplyLanguage,
} from './reply-language-options'
import { ReplyComposerFooter } from './reply-composer-footer'
import {
  ReplySuggestionMoreItems,
  ReplySuggestionNotices,
  ReplySuggestionTool,
  type ReplySuggestionProps,
} from './reply-suggestion-controls'
import {
  chooseFromMore,
  closeMenu,
  expectReadable,
  openAiMenu,
  openMore,
} from './reply-tools.stories.play'
import type { ReplyLanguageChoices } from '#/contexts/reputation/replies/ui/use-reply-composer'

const PANE_WIDTH_PX = 720
const PHONE_WIDTH_PX = 390
const PHONE = {
  paneWidth: PHONE_WIDTH_PX,
  viewport: { defaultViewport: 'mobileStaff' },
} as const

const BULGARIAN = 'bg-Cyrl'
const TURKISH = 'tr-Latn-TR'

type TemplateOption = Readonly<{ id: string; title: string }>

/**
 * The library per language. The harness hands the controls the list for the
 * SELECTED language, which is what `useReplyTemplate().templates` does once
 * the reload a switch triggers has landed — so a play can watch the list below
 * the switch re-scope.
 */
const TEMPLATES_BY_TAG: Readonly<Record<string, ReadonlyArray<TemplateOption>>> = {
  [BULGARIAN]: [{ id: 'tpl-bg-1', title: 'Благодарност за чистотата' }],
  [TURKISH]: [{ id: 'tpl-tr-1', title: 'Temizlik için teşekkürler' }],
}

type HarnessProps = Omit<
  ReplySuggestionProps,
  'languageChoices' | 'templates' | 'templateLanguageTag'
> &
  Readonly<{
    propertyTag: string | null
    reviewTag: string | null
    /** Whether `reviewTag` came from the server (`true`) or an AI detection. */
    isReviewLanguageRecorded: boolean
    initialTag: string | null
    /** Spy: every tag `updateLanguage` was called with. */
    onUpdateLanguage: (languageTag: string) => void
    canUndo: boolean
    onUndo: () => void
  }>

function Harness({
  propertyTag,
  reviewTag,
  isReviewLanguageRecorded,
  initialTag,
  onUpdateLanguage,
  canUndo,
  onUndo,
  ...controls
}: HarnessProps) {
  const [moreOpen, setMoreOpen] = useState(false)
  const reasonId = useId()
  const [selectedTag, setSelectedTag] = useState<string | null>(initialTag)
  const readiness = controls.reviewLanguageReadiness
  const languageChoices: ReplyLanguageChoices = {
    options: replyLanguageOptions({
      propertyTag,
      reviewTag,
      savedTag: null,
      reviewLanguageReadiness: readiness,
    }),
    selectedTag,
    isAutoDetecting: selectedTag === AUTO_DETECT_REVIEW_LANGUAGE,
    isReviewLanguageRecorded,
    updateLanguage: (languageTag) => {
      onUpdateLanguage(languageTag)
      setSelectedTag(languageTag)
      const isAutoDetecting = languageTag === AUTO_DETECT_REVIEW_LANGUAGE
      return {
        draft: { text: '', languageTag: isAutoDetecting ? null : languageTag },
        target: targetForReplyLanguage(languageTag, propertyTag, reviewTag, readiness),
      }
    },
  }
  const templates = selectedTag === null ? [] : (TEMPLATES_BY_TAG[selectedTag] ?? [])
  const props: ReplySuggestionProps = {
    ...controls,
    languageChoices,
    templates,
    templateLanguageTag: templates.length > 0 ? selectedTag : null,
  }
  return (
    <ReplyComposerFooter
      status="idle"
      error={null}
      canSubmit
      submitBlockedReason={null}
      disabled={controls.disabled}
      isSubmitting={false}
      onRetrySave={async () => undefined}
      onSubmit={async () => undefined}
      tools={<ReplySuggestionTool {...props} unavailableReasonId={reasonId} />}
      moreItems={<ReplySuggestionMoreItems {...props} />}
      notices={
        <ReplySuggestionNotices
          {...props}
          unavailableReasonId={reasonId}
          showUnavailableReason
        />
      }
      moreOpen={moreOpen}
      onMoreOpenChange={(open) => {
        if (open) controls.onPrepareTemplateMenu()
        setMoreOpen(open)
      }}
      undo={canUndo ? { run: onUndo, opensDialog: false } : null}
    />
  )
}

const meta: Meta<typeof Harness> = {
  title: 'Inbox/Composer/Assist menus',
  component: Harness,
  parameters: { layout: 'fullscreen', paneWidth: PANE_WIDTH_PX },
  decorators: [paneWidthDecorator(PANE_WIDTH_PX)],
  args: {
    // Hotel Elegance: a Turkish review, a Bulgarian property default.
    propertyTag: BULGARIAN,
    reviewTag: TURKISH,
    isReviewLanguageRecorded: true,
    initialTag: BULGARIAN,
    reviewLanguageReadiness: 'detectable',
    primaryMode: 'ai',
    primaryExplanation:
      'AI drafting is recommended because this review has enough specific text.',
    tone: 'professional',
    disabled: false,
    aiDisabled: false,
    aiUnavailableReason: null,
    isGenerating: false,
    templateDisabled: false,
    templateUnavailableReason: null,
    isLoadingTemplate: false,
    isListingTemplates: false,
    hasTarget: true,
    propertyId: 'prop-elegance',
    hasAiDraft: false,
    canUndo: false,
    aiError: null,
    templateError: null,
    errorFixTarget: null,
    onUpdateLanguage: fn(),
    onToneChange: fn(),
    onRequestAi: fn(async () => undefined),
    onPrepareTemplateMenu: fn(),
    onLoadRecommended: fn(async () => undefined),
    onLoadTemplate: fn(async () => undefined),
    onLoadLocalSafe: fn(async () => undefined),
    onUndo: fn(),
  },
}
export default meta
type Story = StoryObj<typeof Harness>

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Menus portal to `document.body`, outside the story canvas. */
const page = () => within(document.body)

const AI_TRIGGER = /^AI tone and language:/
const MORE = 'More actions for this reply'

const item = (name: string | RegExp) => page().getByRole('menuitem', { name })

// ─── Draft with AI ▾ ─────────────────────────────────────────────────────────

/**
 * The resting row on a detectable review: `Draft with AI` leads (it is the
 * recommended path), `Template` follows. The AI menu holds `Tone` and, below a
 * separator, `Write in` — the property default checked, the review's language
 * offered. Picking Turkish switches the language and DOES NOT draft: the
 * manager presses the button next (a menu that regenerated on pick would spend
 * an AI call on a mis-tap). The trigger's name follows the selection.
 */
export const WriteInSwitchesWithoutDrafting: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: 'Template' })).toBeNull()
    // The chevron draws no word; the tone and language are in its name.
    await expect(canvas.getByRole('button', { name: AI_TRIGGER }).textContent).toBe('')
    await expect(canvas.getByRole('button', { name: 'Draft with AI' })).toHaveAttribute(
      'title',
      args.primaryExplanation,
    )

    await openAiMenu(canvas)
    await expect(page().getByRole('group', { name: 'Tone' })).toBeVisible()
    const writeIn = within(page().getByRole('group', { name: 'Write in' }))
    await expect(writeIn.getAllByRole('menuitem').map((row) => row.textContent)).toEqual([
      'Bulgarian · property default',
      'Turkish · review language',
    ])
    await expect(item('Professional')).toHaveAttribute('aria-current', 'true')
    await expect(item('Bulgarian · property default')).toHaveAttribute(
      'aria-current',
      'true',
    )
    await expect(item('Turkish · review language')).not.toHaveAttribute('aria-current')
    await expect(
      page().queryByRole('menuitem', { name: /property language/i }),
    ).toBeNull()

    await userEvent.click(item('Turkish · review language'))
    await waitFor(() => expect(page().queryByRole('menu')).toBeNull())
    await expect(args.onUpdateLanguage).toHaveBeenCalledOnce()
    await expect(args.onUpdateLanguage).toHaveBeenCalledWith(TURKISH)
    await expect(args.onRequestAi).not.toHaveBeenCalled()

    await expect(
      canvas.getByRole('button', {
        name: 'AI tone and language: Professional, Turkish',
      }),
    ).toBeVisible()
    await openAiMenu(canvas)
    await expect(item('Turkish · review language')).toHaveAttribute(
      'aria-current',
      'true',
    )
    // Re-picking the selected language changes nothing and calls nothing.
    await userEvent.click(item('Turkish · review language'))
    await expect(args.onUpdateLanguage).toHaveBeenCalledTimes(1)
  },
}
export const WriteInSwitchesWithoutDrafting390: Story = {
  ...WriteInSwitchesWithoutDrafting,
  parameters: PHONE,
}

/**
 * A tone pick calls `onToneChange` and, like a language pick, drafts nothing.
 */
export const TonePickDraftsNothing: Story = {
  play: async ({ args, canvasElement }) => {
    await openAiMenu(within(canvasElement))
    await userEvent.click(item('Friendly'))
    await expect(args.onToneChange).toHaveBeenCalledOnce()
    await expect(args.onToneChange).toHaveBeenCalledWith('friendly')
    await expect(args.onRequestAi).not.toHaveBeenCalled()
  },
}

/**
 * AI drafting is blocked on the language itself. The PRIMARY half is disabled
 * and described by the reason printed under the row; the CHEVRON stays
 * enabled, because the fix — a language — is inside its menu. Disabling both
 * would lock the only door to the fix.
 */
export const LanguageBlockKeepsMenuReachable: Story = {
  args: {
    initialTag: null,
    aiDisabled: true,
    aiUnavailableReason: 'Choose a supported reply language before drafting with AI.',
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const draft = canvas.getByRole('button', { name: 'Draft with AI' })
    const reason = 'Choose a supported reply language before drafting with AI.'
    // Blocked with a reason is `aria-disabled`: it stays focusable so the
    // description below can be reached, and refuses the click.
    await expect(draft).toHaveAttribute('aria-disabled', 'true')
    await expect(draft).toHaveAccessibleDescription(reason)
    await expect(canvas.getByText(reason)).toBeVisible()
    draft.focus()
    await expect(draft).toHaveFocus()
    await userEvent.click(draft)
    await expect(args.onRequestAi).not.toHaveBeenCalled()

    await expect(canvas.getByRole('button', { name: AI_TRIGGER })).toBeEnabled()
    await openAiMenu(canvas)
    await userEvent.click(item('Bulgarian · property default'))
    await expect(args.onUpdateLanguage).toHaveBeenCalledOnce()
    await expect(args.onUpdateLanguage).toHaveBeenCalledWith(BULGARIAN)
    await expect(canvas.getByRole('button', { name: MORE })).toBeEnabled()
  },
}
export const LanguageBlockKeepsMenuReachable390: Story = {
  ...LanguageBlockKeepsMenuReachable,
  parameters: PHONE,
}

/** Busy: both halves of the split button and More are disabled. */
export const Busy: Story = {
  args: { disabled: true, isGenerating: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Drafting…' })).toBeDisabled()
    await expect(canvas.getByRole('button', { name: AI_TRIGGER })).toBeDisabled()
    await expect(canvas.getByRole('button', { name: MORE })).toBeDisabled()
  },
}

// ─── the explanation beside `Draft with AI` ─────────────────────────────────

const EXPLANATION =
  'The AI service that can also analyze your reviews reads this one, with contact details and the customer’s name removed. It may write a draft and fix it once. If that fails, or for some serious or unclear reviews, it may offer a template or leave the reply to you. Nothing is published on its own.'
const EXPLAIN = 'How AI drafting works'

/** The (i) follows the AI split button and its words describe `Draft with AI`. */
export const ExplainsHowAiDraftingWorks: Story = {
  args: { draftDescriptionId: 'draft-explained' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const info = canvas.getByRole('button', { name: EXPLAIN })
    const tone = canvas.getByRole('button', { name: AI_TRIGGER })
    await expect(
      tone.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await expect(
      canvas.getByRole('button', { name: 'Draft with AI' }),
    ).toHaveAccessibleDescription(EXPLANATION)
    await userEvent.click(info)
    const text = await page().findByRole('dialog', { name: EXPLAIN })
    await expect(text).toHaveTextContent(EXPLANATION)
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(page().queryByRole('dialog', { name: EXPLAIN })).toBeNull(),
    )
  },
}
export const ExplainsHowAiDraftingWorks390: Story = {
  ...ExplainsHowAiDraftingWorks,
  parameters: PHONE,
}

export const NoExplanationWithoutAnId: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole('button', { name: EXPLAIN }),
    ).toBeNull()
  },
}

// ─── the ghost `Reply language` control (row 17's fallback) ─────────────────

/**
 * The language, printed. After both tools — whichever leads — a GHOST button
 * reads `Bulgarian` with a globe and a chevron, named `Reply language:
 * Bulgarian · property default` (the visible word inside the name). It is not
 * a second primary and not an outline tool: it is the setting both tools
 * share. Its menu is the same rows as `Write in`; a pick switches the
 * language, drafts nothing, and the control reads the new language.
 */
/**
 * No default and nothing selected: the control says so in words and carries
 * the fix — the same `Set property language` row the two tool menus carry.
 */
// ─── the templates in More ──────────────────────────────────────────────────────────────

/**
 * More opens on its `Templates in` switch, then the list for the
 * selected language, then `Local safe template`. Opening fetches the list for
 * the current target (bare `onPrepareTemplateMenu()`). Switching to Turkish
 * calls `updateLanguage` and then `onPrepareTemplateMenu` WITH the scope it
 * returned — so the reload asks for the review language's library, not the one
 * just left — and the menu stays open while the list below re-scopes.
 */
export const TemplateSwitchReloadsTheList: Story = {
  args: {
    reviewLanguageReadiness: 'detectable',
    primaryMode: 'ai',
  },
  play: async ({ args, canvasElement }) => {
    await openMore(within(canvasElement))
    await expect(args.onPrepareTemplateMenu).toHaveBeenCalledOnce()
    await expect(args.onPrepareTemplateMenu).toHaveBeenCalledWith()

    const switchGroup = within(page().getByRole('group', { name: 'Templates in' }))
    await expect(
      switchGroup.getAllByRole('menuitem').map((segment) => segment.textContent),
    ).toEqual(['Bulgarian', 'Turkish'])
    await expect(item('Bulgarian · property default')).toHaveAttribute(
      'aria-current',
      'true',
    )
    const list = () =>
      within(page().getByRole('group', { name: /^Templates in (Bulgarian|Turkish)$/ }))
    await expect(
      list().getByRole('menuitem', { name: 'Благодарност за чистотата' }),
    ).toBeVisible()

    await userEvent.click(item('Turkish · review language'))
    await expect(args.onUpdateLanguage).toHaveBeenCalledOnce()
    await expect(args.onUpdateLanguage).toHaveBeenCalledWith(TURKISH)
    await expect(args.onPrepareTemplateMenu).toHaveBeenLastCalledWith(
      expect.objectContaining({ target: { kind: 'review_language' } }),
    )

    await expect(item('Local safe template')).toBeVisible()
    await expect(item('Turkish · review language')).toHaveAttribute(
      'aria-current',
      'true',
    )
    await expect(
      page().getByRole('group', { name: 'Templates in Turkish' }),
    ).toBeVisible()
    await expect(
      list().getByRole('menuitem', { name: 'Temizlik için teşekkürler' }),
    ).toBeVisible()
    await expect(
      page().queryByRole('menuitem', { name: 'Благодарност за чистотата' }),
    ).toBeNull()

    await userEvent.click(item('Temizlik için teşekkürler'))
    await expect(args.onLoadTemplate).toHaveBeenCalledOnce()
    await expect(args.onLoadTemplate).toHaveBeenCalledWith(
      'tpl-tr-1',
      'Temizlik için teşekkürler',
    )
  },
}
export const TemplateSwitchReloadsTheList390: Story = {
  ...TemplateSwitchReloadsTheList,
  parameters: PHONE,
}

/**
 * The switch lists only languages the template library can be FILTERED by. A
 * review language only an AI draft detected (not recorded by the server) and
 * automatic detection both resolve to the property default's templates on the
 * server, so neither is a segment — and with the property default alone there
 * is no switch. The list is headed by the language it was returned in.
 */
export const TemplateSwitchOnlyForListableLanguages: Story = {
  args: { isReviewLanguageRecorded: false },
  play: async ({ canvasElement }) => {
    await openMore(within(canvasElement))
    await expect(page().queryByRole('group', { name: 'Templates in' })).toBeNull()
    await expect(page().queryByRole('menuitem', { name: /^Turkish/ })).toBeNull()
    const list = page().getByRole('group', { name: 'Templates in Bulgarian' })
    await expect(within(list).getByText('Templates in Bulgarian')).toBeVisible()
    await expect(
      within(list).getByRole('menuitem', { name: 'Благодарност за чистотата' }),
    ).toBeVisible()
    await closeMenu()
  },
}
export const TemplateSwitchOnlyForListableLanguages390: Story = {
  ...TemplateSwitchOnlyForListableLanguages,
  parameters: PHONE,
}

/** While the list is read only the menu says so: the one-tap button stays ready. */
export const TemplateListLoading: Story = {
  args: {
    reviewTag: null,
    initialTag: 'de-Latn',
    isListingTemplates: true,
    primaryMode: 'template',
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Template' })).toBeEnabled()
    await openMore(canvas)
    await expect(item('Loading property templates…')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await closeMenu()
  },
}

/** A template on its way is said on the button it came from and under the row. */
export const TemplateLoading: Story = {
  args: { disabled: true, isLoadingTemplate: true, primaryMode: 'template' },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Loading…' })).toBeDisabled()
    expectReadable(canvas.getByText('Loading template…'))
  },
}

// ─── no property default (row 18) ────────────────────────────────────────────

/**
 * No property default, a review too short to detect. The template path leads.
 * The standing alert is gone; its content is a row in More. A manager
 * (`property.update`, the default AccountAdmin role here) gets `Set property
 * language`, a link to the Replies settings for this property, described by the
 * readiness sentence that explains why the default matters in this state.
 * No AI button is drawn on this path.
 */
export const NoDefaultManagerGetsTheFix: Story = {
  args: {
    propertyTag: null,
    reviewTag: null,
    initialTag: null,
    reviewLanguageReadiness: 'insufficient_language_evidence',
    primaryMode: 'template',
    primaryExplanation:
      'A template is recommended because this review is too short to identify its language.',
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByText('Property reply language not set')).toBeNull()
    await expect(canvas.getByRole('button', { name: 'Template' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Draft with AI' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: EXPLAIN })).toBeNull()

    const reason =
      'This review is too short to detect its language. Set a property default to load a local template.'

    await openMore(canvas)
    const fixInTemplates = item('Set property language')
    await expect(fixInTemplates).toHaveAccessibleDescription(reason)
    await expect(fixInTemplates.getAttribute('href')).toContain('/settings/replies')
    await expect(fixInTemplates.getAttribute('href')).toContain(args.propertyId)
    await closeMenu()
  },
}
export const NoDefaultManagerGetsTheFix390: Story = {
  ...NoDefaultManagerGetsTheFix,
  parameters: PHONE,
}

/**
 * The same state for a restricted reader, who holds no `property.update`: the read-only
 * sentence instead of the link. It is `aria-disabled` but still reachable, and
 * choosing it neither navigates nor closes the menu.
 */
export const NoDefaultReaderReadsTheSentence: Story = {
  ...NoDefaultManagerGetsTheFix,
  decorators: [
    withPermissions(['inbox.read', 'inbox.write', 'review.read', 'feedback.read']),
  ],
  play: async ({ canvasElement }) => {
    await openMore(within(canvasElement))
    await expect(
      page().queryByRole('menuitem', { name: 'Set property language' }),
    ).toBeNull()
    const sentence = item('Ask a manager to set this property’s reply language')
    await expect(sentence).toHaveAttribute('aria-disabled', 'true')
    await expect(sentence).toHaveAccessibleDescription(
      'This review is too short to detect its language. Set a property default to load a local template.',
    )
    await userEvent.click(sentence)
    await expect(page().getByRole('menu')).toBeVisible()
    await closeMenu()
  },
}
export const NoDefaultReaderReadsTheSentence390: Story = {
  ...NoDefaultReaderReadsTheSentence,
  parameters: PHONE,
}

/**
 * A detectable review with no default, auto-detecting: the sentence changes
 * to the one that says this draft still gets the review's language.
 */
export const NoDefaultWhileAutoDetecting: Story = {
  args: {
    propertyTag: null,
    reviewTag: null,
    initialTag: AUTO_DETECT_REVIEW_LANGUAGE,
    reviewLanguageReadiness: 'detectable',
  },
  play: async ({ canvasElement }) => {
    await openAiMenu(within(canvasElement))
    await expect(item('Detect automatically')).toHaveAttribute('aria-current', 'true')
    await expect(item('Set property language')).toHaveAccessibleDescription(
      'We’ll detect this review’s language for this draft. Set a property default so future replies start in your local language.',
    )
    await closeMenu()
  },
}

// ─── the row ─────────────────────────────────────────────────────────────────

/**
 * An adopted AI draft puts its two rewrites in the AI menu, where a tone also
 * rewrites at once. Undo is in More and the actionable error line stays under
 * the row.
 */
export const UndoAndError: Story = {
  args: {
    canUndo: true,
    hasAiDraft: true,
    bodyWordCount: 40,
    onShorter: fn(),
    aiError: 'AI is off for this property.',
    errorFixTarget: 'ai_settings',
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const pick = async (name: string) =>
      userEvent.click((await openAiMenu(canvas)).getByRole('menuitem', { name }))
    await pick('Friendly')
    await expect(args.onRequestAi).toHaveBeenCalledWith('friendly', 'tone')
    await pick('Try again')
    await expect(args.onRequestAi).toHaveBeenCalledWith(undefined, 'try_again')
    await pick('Shorter')
    await expect(args.onShorter).toHaveBeenCalledOnce()
    await chooseFromMore(canvas, 'Undo')
    await expect(args.onUndo).toHaveBeenCalledOnce()
    const line = canvas.getByText('AI is off for this property.')
    await expect(line).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Turn on AI replies' })).toBeVisible()
  },
}
export const UndoAndError390: Story = { ...UndoAndError, parameters: PHONE }
