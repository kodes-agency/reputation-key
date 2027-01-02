// The writing view of the phone's sheet with the real reply boxes: what starts and ends
// it, what an open keyboard leaves of it, and where the caret is afterwards. Its frame is
// measured in `reply-writing-view.stories.tsx`.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import {
  editorRead,
  previewDraft,
  savedReply,
  scope,
} from '#/contexts/reputation/replies/ui/composer/reviewed-editor-fixtures'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import { mockServerFn } from '../../../../../.storybook/mocks/mock-action'
import * as draftStream from '../../../../../.storybook/stubs/ai-reply-suggestion-stream'
import { scriptReplyCommand } from '../../../../../.storybook/stubs/review-reply-server'
import { lineOnScreen, visibleLines } from '../../../../../.storybook/visible-lines'
import {
  detailFns,
  InboxDetailSheet,
  item,
  makeDetailState,
  openArgs,
  reviewDetail,
  waitingReply,
} from '../../../../../.storybook/inbox-detail-sheet-fixtures'
import {
  replyTextarea,
  setKeyboard,
  sheetBody,
  sheetHeight,
  sheetRoot,
  startWriting,
  textField,
  withKeyboard,
} from './inbox-detail-sheet-writing.stories.play'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'

const meta: Meta<typeof InboxDetailSheet> = {
  title: 'Inbox/Detail Sheet Writing',
  component: InboxDetailSheet,
  parameters: {
    layout: 'fullscreen',
    viewport: { defaultViewport: 'mobileStaff' },
  },
}
export default meta
type Story = StoryObj<typeof InboxDetailSheet>

/** What every story starts from: the review open, by a manager who may reply. */
const Open = { decorators: [withRole('PropertyManager')], args: openArgs } satisfies Story

async function backToReview() {
  await userEvent.click(sheetBody().getByRole('button', { name: 'Back to review' }))
  await expect(sheetBody().getByRole('region', { name: 'Conversation' })).toBeVisible()
  await expect(sheetBody().getByRole('button', { name: 'Back to list' })).toBeVisible()
  await waitFor(() => expect(document.activeElement).toBe(sheetRoot()))
}

