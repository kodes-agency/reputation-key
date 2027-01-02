// The reply box in a phone's writing view: one row of buttons, one message above it, and a
// suggestion in the place of the text. The docked box is `reply-editor-compose.stories.tsx`.
import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { ReplyCompose, type ReplySuggestionResult } from './reply-editor-compose'
import { ReplyEditor } from './reply-form'
import {
  chooseFromMore,
  closeMenu,
  fillAndStay,
  heldAnswer,
  openAiMenu,
  openMore,
} from './reply-tools.stories.play'
import {
  expectFilled,
  expectNoMessage,
  expectOnTheEdge,
  expectRow,
  shownMessages,
  WIDE_PHONE,
  WritingFrame,
} from './writing-frame-story'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'

const SUGGESTED = 'Thank you, Jane. We are glad that you enjoyed the breakfast.'
const OWN_WORDS = 'Thank you for your kind words.'
const TEMPLATE_ID = '73000000-0000-4000-8000-000000000001'

const LONG_TITLE = 'Thanks for a good rating after a long weekend away'
const AI = /^AI tone and language:/
const DRAFT = 'Draft with AI'
const INFO = 'How AI drafting works'
const MORE = 'More actions for this reply'
const SEND = 'Send for approval'

const draft = heldAnswer<ReplySuggestionResult>()
const requests = fn(draft.request)
const save = fn(async (_text: string): Promise<unknown> => undefined)
const submit = fn(async () => undefined)

const ready = (): ReplySuggestionResult => ({
  status: 'ready',
  profileVersion: 'reply-draft-v4',
  replyText: SUGGESTED,
  provenanceToken: 'story-token',
  expiresAtEpochMillis: Date.now() + 60_000,
  baseReplyStateRevision: 0,
  concreteLanguageTag: 'en-Latn',
})

const unavailable = (
  code: Extract<ReplySuggestionResult, { status: 'unavailable' }>['code'],
): ReplySuggestionResult => ({
  status: 'unavailable',
  code,
  retryAfterEpochMillis: null,
})

type Props = ComponentProps<typeof ReplyCompose> &
  Readonly<{ width?: number; height?: number }>

function Box({ width, height, ...reply }: Props) {
  return (
    <WritingFrame width={width} height={height}>
      <ReplyCompose {...reply} />
    </WritingFrame>
  )
}

/** As on a phone: a press anywhere in the docked box opens the writing view. */
function DockedFirst({ width, height, ...reply }: Props) {
  const [writing, setWriting] = useState(false)
  return (
    <div onClick={() => setWriting(true)}>
      <WritingFrame
        width={width}
        height={height}
        presentation={writing ? 'writing' : 'dock'}
      >
        <ReplyCompose {...reply} />
      </WritingFrame>
    </div>
  )
}

const meta: Meta<typeof Box> = {
  title: 'Inbox/ReplyWritingRow',
  component: Box,
  decorators: [withRole('PropertyManager')],
  parameters: WIDE_PHONE,
  beforeEach: () => {
    requests.mockClear()
    save.mockReset().mockResolvedValue(undefined)
    submit.mockClear()
  },
  args: {
    propertyId: '10000000-0000-4000-8000-000000000101',
    initialText: '',
    initialLanguageTag: null,
    propertyDefaultReplyLanguage: 'en-Latn',
    reviewReplyLanguage: 'en-Latn',
    reviewLanguageReadiness: 'detectable',
    isSaving: false,
    isSubmitting: false,
    onSaveDraft: save,
    onSubmit: submit,
    onGenerateSuggestion: requests,
    onListTemplates: async () => ({
      groups: [
        {
          languageGroup: 'en-Latn',
          templates: [{ id: TEMPLATE_ID, title: 'Thanks for a good rating' }],
        },
      ],
      recommendedTemplateId: TEMPLATE_ID,
      recommendedReason: null,
    }),
    onLoadTemplate: async () => ({
      text: 'Thank you for the rating.',
      replyLanguageTag: 'en-Latn',
    }),
  },
}
export default meta
type Story = StoryObj<typeof Box>
type Queries = ReturnType<typeof within>

