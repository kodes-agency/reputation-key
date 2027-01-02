// The frame of a phone's writing view: title, review, text and buttons as one surface,
// in the heights an open keyboard leaves. The reply box is a stand-in with the same rows,
// so that what is measured here is the frame.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { Textarea } from '#/components/ui/textarea'
import {
  DOCK_SURFACE_CLASS,
  useDockTextareaClass,
  useDockTextRowClass,
  WRITING_BUTTON_ROW_CLASS,
  WRITING_FOOT,
} from '#/contexts/reputation/replies/ui/composer/composer-dock-rows'
import { nearestScroller } from '#/contexts/reputation/replies/ui/composer/composer-caret'
import { useComposerSaveStateReport } from '#/contexts/reputation/replies/ui/composer/composer-mode-row'
import { ReplyComposer } from '#/contexts/reputation/replies/ui/composer/reply-composer'
import type { ComposerMode } from '#/contexts/reputation/replies/ui/composer/reply-composer'
import type { ReplyAutosaveStatus } from '#/contexts/reputation/replies/ui/use-reply-autosave'
import { lineOnScreen, visibleLines } from '../../../../../.storybook/visible-lines'
import { ReplyWritingReview } from './reply-writing-review'
import { useCaretLineInView } from './use-caret-line-in-view'
import { viewHeight } from './use-visual-viewport'
import type { CSSProperties } from 'react'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { makeInboxItem } from '../../../../../.storybook/in-memory/inbox-container'

const LONG_NAME = 'Bartholomew Featherstonehaugh-Smythe'
const REPLY = Array.from({ length: 20 }, (_, line) => `Line ${line + 1}.`).join('\n')

const detail: InboxItemDetailResult = {
  item: {
    ...makeInboxItem({
      id: 'rev-frame',
      sourceType: 'review',
      status: 'open',
      rating: 4,
    }),
    reviewerName: 'Jane Doe',
  },
  reviewText:
    'The staff were friendly and the breakfast was wonderful, but the room was noisy at night and the air conditioning did not work.',
  reviewTranslatedText: null,
  reviewerProfilePhotoUrl: null,
  googleReviewUrl: null,
  googlePropertyReviewsUrl: null,
  reviewContentStatus: 'available',
  reviewRating: 4,
  feedbackComment: null,
  feedbackRatingValue: null,
  reply: null,
  analysis: null,
  feedbackHandling: null,
  responseTarget: null,
}

function ReplyBox({
  text,
  saveState,
}: Readonly<{ text: string; saveState: ReplyAutosaveStatus }>) {
  useComposerSaveStateReport(saveState)
  const [message, setMessage] = useState(false)
  return (
    <div className={DOCK_SURFACE_CLASS}>
      <div className={useDockTextRowClass()}>
        <Textarea
          aria-label="Public reply"
          placeholder="Write a reply…"
          className={useDockTextareaClass()}
          defaultValue={text}
          rows={9}
        />
      </div>
      <div {...WRITING_FOOT}>
        {message && <p className="px-4 py-2">The reply is too long to send.</p>}
        <div className={WRITING_BUTTON_ROW_CLASS}>
          <Button variant="ghost" onClick={() => setMessage(true)}>
            More
          </Button>
          <Button className="ml-auto">Send for approval</Button>
        </div>
      </div>
    </div>
  )
}

type Props = Readonly<{
  /** What an open keyboard leaves of the screen. */
  height?: number
  modes?: readonly ComposerMode[]
  recipient?: string
  editing?: boolean
  removed?: boolean
  text?: string
}>

/** As the sheet does it: the height left over the keyboard, and the name of that height. */
function WritingView({
  height = 508,
  modes = ['reply', 'note'],
  recipient = 'Jane Doe',
  editing = false,
  removed = false,
  text = '',
}: Props) {
  const [saveState, setSaveState] = useState<ReplyAutosaveStatus>('idle')
  useCaretLineInView(true, height)
  return (
    <>
      <div
        data-testid="sheet"
        data-view-height={viewHeight(height)}
        style={{ height, '--view-height': `${height}px` } as CSSProperties}
        className="flex flex-col overflow-hidden"
      >
        <ReplyComposer
          presentation="writing"
          mode="reply"
          onModeChange={() => undefined}
          modes={modes}
          editTarget={editing ? 'published' : null}
          googleReplyAbsent={removed}
          recipient={recipient}
          reviewSlot={<ReplyWritingReview detail={detail} />}
          replySlot={
            editing ? (
              <p>The published reply</p>
            ) : (
              <ReplyBox text={text} saveState={saveState} />
            )
          }
          noteSlot={<p>The note</p>}
          onWritingChange={() => undefined}
        />
      </div>
      <Button variant="outline" onClick={() => setSaveState('error')}>
        Fail the save
      </Button>
    </>
  )
}