/** On a phone the reply takes the whole sheet, under its own title and the review. */
export const ReplyTakesTheWholeSheet: Story = {
  ...Open,
  play: async () => {
    await startWriting()
    const body = sheetBody()
    await expect(body.queryByRole('button', { name: 'Back to list' })).toBeNull()
    await expect(body.queryByRole('region', { name: 'Case status' })).toBeNull()
    await expect(body.queryByRole('region', { name: 'Conversation' })).toBeNull()
    await expect(body.queryByRole('tab')).toBeNull()
    // The first heading says what the screen is, also to a screen reader.
    await expect(body.getAllByRole('heading')[0]).toHaveTextContent('Reply to Jane Doe')
    await expect(body.getByText('Will be public on Google')).toBeVisible()
    const review = body.getByRole('group', { name: 'Customer review' })
    await expect(review).toHaveTextContent(/4\.0.*Quick and friendly check-in\./)
    const field = body.getByRole('textbox', textField)
    await expect(field).toHaveFocus()
    await expect(review.compareDocumentPosition(field)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  },
}

/** Nothing was typed, so going back folds the reply away again. */
export const BackToReviewFoldsAnEmptyReply: Story = {
  ...Open,
  play: async () => {
    const before = replyTextarea()
    await startWriting()
    await expect(sheetBody().getByRole('textbox', textField)).toBe(before)
    await backToReview()
    await expect(sheetBody().getByRole('button', { name: 'Reply…' })).toBeVisible()
    await expect(sheetBody().queryByRole('textbox', textField)).toBeNull()
    await expect(replyTextarea()).toBe(before)
    // A dialog the box opened can still close over the folded bar. Its press reaches
    // the box, and must not take the review away again.
    await userEvent.click(replyTextarea())
    await expect(sheetBody().getByRole('button', { name: 'Back to list' })).toBeVisible()
    await expect(sheetBody().getByRole('button', { name: 'Reply…' })).toBeVisible()
  },
}

/** Typed words stay on screen, even while they are still being saved. */
export const BackToReviewKeepsTypedWords: Story = {
  ...Open,
  play: async () => {
    const words = 'Thank you for staying with us.'
    await startWriting()
    await userEvent.type(sheetBody().getByRole('textbox', textField), words)
    await backToReview()
    const field = sheetBody().getByRole('textbox', textField)
    await expect(field).toBeVisible()
    await expect(field).toHaveValue(words)
    await expect(sheetBody().queryByRole('button', { name: 'Reply…' })).toBeNull()
    await expect(sheetBody().getByRole('tab', { name: 'Internal note' })).toBeVisible()
    // Writing on takes the whole sheet again.
    await userEvent.click(field)
    await expect(
      await sheetBody().findByRole('button', { name: 'Back to review' }),
    ).toBeVisible()
    await expect(field).toHaveFocus()
  },
}

/** The review can be read in full without leaving the reply. */
export const ReviewOpensAboveTheReply: Story = {
  ...Open,
  args: {
    ...Open.args,
    detailState: makeDetailState({
      detail: {
        ...reviewDetail,
        reviewText: 'Kahvaltı harikaydı ve personel çok ilgiliydi. '.repeat(20).trim(),
        reviewTranslatedText: 'Breakfast was wonderful. '.repeat(20).trim(),
      },
    }),
  },
  play: async () => {
    await startWriting()
    const review = sheetBody().getByRole('group', { name: 'Customer review' })
    const translation = within(review).getByText(/^Breakfast was wonderful/)
    await expect(review.getBoundingClientRect().height).toBeLessThan(60)
    await expect(translation).not.toBeVisible()
    await userEvent.click(review.querySelector('summary')!)
    await expect(translation).toBeVisible()
    await expect(within(review).getByText('Google translation')).toBeVisible()
    await expect(review.scrollHeight).toBeGreaterThan(review.clientHeight)
    await expect(review.getBoundingClientRect().height).toBeLessThanOrEqual(
      Math.ceil(window.innerHeight * 0.4),
    )
    await expect(
      sheetBody().getByRole('button', { name: 'More actions for this reply' }),
    ).toBeVisible()
  },
}

/** Without a name the title says which of the two it is, as the review does. */
function titleWithoutAName(
  reviewContentStatus: InboxItemDetailResult['reviewContentStatus'],
  title: string,
): Story {
  const nameless = { ...item, reviewerName: null }
  return {
    ...Open,
    args: {
      ...Open.args,
      item: nameless,
      detailState: makeDetailState({
        currentItem: nameless,
        detail: { ...reviewDetail, item: nameless, reviewContentStatus },
      }),
    },
    play: async () => {
      await startWriting()
      await expect(sheetBody().getByRole('heading', { name: title })).toBeVisible()
    },
  }
}
export const AnonymousCustomer = titleWithoutAName(
  'available',
  'Reply to anonymous customer',
)
export const NameNoLongerAvailable = titleWithoutAName('expired', 'Reply to this review')

/** The edit of a live reply says so while it takes the sheet, and keeps the note shut. */
export const ComposerEditingALiveReply: Story = {
  ...Open,
  args: {
    ...Open.args,
    detailState: makeDetailState({
      detail: {
        ...reviewDetail,
        reply: {
          ...waitingReply,
          status: 'published',
          approvedAt: new Date('2025-06-01T09:05:00Z'),
          publishedAt: new Date('2025-06-01T09:20:00Z'),
          publicationState: 'published',
        },
      },
    }),
  },
  play: async () => {
    const body = sheetBody()
    await userEvent.click(await body.findByRole('button', { name: 'Edit reply' }))
    await expect(
      await body.findByRole('button', { name: 'Back to review' }),
    ).toBeVisible()
    await expect(
      body.getByRole('heading', { name: 'Edit reply to Jane Doe' }),
    ).toBeVisible()
    const composer = within(body.getByRole('region', { name: 'Composer' }))
    await expect(composer.getByText('Live on Google')).toBeVisible()
    const band = 'Editing a live reply · republishes to Google'
    await expect(body.queryByText(band)).toBeNull()
    await backToReview()
    await expect(body.getByText(band)).toBeVisible()
    const noteTab = body.getByRole('tab', { name: 'Internal note' })
    await expect(noteTab).toHaveAttribute('aria-disabled', 'true')
    await expect(noteTab).toHaveAttribute('aria-describedby')
  },
}

const DRAFT_LINES = 12
const aiDraft = savedReply({
  text: Array.from({ length: DRAFT_LINES }, (_, line) => `Line ${line + 1}.`).join('\n'),
  origin: 'provider',
  aiGenerated: true,
})

/** A saved draft is there to be read before anything is tapped. */
function savedAiDraft(editor: Partial<InboxItemDetailResult>): Story {
  const draftItem = { ...item, propertyId: scope.propertyId, sourceId: scope.reviewId }
  return {
    ...Open,
    args: {
      ...Open.args,
      item: draftItem,
      detailState: makeDetailState({
        currentItem: draftItem,
        detail: { ...reviewDetail, item: draftItem, reply: aiDraft, ...editor },
      }),
    },
    play: async () => {
      // The newer box is loaded on demand.
      const field = await sheetBody().findByRole('textbox', textField, {
        timeout: 10_000,
      })
      await waitFor(() => expect(visibleLines(field)).toBeGreaterThanOrEqual(6))
      await expect(
        sheetBody().queryByRole('button', { name: 'Back to review' }),
      ).toBeNull()
    },
  }
}

export const SavedAiDraftIsReadable = savedAiDraft({})
export const SavedAiDraftIsReadableReviewed = savedAiDraft({
  replyEditor: editorRead(aiDraft),
  replyInputVersion: scope.replyInputVersion,
})

/**
 * The view moves every control, so it waits for the press to end. Otherwise an open menu
 * comes to stand under the pointer, and letting go picks whatever is there.
 */
export const ThePressEndsBeforeTheViewOpens: Story = {
  ...SavedAiDraftIsReadable,
  play: async () => {
    const body = sheetBody()
    const mouse = userEvent.setup({ pointerEventsCheck: 0 })
    const tools = await body.findByRole('button', { name: 'More actions for this reply' })
    await mouse.pointer({ keys: '[MouseLeft>]', target: tools })
    await expect(await body.findByRole('menu')).toBeVisible()
    await expect(body.queryByText('Will be public on Google')).toBeNull()
    await mouse.pointer({ keys: '[/MouseLeft]', target: tools })
    await expect(await body.findByText('Will be public on Google')).toBeVisible()
    await expect(body.getByRole('menu')).toBeVisible()
  },
}

const longDraft = savedAiDraft({
  reply: {
    ...aiDraft,
    text: 'Thank you for telling us about your stay, and for the kind words about the team. '.repeat(
      8,
    ),
  },
})

/** Presses one line of the saved draft in the open box, which starts the writing view. */
async function pressLine(line: number) {
  const field = await sheetBody().findByRole<HTMLTextAreaElement>('textbox', textField)
  const caret = document.caretPositionFromPoint(100, lineOnScreen(field, line).y)
  await userEvent.click(field)
  await sheetBody().findByRole('button', { name: 'Back to review' })
  await expect(field).toHaveFocus()
  // A press puts the caret where the finger was; a simulated one does not.
  field.setSelectionRange(caret?.offset ?? 0, caret?.offset ?? 0)
  return field
}

async function openKeyboard(visibleHeight: number) {
  setKeyboard(visibleHeight)
  await waitFor(() => expect(sheetHeight()).toBe(visibleHeight))
}

/** The keyboard opens after the press, over the very line the manager wants to change. */
export const ThePressedLineStaysAboveTheKeyboard: Story = {
  ...longDraft,
  ...withKeyboard,
  play: async () => {
    const field = await pressLine(11)
    const before = lineOnScreen(field, 11)
    await expect(before.visible).toBe(true)
    // A keyboard that covers only the end of the sheet moves nothing.
    await openKeyboard(600)
    await expect(lineOnScreen(field, 11)).toEqual(before)
    await openKeyboard(308)
    await expect(lineOnScreen(field, 11).visible).toBe(true)
    // What the keyboard uncovers while it closes looks like the sheet, not like the list.
    await expect(sheetRoot()?.style.boxShadow).toContain('var(--card)')
  },
}

/** A short window, like a small phone held sideways, still shows the words being typed. */
export const TheReplyKeepsItsLinesInAShortWindow: Story = {
  ...longDraft,
  ...withKeyboard,
  play: async () => {
    const field = await pressLine(2)
    await openKeyboard(160)
    await expect(lineOnScreen(field, 2).visible).toBe(true)
  },
}

/** A message over the buttons takes its height from the text, not the line being typed. */
export const TheTypedLineStaysAboveAMessage: Story = {
  ...longDraft,
  ...withKeyboard,
  play: async () => {
    const field = await pressLine(11)
    await openKeyboard(308)
    const scroller = field.parentElement!
    // Put the line right above the buttons, where a message takes its room, and write on.
    const { y } = lineOnScreen(field, 11)
    scroller.scrollTop -= scroller.getBoundingClientRect().bottom - y - 14
    const at = lineOnScreen(field, 11)
    await expect(at.visible).toBe(true)
    const caret = document.caretPositionFromPoint(100, at.y)?.offset ?? 0
    field.setSelectionRange(caret, caret)
    await userEvent.keyboard('{{name}')
    await waitFor(() =>
      expect(sheetBody().getByText(/Fill every template placeholder/)).toBeVisible(),
    )
    await waitFor(() => expect(lineOnScreen(field, 11).visible).toBe(true))
  },
}

/** The rows above the text give up their height before the text does. */
export const ALowViewShortensTheRowsAboveTheText: Story = {
  ...longDraft,
  ...withKeyboard,
  play: async () => {
    await pressLine(2)
    const place = sheetBody().getByText('Will be public on Google')
    await openKeyboard(508)
    await expect(sheetRoot()).not.toHaveAttribute('data-view-height')
    await openKeyboard(308)
    await expect(sheetRoot()).toHaveAttribute('data-view-height', 'low')
    await expect(place).toBeVisible()
    await openKeyboard(200)
    await expect(sheetRoot()).toHaveAttribute('data-view-height', 'very-low')
    await expect(place).not.toBeVisible()
  },
}

/** A note is written beside the thread, which needs the whole sheet to stay readable. */
export const ANoteKeepsTheWholeSheet: Story = {
  ...Open,
  ...withKeyboard,
  play: async () => {
    const whole = sheetHeight()
    await userEvent.click(sheetBody().getByRole('tab', { name: 'Internal note' }))
    const note = await sheetBody().findByRole('textbox', { name: 'Add a note' })
    setKeyboard(508)
    await userEvent.type(note, 'Ask the night team.')
    await expect(sheetHeight()).toBe(whole)
  },
}

const suggested = previewDraft().text

/**
 * `Use draft` is done once its save is, and the manager can be back at the review by
 * then. Both boxes get the same draft, each from the service it asks.
 */
function usingADraft(editor: Partial<InboxItemDetailResult>, leaves: boolean): Story {
  const draftItem = { ...item, propertyId: scope.propertyId, sourceId: scope.reviewId }
  const detail: InboxItemDetailResult = {
    ...reviewDetail,
    item: draftItem,
    reviewText:
      'The staff were friendly and the breakfast was wonderful, but the room was noisy at night.',
    reviewReplyLanguage: 'en-Latn',
    propertyDefaultReplyLanguage: 'en-Latn',
    ...editor,
  }
  let save = Promise.withResolvers<void>()
  return {
    ...Open,
    args: {
      ...Open.args,
      item: draftItem,
      detailState: makeDetailState({ currentItem: draftItem, detail }),
      detailFns: {
        ...detailFns,
        // The newer box reads the review again before it takes a draft.
        getInboxItemDetail: mockServerFn(
          async () => detail,
        ) as unknown as InboxServerFns['getInboxItemDetail'],
      },
    },
    beforeEach: () => {
      save = Promise.withResolvers<void>()
      const resets = [
        scriptReplyCommand('draftReplyFn', async () => {
          await save.promise
          const reply = savedReply({
            stateRevision: 1,
            text: suggested,
            origin: 'provider',
            aiGenerated: true,
          })
          return editor.replyEditor
            ? { status: 'saved', reply, predecessor: 'absent', restoreReceipt: null }
            : reply
        }),
        draftStream.scriptReplySuggestionStreamV2(() =>
          draftStream.draftStreamResponseV2([
            {
              step: 'done',
              sequence: 1,
              result: {
                status: 'fallback',
                kind: 'local_safe_template',
                reason: 'language_not_personalized',
                languageSource: 'explicit',
                replyText: suggested,
                concreteLanguageTag: 'en-Latn',
              },
            },
          ]),
        ),
        draftStream.scriptDraftChannel(({ data: { nonce, generation } }) =>
          draftStream.draftChannelResponse(
            draftStream.draftChannelFrames([
              { status: 'control', nonce, generation, state: 'attached' },
              previewDraft(),
            ]),
          ),
        ),
      ]
      return () => {
        save.resolve()
        for (const reset of resets) reset()
      }
    },
    play: async () => {
      await sheetBody().findByRole('button', { name: 'Reply…' })
      await startWriting()
      await userEvent.click(
        await sheetBody().findByRole(
          'button',
          { name: 'Draft with AI' },
          { timeout: 10_000 },
        ),
      )
      await userEvent.click(await sheetBody().findByRole('button', { name: 'Use draft' }))
      if (leaves) await backToReview()
      save.resolve()
      const field = replyTextarea()
      await waitFor(() => expect(field).toHaveValue(suggested))
      await waitFor(() =>
        expect(sheetBody().queryByRole('button', { name: 'Use draft' })).toBeNull(),
      )
      if (!leaves) {
        await waitFor(() => expect(field).toHaveFocus())
        return
      }
      // The caret is put back in the next frame.
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      )
      await expect(
        sheetBody().getByRole('region', { name: 'Conversation' }),
      ).toBeVisible()
      await expect(document.activeElement).toBe(sheetRoot())
    },
  }
}

const newerBox = {
  replyEditor: editorRead(),
  replyInputVersion: scope.replyInputVersion,
  replyDraftingAvailable: true,
}
export const UseDraftPutsTheCaretInTheReply = usingADraft({}, false)
export const UseDraftPutsTheCaretInTheReplyReviewed = usingADraft(newerBox, false)
export const ASavedDraftLeavesTheReviewOpen = usingADraft({}, true)
export const ASavedDraftLeavesTheReviewOpenReviewed = usingADraft(newerBox, true)