const fieldIn = (canvas: Queries) => canvas.getByLabelText('Public reply')

async function startDrafting(canvas: Queries) {
  await userEvent.click(canvas.getByRole('button', { name: DRAFT }))
  return canvas.findByRole('button', { name: 'Stop' })
}

/** With words in the box the same request stands in the menu. */
async function draftOverWords(canvas: Queries) {
  const items = await openAiMenu(canvas)
  await userEvent.click(items.getByRole('menuitem', { name: DRAFT }))
  await canvas.findByRole('button', { name: 'Stop' })
}

async function readSuggestion(canvas: Queries, answer = ready()) {
  await startDrafting(canvas)
  draft.resolve(answer)
  return canvas.findByRole('region', { name: 'Draft suggestion' })
}

function empty(width: number, height: number): Story {
  return {
    args: { width, height },
    play: async ({ canvasElement }) => {
      await expectRow(canvasElement, [DRAFT, AI, INFO, MORE])
      await expectFilled(canvasElement, DRAFT)
      await expectNoMessage(canvasElement)
    },
  }
}
export const EmptyOnAWidePhone = empty(440, 419)
export const EmptyOnAPhone = empty(393, 325)
export const EmptyOnASmallPhone = empty(320, 195)

function withText(width: number, height: number, shown: readonly string[]): Story {
  return {
    args: { width, height, initialText: OWN_WORDS },
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      await expectRow(canvasElement, [AI, INFO, MORE, SEND])
      await expectFilled(canvasElement, SEND)
      const words = [AI, MORE].map(
        (name) => canvas.getByRole('button', { name }).innerText,
      )
      await expect(words).toEqual(shown)
      // Another system draws the same words up to 3% wider.
      for (const button of canvas.getAllByRole('button'))
        Object.assign(button.style, { transition: 'none', letterSpacing: '0.015em' })
      await expectRow(canvasElement, [AI, INFO, MORE, SEND])
    },
  }
}
export const TextOnAWidePhone = withText(440, 419, ['AI', 'More'])
export const TextOnAPhone = withText(393, 325, ['AI', 'More'])
export const TextOnANarrowPhone = withText(375, 325, ['AI', ''])
export const TextAt360 = withText(360, 325, ['AI', ''])
export const TextAt353 = withText(353, 325, ['', ''])
export const TextOnASmallPhone = withText(320, 195, ['', ''])

/** Zoomed in, the row has no room for its last button, which takes a line of its own. */
export const TextZoomedIn: Story = {
  args: { width: 300, initialText: OWN_WORDS },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const more = canvas.getByRole('button', { name: MORE }).getBoundingClientRect()
    const send = canvas.getByRole('button', { name: SEND }).getBoundingClientRect()
    await expect(send.top).toBeGreaterThanOrEqual(more.bottom + 4)
    await expect(send.width).toBeCloseTo(300 - 32, 0)
  },
}

/** The first letter changes the row and nothing under the manager's hands. */
export const FirstLetter: Story = {
  args: { width: 393, height: 325 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = fieldIn(canvas)
    const menu = canvas.getByRole('button', { name: AI })
    await fillAndStay(field, ' ')
    await expectFilled(canvasElement, DRAFT)
    await fillAndStay(field, ' T')
    await expectFilled(canvasElement, SEND)
    await expect(canvas.queryByRole('button', { name: DRAFT })).toBeNull()
    await expect(canvas.getByRole('button', { name: AI })).toBe(menu)
    await expect(fieldIn(canvas)).toBe(field)
    await expect(field).toHaveFocus()

    const items = await openAiMenu(canvas)
    await expect(items.getAllByRole('menuitem')[0]).toHaveAccessibleName(DRAFT)
    await userEvent.click(items.getByRole('menuitem', { name: DRAFT }))
    await expect(requests).toHaveBeenCalledOnce()
    await expect(await canvas.findByRole('button', { name: 'Stop' })).toHaveFocus()
  },
}