const meta: Meta<typeof WritingView> = {
  title: 'Inbox/ReplyWritingView',
  component: WritingView,
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'mobileStaff' } },
}

export default meta
type Story = StoryObj<typeof WritingView>

const EDGE = 16
const box = (element: Element) => element.getBoundingClientRect()
const title = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('heading', { level: 2 })
const review = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('group', { name: 'Customer review' })
const field = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('textbox', { name: 'Public reply' })
const send = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('button', { name: 'Send for approval' })

/** The title says what this is and for whom, then the review, then the words. */
async function readsFromTheTitleDown(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const rows = [
    title(canvasElement),
    review(canvasElement),
    field(canvasElement),
    send(canvasElement),
  ]
  await expect(title(canvasElement)).toHaveTextContent(/^Reply to Jane Doe$/)
  await expect(canvas.getByText('Will be public on Google')).toBeVisible()
  await expect(canvas.queryByText('Public on Google')).toBeNull()
  for (const [index, row] of rows.slice(1).entries()) {
    await expect(box(row).top).toBeGreaterThanOrEqual(box(rows[index]!).bottom)
  }
}

export const TitleReviewThenText: Story = {
  play: async ({ canvasElement }) => {
    await readsFromTheTitleDown(canvasElement)
    const bar = title(canvasElement).closest('[data-writing] > * > *')!
    await expect(box(bar).height).toBe(52)
    await expect(box(bar).bottom).toBe(box(review(canvasElement)).top)
    // Every glyph, text and button box stands on one edge.
    const back = within(canvasElement).getByRole('button', { name: 'Back to review' })
    await expect(box(back.querySelector('svg')!).left).toBe(EDGE)
    await expect(box(review(canvasElement).querySelector('svg')!).left).toBe(EDGE)
    await expect(getComputedStyle(field(canvasElement)).paddingLeft).toBe(`${EDGE}px`)
    await expect(box(field(canvasElement)).left).toBe(0)
    await expect(box(send(canvasElement)).right).toBe(window.innerWidth - EDGE)
  },
}

/** Someone who may reply but not write notes gets the same view. */
export const TitleReviewThenTextWithoutNotes: Story = {
  args: { modes: ['reply'] },
  play: async ({ canvasElement }) => readsFromTheTitleDown(canvasElement),
}

/** Nothing frames the text. A mouse or a keyboard still gets a thin ring, drawn inside. */
export const TextWithoutAFrame: Story = {
  args: { text: 'Thank you.' },
  play: async ({ canvasElement }) => {
    const text = field(canvasElement)
    const style = getComputedStyle(text)
    await expect(style.borderTopWidth).toBe('0px')
    await expect(style.fontSize).toBe('16px')
    await expect(style.caretColor).not.toBe(style.color)
    await userEvent.click(text)
    const ring = getComputedStyle(text).boxShadow
    await expect(ring).toMatch(
      window.matchMedia('(pointer: fine)').matches
        ? /0px 0px 0px 2px inset/
        : /^none$|0px 0px 0px 0px/,
    )
    // The field takes every free pixel between the review and the buttons.
    await expect(box(text).top).toBe(box(review(canvasElement)).bottom)
    await expect(box(text).bottom).toBe(box(send(canvasElement).parentElement!).top)
  },
}

