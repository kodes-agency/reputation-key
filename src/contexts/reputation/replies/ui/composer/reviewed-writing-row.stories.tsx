// The reviewed reply box in a phone's writing view: the same row, message and suggestion as
// `reply-writing-row.stories.tsx`, with what only this box can say. Its docked stories are
// in `reviewed-reply-compose.stories.tsx`.
import type { ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { scenario, type Mode } from './reviewed-compose-fixtures'
import { previewDraft } from './reviewed-editor-fixtures'
import { TITLE } from './reviewed-library-fixtures'
import { ReviewedReplyCompose } from './reviewed-reply-compose'
import { closeMenu, fillAndStay, openAiMenu, openMore } from './reply-tools.stories.play'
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

type Props = ComponentProps<typeof ReviewedReplyCompose> &
  Readonly<{ width?: number; height?: number }>

function Box({ width, height, ...reply }: Props) {
  return (
    <WritingFrame width={width} height={height}>
      <ReviewedReplyCompose {...reply} />
    </WritingFrame>
  )
}

const meta: Meta<typeof Box> = {
  title: 'Inbox/ReviewedWritingRow',
  component: Box,
  decorators: [withRole('PropertyManager')],
  parameters: WIDE_PHONE,
}
export default meta
type Story = StoryObj<typeof Box>

const AI = /^AI tone and language:/
const DRAFT = 'Draft with AI'
const INFO = 'How AI drafting works'
const MORE = 'More actions for this reply'
const SEND = 'Send for approval'
const WORDS = 'Thank you for telling us about the noise at breakfast.'
/** Of what the (i) says. */
const READS_THE_REVIEW = /^The AI service .* reads this one/

type Queries = ReturnType<typeof within>

function story(
  mode: Mode,
  size: Readonly<{ width: number; height: number }>,
  play: (
    canvas: Queries,
    frame: HTMLElement,
    log: ReturnType<typeof scenario>,
  ) => Promise<void>,
): Story {
  const row = scenario(mode)
  return {
    args: { ...row.args, caretRequest: 0, ...size },
    beforeEach: () => row.reset(),
    play: ({ canvasElement }) => play(within(canvasElement), canvasElement, row),
  }
}

const WIDE = { width: 440, height: 419 }
const SMALL = { width: 320, height: 308 }
const fieldIn = (canvas: Queries) => canvas.getByLabelText('Public reply')
const topOfFirstLine = (text: HTMLElement) =>
  text.getBoundingClientRect().top + parseFloat(getComputedStyle(text).paddingTop)

export const EmptyThenWords = story('provider_held', SMALL, async (canvas, frame) => {
  const field = fieldIn(canvas)
  const menu = canvas.getByRole('button', { name: AI })
  await expectRow(frame, [DRAFT, AI, INFO, MORE])
  await expectFilled(frame, DRAFT)
  await expectNoMessage(frame)
  await fillAndStay(field, WORDS)
  await expectRow(frame, [AI, INFO, MORE, SEND])
  await expectFilled(frame, SEND)
  await expect(canvas.getByRole('button', { name: AI })).toBe(menu)
  await expect(fieldIn(canvas)).toBe(field)
  await expect(field).toHaveFocus()
})

export const DraftThenUse = story('provider_held', SMALL, async (canvas, frame, log) => {
  const field = fieldIn(canvas)
  await userEvent.click(field)
  await userEvent.click(canvas.getByRole('button', { name: DRAFT }))
  const stop = await canvas.findByRole('button', { name: 'Stop' })
  await expect(stop).toHaveFocus()
  await expectRow(frame, ['Stop', MORE])
  await expectFilled(frame, null)
  await expect(field).toBeEnabled()
  await expect(
    canvas.getByRole('img', { name: 'Reply body is being written' }),
  ).toBeVisible()
  await userEvent.click(stop)
  await expect(canvas.getByRole('button', { name: DRAFT })).toHaveFocus()

  await userEvent.click(canvas.getByRole('button', { name: DRAFT }))
  const suggestion = await canvas.findByRole('region', { name: 'Draft suggestion' })
  await expect(suggestion).toHaveTextContent(/^AI suggestion · English · /)
  // More sends the review to AI again, so what that means stays in the row.
  await expectRow(frame, ['Dismiss', INFO, MORE, 'Use draft'])
  await expectFilled(frame, 'Use draft')
  await expect(fieldIn(canvas)).toBe(field)
  await expect(field).not.toBeVisible()

  const more = await openMore(canvas)
  await expect(more.getByRole('group', { name: 'Adjust draft' })).toBeVisible()
  const again = more.getByRole('menuitem', { name: 'Try again' })
  for (const item of [
    again,
    more.getByRole('menuitem', { name: 'Omit contact details' }),
  ])
    await expect(item).toHaveAccessibleDescription(READS_THE_REVIEW)
  const asked = log.requests.length
  await userEvent.click(again)
  await waitFor(() => expect(log.requests).toHaveLength(asked + 1))
  const use = await canvas.findByRole('button', { name: 'Use draft' })
  const words = topOfFirstLine(canvas.getByRole('region', { name: 'Suggested reply' }))
  await userEvent.click(use)
  await waitFor(() => expect(field).toBeVisible())
  await expect(field).toHaveValue(previewDraft().text)
  await expect(canvas.getByText('AI draft')).toBeVisible()
  await expect(topOfFirstLine(field)).toBe(words)
  await expectFilled(frame, SEND)
})

/** A rating alone has one approved reply to look at, so that comes first. */
export const PreviewReplyFirst = story('local', SMALL, async (canvas, frame, log) => {
  await expectRow(frame, ['Preview reply', MORE])
  await expectFilled(frame, 'Preview reply')
  await userEvent.click(canvas.getByRole('button', { name: 'Preview reply' }))
  const suggestion = await canvas.findByRole('region', { name: 'Draft suggestion' })
  await expect(suggestion).toHaveTextContent(/^Template · English/)
  await userEvent.click(canvas.getByRole('button', { name: 'Dismiss' }))
  await fillAndStay(fieldIn(canvas), WORDS)
  await expectRow(frame, [MORE, SEND])
  await waitFor(() => expect(log.order).toEqual(['text', 'acknowledge']), {
    timeout: 3000,
  })
  await expectEmptiedToAsk(canvas, frame, 'Preview reply', WORDS, WITHOUT_AI)
  const more = await openMore(canvas)
  await expect(more.getByRole('menuitem', { name: 'Preview reply' })).toBeVisible()
  await closeMenu()
})

export const ChooseLanguageFirst = story('rating_es', SMALL, async (canvas, frame) => {
  const field = fieldIn(canvas)
  const trigger = canvas.getByRole('button', { name: 'Choose language' })
  await expectRow(frame, ['Choose language', MORE, SEND])
  await expectFilled(frame, SEND)
  await userEvent.click(trigger)
  const menu = within(await within(document.body).findByRole('menu'))
  await userEvent.click(menu.getByRole('menuitem', { name: 'Spanish' }))
  await canvas.findByRole('region', { name: 'Draft suggestion' })
  await expect(field).not.toBeVisible()
})

/**
 * An emptied box keeps the saved reply until the manager decides: nothing is filled, and the
 * line says how to go on and offers it.
 */
async function expectEmptiedToAsk(
  canvas: Queries,
  frame: HTMLElement,
  tool: string,
  saved: string,
  wayOn = 'Undo or write something before drafting with AI.',
) {
  const field = fieldIn(canvas)
  await fillAndStay(field, '')
  await expect(shownMessages(frame)).toEqual([wayOn])
  await expectFilled(frame, null)
  await expect(canvas.getByRole('button', { name: tool })).toBeDisabled()
  await userEvent.click(canvas.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(field).toHaveValue(saved))
  await expectNoMessage(frame)
}

const emptied = (mode: Mode, tool: string, wayOn?: string) =>
  story(mode, SMALL, (canvas, frame) =>
    expectEmptiedToAsk(canvas, frame, tool, 'My original draft', wayOn),
  )
/** Where AI drafts nothing, the line does not speak of it. */
const WITHOUT_AI = 'Undo or write something first.'

export const EmptiedOverASavedReply = emptied('missing_receipt', DRAFT)
export const EmptiedOnARatingAlone = emptied('rating_es', 'Choose language', WITHOUT_AI)
/** The reply comes before the language that is missing too. */
export const EmptiedWithoutALanguage = emptied('no_language', DRAFT)

/** What is pressed while words are saved waits for the save, and the row stays as it is. */
export const SendWhileTheSaveRuns = story(
  'save_held',
  SMALL,
  async (canvas, frame, log) => {
    const field = fieldIn(canvas)
    await fillAndStay(field, 'First words.')
    await waitFor(() => expect(log.writes).toHaveLength(1), { timeout: 3000 })
    log.finishSave()
    await waitFor(() => expect(log.order).toEqual(['text', 'acknowledge']))

    await fillAndStay(field, WORDS)
    await waitFor(() => expect(log.writes).toHaveLength(2), { timeout: 3000 })
    const row = [AI, INFO, MORE, SEND]
    await expectRow(frame, row)
    for (const name of row)
      await expect(canvas.getByRole('button', { name })).toBeEnabled()
    // In More only what a running save would refuse has to wait.
    const more = await openMore(canvas)
    const item = (name: string) => more.findByRole('menuitem', { name })
    await expect(await item(TITLE)).toHaveAttribute('aria-disabled', 'true')
    await expect(await item('Delete draft…')).toHaveAttribute('aria-disabled', 'true')
    await expect(await item('Undo')).not.toHaveAttribute('aria-disabled')
    await closeMenu()

    await userEvent.click(canvas.getByRole('button', { name: SEND }))
    await expect(log.submits).toEqual([])
    log.finishSave()
    await waitFor(() => expect(log.submits).toHaveLength(1))
    await expect(log.writes.at(-1)).toMatchObject({ kind: 'text', text: WORDS })
    await expect(log.order.slice(2)).toEqual(['text', 'acknowledge', 'submit'])
  },
)

/** Opening the menu leaves the field, which saves: the draft starts after that. */
export const DraftWhileTheSaveRuns = story(
  'save_held',
  SMALL,
  async (canvas, _frame, log) => {
    await fillAndStay(fieldIn(canvas), WORDS)
    const menu = await openAiMenu(canvas)
    await waitFor(() => expect(log.writes).toHaveLength(1), { timeout: 3000 })
    await userEvent.click(menu.getByRole('menuitem', { name: DRAFT }))
    await expect(log.requests).toEqual([])
    log.finishSave()
    await expect(
      await canvas.findByRole('region', { name: 'Draft suggestion' }),
    ).toHaveTextContent(/Replaces what you wrote/)
    await expect(log.requests).toHaveLength(1)
  },
)

const NO_TEMPLATES = 'Templates could not be loaded. Try again.'
const NO_DRAFT =
  'No suggestion is available. You can write your own reply or choose a template.'

/** Templates and AI share the line: it answers what was pressed last, with its button. */
export const TheLastAnswerIsSaid = story(
  'provider_refused',
  SMALL,
  async (canvas, frame, log) => {
    const expectSaid = (words: string) =>
      waitFor(() => expect(shownMessages(frame)).toEqual([words]))
    await openMore(canvas)
    await closeMenu()
    await expectSaid(NO_TEMPLATES)
    await userEvent.click(canvas.getByRole('button', { name: DRAFT }))
    await expectSaid(NO_DRAFT)

    await userEvent.click(canvas.getByRole('button', { name: 'Use a template' }))
    await within(document.body).findByRole('menu')
    await closeMenu()
    await expectSaid(NO_TEMPLATES)
    await expect(canvas.queryByRole('button', { name: 'Use a template' })).toBeNull()

    log.library.fails = false
    await openMore(canvas)
    await closeMenu()
    await expectSaid(NO_DRAFT)
    await expect(canvas.getByRole('button', { name: 'Use a template' })).toBeVisible()
  },
)

/** The answer of AI is newer than templates that failed while it was still writing. */
export const TemplatesFailWhileDrafting = story(
  'refused_late',
  SMALL,
  async (canvas, frame, log) => {
    await userEvent.click(canvas.getByRole('button', { name: DRAFT }))
    await canvas.findByRole('button', { name: 'Stop' })
    await openMore(canvas)
    await closeMenu()
    await waitFor(() => expect(shownMessages(frame)).toEqual([NO_TEMPLATES]))
    log.refuseDraft()
    await waitFor(() => expect(shownMessages(frame)).toEqual([NO_DRAFT]))
    await expect(canvas.getByRole('button', { name: 'Use a template' })).toBeVisible()
  },
)

/** The details stand under the text, out of sight in a low view. */
export const DetailsToCheck = story(
  'details_to_check',
  SMALL,
  async (canvas, frame, log) => {
    const reason = 'Check the highlighted details below the reply before sending.'
    await expect(shownMessages(frame)).toEqual([reason])
    const send = canvas.getByRole('button', { name: SEND })
    await expect(send).toHaveAccessibleDescription(reason)
    await userEvent.click(send)
    await expect(log.submits).toEqual([])
    await fillAndStay(fieldIn(canvas), WORDS)
    await expectNoMessage(frame)
  },
)

/** What AI answers comes before the details: it was pressed last, and its button is here only. */
export const DetailsToCheckAndNoDraft = story(
  'details_refused',
  SMALL,
  async (canvas, frame) => {
    const reason = 'Check the highlighted details below the reply before sending.'
    await expect(shownMessages(frame)).toEqual([reason])
    const menu = await openAiMenu(canvas)
    await userEvent.click(menu.getByRole('menuitem', { name: DRAFT }))
    await waitFor(() => expect(shownMessages(frame)).toEqual([NO_DRAFT]))
    await expect(canvas.getByRole('button', { name: 'Use a template' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: SEND })).toHaveAccessibleDescription(
      reason,
    )
  },
)

/** A save nobody confirmed comes first, and the notice over the text stays away. */
export const LostSave = story('lost', SMALL, async (canvas, frame, log) => {
  await fillAndStay(fieldIn(canvas), WORDS)
  const retry = await canvas.findByRole(
    'button',
    { name: 'Try saving again' },
    { timeout: 5000 },
  )
  const lost = 'We couldn’t confirm the save. Try saving again or check the latest reply.'
  await expect(shownMessages(frame)).toEqual([lost])
  await expect(canvas.queryByRole('alert')).toBeNull()
  const more = await openMore(canvas)
  await expect(
    more.getByRole('menuitem', { name: 'Use latest saved reply' }),
  ).toBeVisible()
  await closeMenu()
  await userEvent.click(retry)
  await waitFor(() => expect(log.writes).toHaveLength(2))
  await waitFor(() => expect(shownMessages(frame)).not.toContain(lost))
})

export const PreviewOpen = story('manual', WIDE, async (canvas, frame) => {
  const field = fieldIn(canvas)
  await fillAndStay(field, WORDS)
  const more = await openMore(canvas)
  await userEvent.click(more.getByRole('menuitem', { name: 'Preview' }))
  await canvas.findByRole('region', { name: 'Draft preview' })
  await expectRow(frame, ['Back to draft', SEND])
  await userEvent.click(canvas.getByRole('button', { name: 'Back to draft' }))
  await expect(fieldIn(canvas)).toBe(field)
  await expect(field).toHaveFocus()
})

/** Wording that was withdrawn cannot be sent, and the button says why. */
export const WithdrawnWording = story('stale', SMALL, async (canvas, frame) => {
  const reason =
    'This wording is no longer available. Edit it or choose a new suggestion before sending.'
  await expect(shownMessages(frame)).toEqual([reason])
  await expect(canvas.getByRole('button', { name: SEND })).toHaveAccessibleDescription(
    reason,
  )
})

/** What stands in the place of the box keeps the edge of the view. */
export const ReviewUnavailable: Story = {
  args: (() => {
    const { args } = scenario('manual')
    return {
      ...args,
      ...SMALL,
      caretRequest: 0,
      detail: { ...args.detail, replyEditor: undefined },
    }
  })(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectOnTheEdge(canvasElement, canvas.getByRole('alert'))
    await expectOnTheEdge(
      canvasElement,
      canvas.getByRole('button', { name: 'Refresh review' }),
    )
  },
}