/** A review without text is answered with a template, so that is the filled button. */
export const TemplateFirst: Story = {
  args: { width: 320, height: 195, reviewLanguageReadiness: 'no_review_text' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectRow(canvasElement, ['Template', MORE])
    await expectFilled(canvasElement, 'Template')
    await expect(shownMessages(canvasElement)).toEqual(['AI drafting needs review text.'])
    await userEvent.type(fieldIn(canvas), 'Thanks')
    await expectRow(canvasElement, ['Template', MORE, SEND])
    await expectFilled(canvasElement, SEND)
    await expectNoMessage(canvasElement)
  },
}

/** With no AI and no template nothing is filled until there are words. */
export const NoToolWorks: Story = {
  args: {
    reviewLanguageReadiness: 'no_review_text',
    onGenerateSuggestion: undefined,
    onListTemplates: undefined,
    onLoadTemplate: undefined,
  },
  play: async ({ canvasElement }) => {
    await expectFilled(canvasElement, null)
    await userEvent.type(fieldIn(within(canvasElement)), 'Thanks')
    await expectFilled(canvasElement, SEND)
  },
}

export const DraftingOverAnEmptyBox: Story = {
  args: { width: 320, height: 308 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = fieldIn(canvas)
    await userEvent.click(field)
    const stop = await startDrafting(canvas)
    await expect(stop).toHaveFocus()
    await expect(field).not.toHaveFocus()
    await expectRow(canvasElement, ['Stop', MORE])
    await expectFilled(canvasElement, null)
    await expect(canvas.getByRole('button', { name: MORE })).toBeEnabled()
    await expect(
      canvas.getByRole('img', { name: 'Reply body is being written' }),
    ).toBeVisible()
    await expect(canvas.getAllByText('Reading the review…').length).toBeGreaterThan(0)
    await expect(getComputedStyle(field, '::placeholder').color).toBe('rgba(0, 0, 0, 0)')

    await userEvent.click(stop)
    await expect(canvas.getByRole('button', { name: DRAFT })).toHaveFocus()
    await expect(canvas.queryByRole('img')).toBeNull()
  },
}

/** Words in the box stay readable, and typing on ends the draft. */
export const DraftingOverWords: Story = {
  args: { initialText: OWN_WORDS },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = fieldIn(canvas)
    await draftOverWords(canvas)
    await expect(canvas.queryByRole('img')).toBeNull()
    await expect(field).toBeVisible()
    await expect(field).toBeEnabled()
    await expect(field).toHaveValue(OWN_WORDS)
    await expect(canvas.queryByRole('button', { name: SEND })).toBeNull()
    await userEvent.type(field, ' Come again!')
    await expect(canvas.queryByRole('button', { name: 'Stop' })).toBeNull()
    await expectFilled(canvasElement, SEND)
    await expect(field).toHaveFocus()
  },
}

export const SuggestionInPlaceOfTheText: Story = {
  args: { width: 320, height: 308, initialText: OWN_WORDS },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = fieldIn(canvas)
    await draftOverWords(canvas)
    draft.resolve(ready())
    const suggestion = await canvas.findByRole('region', { name: 'Draft suggestion' })
    await expect(suggestion).toHaveTextContent(
      /AI suggestion · English · Replaces what you wrote/,
    )
    const words = within(suggestion).getByText(SUGGESTED)
    await expect(getComputedStyle(words).fontSize).toBe('16px')
    await expect(fieldIn(canvas)).toBe(field)
    await expect(field).not.toBeVisible()
    await expectRow(canvasElement, ['Dismiss', MORE, 'Use draft'])
    await expectFilled(canvasElement, 'Use draft')

    await userEvent.click(canvas.getByRole('button', { name: 'Use draft' }))
    await waitFor(() => expect(field).toBeVisible())
    await expect(field).toHaveValue(SUGGESTED)
    await waitFor(() => expect(field).toHaveFocus())
    await expectFilled(canvasElement, SEND)
  },
}