/** A long name is cut on its own, so the words before it and the save state stay whole. */
export const LongNameBesideTheSaveState: Story = {
  args: { recipient: LONG_NAME },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const name = canvas.getByText(LONG_NAME)
    await expect(name.scrollWidth).toBeGreaterThan(name.clientWidth)
    const before = box(title(canvasElement))
    await userEvent.click(canvas.getByRole('button', { name: 'Fail the save' }))
    const state = canvas.getByText('Not saved')
    await expect(state).toBeVisible()
    await expect(state).toHaveAttribute('aria-live', 'polite')
    await expect(box(title(canvasElement)).toJSON()).toEqual(before.toJSON())
    await expect(box(state).right).toBe(window.innerWidth - EDGE)
  },
}

/** The title and the line under it say what the band says beside the thread. */
export const EditingALiveReply: Story = {
  args: { editing: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(title(canvasElement)).toHaveTextContent(/^Edit reply to Jane Doe$/)
    await expect(canvas.getByText('Live on Google')).toBeVisible()
    await expect(canvas.queryByText(/republishes to Google/)).toBeNull()
  },
}

export const EditingARemovedReply: Story = {
  args: { editing: true, removed: true, modes: ['reply'] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Removed from Google')).toBeVisible()
    await expect(canvas.queryByText(/republishes to Google/)).toBeNull()
  },
}

/** Every height leaves three lines of the reply, and the buttons, on screen. */
function leavesThreeLines(height: number, reviewLines: number, barHeight: number): Story {
  return {
    args: { height, text: REPLY },
    play: async ({ canvasElement }) => {
      const bar = title(canvasElement).closest('[data-writing] > * > *')!
      await expect(box(bar).height).toBe(barHeight)
      const words = within(review(canvasElement)).getAllByText(
        /^The staff were friendly/,
      )[0]!
      await expect(box(words.parentElement!).height).toBe(reviewLines * 20)
      await expect(visibleLines(field(canvasElement))).toBeGreaterThanOrEqual(3)
      await expect(box(send(canvasElement)).bottom).toBeLessThanOrEqual(height)
    },
  }
}

export const At380: Story = leavesThreeLines(380, 2, 52)
export const At379: Story = leavesThreeLines(379, 1, 52)
export const At240: Story = leavesThreeLines(240, 1, 52)

/** A small phone held sideways: all but the buttons scrolls away with the text. */
export const InAVeryLowView: Story = {
  args: { height: 170, text: REPLY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Will be public on Google')).not.toBeVisible()
    const bar = title(canvasElement).closest('[data-writing] > * > *')!
    await expect(box(bar).height).toBe(44)
    const region = canvas.getByRole('region', { name: 'Composer' })
    await expect(box(send(canvasElement)).bottom).toBeLessThanOrEqual(170)
    region.scrollTop = box(field(canvasElement)).top - box(region).top
    const first = [1, 2, 3].map(
      (line) => lineOnScreen(field(canvasElement), line).visible,
    )
    await expect(first).toEqual([true, true, true])
    region.scrollTop = region.scrollHeight
    await expect(lineOnScreen(field(canvasElement), 20).visible).toBe(true)
    await expect(box(send(canvasElement)).bottom).toBeLessThanOrEqual(170)
  },
}

/** A message over the buttons takes its room from the text, not from the line being typed. */
function keepsTheLineAboveAMessage(height: number): Story {
  return {
    args: { height, text: REPLY },
    play: async ({ canvasElement }) => {
      const text = field(canvasElement) as HTMLTextAreaElement
      const foot = send(canvasElement).closest('[data-writing-foot]')!
      text.focus({ preventScroll: true })
      const end = REPLY.indexOf('Line 12.') + 'Line 12.'.length
      text.setSelectionRange(end, end)
      const scroller = nearestScroller(text)!
      scroller.scrollTop += lineOnScreen(text, 12).y + 14 - box(foot).top
      await expect(lineOnScreen(text, 12).visible).toBe(true)
      // As a check would show it while the field keeps the focus.
      within(canvasElement).getByRole('button', { name: 'More' }).click()
      await expect(text).toHaveFocus()
      await expect(
        await within(canvasElement).findByText('The reply is too long to send.'),
      ).toBeVisible()
      await waitFor(() => expect(lineOnScreen(text, 12).visible).toBe(true))
    },
  }
}

export const AMessageWhileTyping: Story = keepsTheLineAboveAMessage(419)
export const AMessageInALowView: Story = keepsTheLineAboveAMessage(250)
export const AMessageInAVeryLowView: Story = keepsTheLineAboveAMessage(200)