/** Where a label and the first line under it stand. */
function labelAndWords(label: HTMLElement, text: HTMLElement) {
  const glyph = label.querySelector('svg')!.getBoundingClientRect()
  const { paddingTop, lineHeight } = getComputedStyle(text)
  return {
    glyph: [glyph.left, glyph.top, glyph.width],
    label: getComputedStyle(label).fontSize,
    words: text.getBoundingClientRect().top + parseFloat(paddingTop),
    lineHeight,
  }
}

/**
 * The words stay where they are when they become the reply, also where the line over them
 * is a menu because the reply can be drafted in a second language.
 */
function keepsTheWordsInPlace(reviewReplyLanguage: string, isMenu: boolean): Story {
  return {
    args: { width: 393, height: 325, reviewReplyLanguage },
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const suggestion = await readSuggestion(canvas)
      const before = labelAndWords(
        within(suggestion).getByText('AI suggestion').closest('div')!,
        within(suggestion).getByRole('region', { name: 'Suggested reply' }),
      )
      await userEvent.click(canvas.getByRole('button', { name: 'Use draft' }))
      const field = fieldIn(canvas)
      await waitFor(() => expect(field).toBeVisible())
      const line = (await canvas.findByText('AI draft')).closest<HTMLElement>(
        'p, button',
      )!
      await expect(line.tagName).toBe(isMenu ? 'BUTTON' : 'P')
      await expect(labelAndWords(line, field)).toEqual(before)
    },
  }
}
export const TheWordsStayInPlace = keepsTheWordsInPlace('en-Latn', false)
export const TheWordsStayInPlaceUnderAMenu = keepsTheWordsInPlace('fr-Latn', true)

export const DismissedSuggestion: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const suggestion = await readSuggestion(canvas)
    await expect(suggestion).not.toHaveTextContent('Replaces what you wrote')
    await userEvent.click(canvas.getByRole('button', { name: 'Dismiss' }))
    await expect(canvas.getByRole('button', { name: DRAFT })).toHaveFocus()
    await expect(fieldIn(canvas)).toBeVisible()
  },
}

/** A template in the place of a draft never says that AI wrote it. */
export const TemplateSuggestion: Story = {
  play: async ({ canvasElement }) => {
    const suggestion = await readSuggestion(within(canvasElement), {
      status: 'fallback',
      kind: 'local_safe_template',
      reason: 'template_requested',
      languageSource: 'explicit',
      replyText: 'Thank you for the review.',
      concreteLanguageTag: 'en-Latn',
    })
    await expect(suggestion).toHaveTextContent(/^Template · English/)
    await expect(suggestion).not.toHaveTextContent('AI')
  },
}

export const Preview: Story = {
  args: { width: 320, height: 308, initialText: OWN_WORDS },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = fieldIn(canvas)
    await chooseFromMore(canvas, 'Preview')
    await canvas.findByRole('region', { name: 'Draft preview' })
    await expectRow(canvasElement, ['Back to draft', SEND])
    await expectFilled(canvasElement, SEND)
    await userEvent.click(canvas.getByRole('button', { name: 'Back to draft' }))
    await expect(fieldIn(canvas)).toBe(field)
    await expect(field).toHaveFocus()
  },
}

/** A save that failed comes before everything else, with its one action. */
export const OneMessageAtATime: Story = {
  args: { initialText: `${OWN_WORDS} {guest_name}` },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const blocked = 'Fill every template placeholder before publishing: {guest_name}.'
    await expect(shownMessages(canvasElement)).toEqual([blocked])
    const send = canvas.getByRole('button', { name: SEND })
    await expect(send).toHaveAttribute('aria-disabled', 'true')
    await expect(send).toHaveAccessibleDescription(blocked)

    save.mockRejectedValueOnce(new Error('offline'))
    await userEvent.type(fieldIn(canvas), '!')
    const retry = await canvas.findByRole(
      'button',
      { name: 'Try saving again' },
      { timeout: 5000 },
    )
    const shown = shownMessages(canvasElement)
    await expect(shown).toHaveLength(1)
    await expect(shown).not.toEqual([blocked])
    await expect(canvas.getByText(blocked)).toBeInTheDocument()

    await userEvent.click(retry)
    await waitFor(() => expect(shownMessages(canvasElement)).toEqual([blocked]))
  },
}

/** Near Google's limit the count stands beside the message, or alone. */
export const NearTheLimit: Story = {
  args: { width: 320, height: 308, initialText: 'a'.repeat(4095) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('4095/4096')).toBeVisible()
    await expect(shownMessages(canvasElement)).toEqual([])
    await userEvent.type(fieldIn(canvas), 'bc')
    const reason = 'Shorten the reply before sending.'
    await expect(shownMessages(canvasElement)).toEqual([reason])
    await expect(canvas.getByText('4097/4096')).toBeVisible()
    const send = canvas.getByRole('button', { name: SEND })
    await expect(send).toHaveAccessibleDescription(reason)
    await userEvent.click(send)
    await expect(submit).not.toHaveBeenCalled()
  },
}

const withoutLanguage = {
  initialText: OWN_WORDS,
  propertyDefaultReplyLanguage: null,
  reviewReplyLanguage: null,
}

/** The message opens the AI menu, which holds the languages and the way to set one. */
async function openLanguages(canvas: Queries, name: string) {
  await userEvent.click(canvas.getByRole('button', { name }))
  const menu = within(await within(document.body).findByRole('menu'))
  await expect(menu.getByRole('group', { name: 'Write in' })).toBeVisible()
  return menu
}

/** With no language to choose, the way on is to set one for the property. */
export const NoLanguage: Story = {
  args: { width: 320, height: 308, ...withoutLanguage },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(shownMessages(canvasElement)[0]).toMatch(
      /^This reply has no language yet\./,
    )
    const menu = await openLanguages(canvas, 'Set language')
    await expect(
      menu.getByRole('menuitem', { name: /^Set property language/ }),
    ).toBeVisible()
    await closeMenu()
  },
}

/** The menu is not there beside a preview, so the same press leaves the preview. */
export const LanguageFromThePreview: Story = {
  args: withoutLanguage,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await chooseFromMore(canvas, 'Preview')
    await canvas.findByRole('region', { name: 'Draft preview' })
    await openLanguages(canvas, 'Set language')
    await expect(canvas.queryByLabelText('Draft preview')).toBeNull()
    await closeMenu()
    await expect(canvas.getByRole('button', { name: AI })).toHaveFocus()
    await expect(fieldIn(canvas)).toBeVisible()
  },
}

/** The shown message is there to its last word, in no more lines than `most`. */
async function expectInFull(frame: HTMLElement, text: string, most: number) {
  await expect(shownMessages(frame)).toEqual([text])
  const message = within(frame).getByText(text)
  await expect(message.scrollHeight).toBeLessThanOrEqual(message.clientHeight)
  const { lineHeight } = getComputedStyle(message)
  await expect(
    Math.round(message.clientHeight / parseFloat(lineHeight)),
  ).toBeLessThanOrEqual(most)
}

function missingLanguageInFull(width: number, height: number): Story {
  return {
    args: { width, height, ...withoutLanguage },
    play: async ({ canvasElement }) => {
      await expectInFull(
        canvasElement,
        'This reply has no language yet. Draft with AI or set the property’s reply language.',
        2,
      )
      await expect(
        within(canvasElement).getByRole('button', { name: 'Set language' }),
      ).toBeVisible()
    },
  }
}
export const MissingLanguageOnAPhone = missingLanguageInFull(393, 325)
export const MissingLanguageOnASmallPhone = missingLanguageInFull(320, 308)

/** What a manager who cannot change the setting reads, which is the longest. */
function refusalsInFull(width: number, height: number, most: number): Story {
  return {
    args: { width, height },
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      await startDrafting(canvas)
      draft.resolve(unavailable('consent_renewal_required'))
      await canvas.findByRole('button', { name: 'Use a template' })
      await expectInFull(
        canvasElement,
        'AI drafting is paused until the updated AI notice is confirmed. Ask an account admin to confirm it.',
        3,
      )
      await startDrafting(canvas)
      draft.resolve(unavailable('brand_profile_unavailable'))
      await canvas.findByText(/^Reply suggestions need/)
      await expectInFull(
        canvasElement,
        "Reply suggestions need this property's public display name before they can be generated. Ask an account admin to set this property’s public display name.",
        most,
      )
    },
  }
}
export const LongestRefusalsOnAPhone = refusalsInFull(393, 325, 3)
export const LongestRefusalsOnASmallPhone = refusalsInFull(320, 308, 4)

/** A short message keeps its action on its own line. */
export const ActionBesideAShortMessage: Story = {
  args: { width: 393, height: 325 },
  decorators: [withRole('AccountAdmin')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await startDrafting(canvas)
    draft.resolve(unavailable('not_authorized'))
    const link = await canvas.findByRole('link', { name: 'Turn on AI replies' })
    const words = canvas.getByText('AI is off for this property.')
    await expect(link.getBoundingClientRect().left).toBeGreaterThan(
      words.getBoundingClientRect().left + 100,
    )
    await expect(link.getBoundingClientRect().top).toBeLessThan(
      words.getBoundingClientRect().bottom,
    )
  },
}

const NO_TEMPLATES = 'Templates could not be loaded. Try again.'
const AI_IS_OFF =
  'AI is off for this property. Ask an account admin to enable AI reply drafting for this property.'
const templatesOffline = {
  onListTemplates: async () => {
    throw new Error('offline')
  },
}

async function refuseADraft(canvas: Queries) {
  await startDrafting(canvas)
  draft.resolve(unavailable('not_authorized'))
  await canvas.findByRole('button', { name: 'Use a template' })
}

async function failTheTemplates(canvas: Queries) {
  await openMore(canvas)
  await canvas.findByText(NO_TEMPLATES)
  await closeMenu()
}

/** The line answers the last thing that was asked for, with what belongs to it. */
export const ARefusalAfterATemplateError: Story = {
  args: templatesOffline,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await failTheTemplates(canvas)
    await expect(shownMessages(canvasElement)).toEqual([NO_TEMPLATES])
    await refuseADraft(canvas)
    await expect(shownMessages(canvasElement)).toEqual([AI_IS_OFF])
  },
}

export const ATemplateErrorAfterARefusal: Story = {
  args: templatesOffline,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await refuseADraft(canvas)
    await expect(shownMessages(canvasElement)).toEqual([AI_IS_OFF])
    await failTheTemplates(canvas)
    await expect(shownMessages(canvasElement)).toEqual([NO_TEMPLATES])
    await expect(canvas.queryByRole('button', { name: 'Use a template' })).toBeNull()
    await startDrafting(canvas)
    await expect(shownMessages(canvasElement)).toEqual([])
  },
}

/** Words that cannot be sent do not hide what AI answered, until they are changed. */
export const ARefusalOverWordsThatCannotBeSent: Story = {
  args: { initialText: 'Dear {guest_name}, thank you.' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const unfilled = [expect.stringMatching(/^Fill every template placeholder/)]
    await expect(shownMessages(canvasElement)).toEqual(unfilled)
    await draftOverWords(canvas)
    draft.resolve(unavailable('not_authorized'))
    await canvas.findByRole('button', { name: 'Use a template' })
    await expect(shownMessages(canvasElement)).toEqual([AI_IS_OFF])
    await fillAndStay(fieldIn(canvas), 'Dear {guest_name}, thank you so much.')
    await expect(shownMessages(canvasElement)).toEqual(unfilled)
  },
}

const NOT_SAVED = 'The suggested draft could not be saved. Try again.'

/** `Use draft` is the way to save the words on screen; the others are not seen here. */
export const ADraftThatCouldNotBeSaved: Story = {
  args: { initialText: OWN_WORDS },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await draftOverWords(canvas)
    draft.resolve(ready())
    const use = await canvas.findByRole('button', { name: 'Use draft' })
    save.mockRejectedValueOnce(new Error('offline'))
    await userEvent.click(use)
    await waitFor(() => expect(shownMessages(canvasElement)).toEqual([NOT_SAVED]))
    await expect(canvas.getByRole('region', { name: 'Draft suggestion' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Try saving again' })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Use draft' }))
    await waitFor(() => expect(fieldIn(canvas)).toHaveValue(SUGGESTED))
    await expectNoMessage(canvasElement)
  },
}

export const ATemplateThatCouldNotBeSaved: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await refuseADraft(canvas)
    await userEvent.click(canvas.getByRole('button', { name: 'Use a template' }))
    await canvas.findByRole('button', { name: 'Stop' })
    draft.resolve({
      status: 'fallback',
      kind: 'local_safe_template',
      reason: 'template_requested',
      languageSource: 'explicit',
      replyText: SUGGESTED,
      concreteLanguageTag: 'en-Latn',
    })
    save.mockRejectedValueOnce(new Error('offline'))
    await userEvent.click(await canvas.findByRole('button', { name: 'Use draft' }))
    await waitFor(() => expect(shownMessages(canvasElement)).toEqual([NOT_SAVED]))
    await userEvent.click(canvas.getByRole('button', { name: 'Use draft' }))
    await waitFor(() => expect(fieldIn(canvas)).toHaveValue(SUGGESTED))
    await expectNoMessage(canvasElement)
  },
}

/** What went wrong with a draft, with one way on. */
export const DraftRefused: Story = {
  args: { width: 320, height: 308 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await startDrafting(canvas)
    draft.resolve(unavailable('provider_unavailable'))
    const other = await canvas.findByRole('button', { name: 'Use a template' })
    await expect(shownMessages(canvasElement)).toHaveLength(1)
    await expectRow(canvasElement, [DRAFT, AI, INFO, MORE])
    await userEvent.click(other)
    await expect(requests).toHaveBeenCalledTimes(2)
    await canvas.findByRole('button', { name: 'Stop' })
    await expect(shownMessages(canvasElement)).toEqual([])
  },
}

export const Sending: Story = {
  args: { initialText: OWN_WORDS, isSaving: true, isSubmitting: true },
  play: async ({ canvasElement }) => {
    await expectRow(canvasElement, [AI, INFO, MORE, 'Sending…'])
    await expect(
      within(canvasElement).getByRole('button', { name: 'Sending…' }),
    ).toBeDisabled()
  },
}

/** A finger that was already down cannot press the button that took its place. */
export const APressThatBeganBefore: Story = {
  args: { initialText: OWN_WORDS },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await draftOverWords(canvas)
    await fireEvent.pointerDown(canvas.getByRole('button', { name: MORE }), {
      button: 2,
    })
    draft.resolve(ready())
    const use = await canvas.findByRole('button', { name: 'Use draft' })
    await fireEvent.click(use, { detail: 1 })
    await expect(canvas.getByRole('region', { name: 'Draft suggestion' })).toBeVisible()
    await userEvent.click(use)
    await waitFor(() => expect(fieldIn(canvas)).toHaveValue(SUGGESTED))
  },
}

/** On a touch screen the keyboard opens only when the manager asks for it. */
export const NoKeyboardUnasked: Story = {
  beforeEach: () => {
    const { matchMedia } = window
    window.matchMedia = (query) =>
      query === '(pointer: coarse)'
        ? { ...matchMedia.call(window, 'all'), matches: true, media: query }
        : matchMedia.call(window, query)
    return () => {
      window.matchMedia = matchMedia
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await readSuggestion(canvas)
    await userEvent.click(canvas.getByRole('button', { name: 'Use draft' }))
    const field = fieldIn(canvas)
    await waitFor(() => expect(field).toBeVisible())
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await expect(field).not.toHaveFocus()
    await chooseFromMore(canvas, 'Undo')
    await waitFor(() => expect(field).toHaveValue(''))
    await expect(canvas.getByRole('button', { name: MORE })).toHaveFocus()
  },
}

/** Where the words came from is one line on the edge, however long the name is. */
export const WhereTheWordsCameFrom: Story = {
  args: {
    width: 320,
    onListTemplates: async () => ({
      groups: [
        { languageGroup: 'en-Latn', templates: [{ id: TEMPLATE_ID, title: LONG_TITLE }] },
      ],
      recommendedTemplateId: null,
      recommendedReason: null,
    }),
    onLoadTemplate: async () => ({
      id: 'c3000000-0000-4000-8000-000000000001',
      stateRevision: 1,
      text: 'Thank you for the rating.',
      replyLanguageTag: 'en-Latn',
      templateRef: TEMPLATE_ID,
      templateRevision: 1,
      hasAlternativeWording: true,
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await openMore(canvas)
    const page = within(document.body)
    await userEvent.click(await page.findByRole('menuitem', { name: LONG_TITLE }))
    const line = (await canvas.findByText('Template')).closest('p')!
    const left = canvasElement
      .querySelector('[data-writing]')!
      .getBoundingClientRect().left
    await expect(line.querySelector('svg')!.getBoundingClientRect().left).toBe(left + 16)
    await expect(line.querySelector('span')!.getBoundingClientRect().height).toBeLessThan(
      20,
    )
    const again = canvas.getByRole('button', { name: 'Another wording' })
    const box = again.getBoundingClientRect()
    await expect(box.height).toBeGreaterThanOrEqual(44)
    await expect(box.right).toBeLessThanOrEqual(left + 320 - 4)
    const words = line.getBoundingClientRect()
    await expect(
      Math.abs(words.top + words.height / 2 - (box.top + box.height / 2)),
    ).toBeLessThanOrEqual(1)
    await expect(box.left).toBeGreaterThanOrEqual(words.right)
  },
}

/** What can be done without the keyboard is in More, whatever stands beside it. */
export const MoreWhileDrafting: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await startDrafting(canvas)
    const items = await openMore(canvas)
    await expect(
      await items.findByRole('menuitem', { name: 'Thanks for a good rating' }),
    ).toBeVisible()
    await closeMenu()
    await expect(canvas.getByRole('button', { name: 'Stop' })).toBeVisible()
  },
}

/** The press that opens the view was meant for a menu, which has to survive it. */
export const OpenedFromTheDock: Story = {
  render: (args) => <DockedFirst {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = fieldIn(canvas)
    await expect(canvasElement.querySelector('[data-writing-foot]')).toBeNull()
    await openMore(canvas)
    await expect(canvasElement.querySelector('[data-writing-foot]')).not.toBeNull()
    await expect(within(document.body).getByRole('menu')).toBeVisible()
    await closeMenu()
    await expect(canvas.getByRole('button', { name: MORE })).toHaveFocus()
    await expect(fieldIn(canvas)).toBe(field)
    await expectRow(canvasElement, [DRAFT, AI, INFO, MORE])
  },
}

const loadingBox: ComponentProps<typeof ReplyEditor> = {
  propertyId: '',
  reviewId: '',
  reply: null,
  loading: true,
  propertyDefaultReplyLanguage: null,
  reviewReplyLanguage: null,
  reviewLanguageReadiness: 'detectable',
  editTarget: null,
  caretRequest: 0,
  actions: {} as never,
  onEditDone: () => undefined,
}

/** What stands in the place of the box keeps the edge of the view. */
export const StillLoading: Story = {
  render: () => (
    <WritingFrame>
      <ReplyEditor {...loadingBox} />
    </WritingFrame>
  ),
  play: async ({ canvasElement }) => {
    const words = within(canvasElement).getByText('Loading reply...')
    await expectOnTheEdge(canvasElement, words)
  },
}
