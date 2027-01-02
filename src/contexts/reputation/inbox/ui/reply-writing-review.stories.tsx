// The review under the title of a phone's writing view, at the narrowest phone.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import {
  ReviewChangeScope,
  useReviewChangeReport,
} from '#/contexts/reputation/replies/ui/composer/review-change-channel'
import { ReplyWritingReview } from './reply-writing-review'
import { makeInboxItem } from '../../../../../.storybook/in-memory/inbox-container'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'

const LONG_NAME = 'Bartholomew Featherstonehaugh-Smythe'

function review(
  overrides: Partial<InboxItemDetailResult>,
  reviewerName = 'Jane Doe',
): InboxItemDetailResult {
  return {
    item: {
      ...makeInboxItem({
        id: 'rev-writing',
        sourceType: 'review',
        status: 'open',
        rating: 4,
      }),
      reviewerName,
    },
    reviewText: null,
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
    ...overrides,
  }
}

const meta: Meta<typeof ReplyWritingReview> = {
  title: 'Inbox/ReplyWritingReview',
  component: ReplyWritingReview,
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'mobileNarrow' } },
}

export default meta
type Story = StoryObj<typeof ReplyWritingReview>

function closedLine(canvasElement: HTMLElement) {
  const group = within(canvasElement).getByRole('group', { name: 'Customer review' })
  const summary = group.querySelector('summary')
  if (!summary) throw new Error('the review line does not open')
  return { group, summary, line: within(summary) }
}

/** Whether the first letter of `words` falls inside every box that clips it. */
function firstLetterShows(words: HTMLElement, upTo: HTMLElement): boolean {
  const range = document.createRange()
  range.setStart(words.firstChild!, 0)
  range.setEnd(words.firstChild!, 1)
  const letter = range.getBoundingClientRect()
  for (let box: HTMLElement | null = words; box; box = box.parentElement) {
    const { left, right } = box.getBoundingClientRect()
    const clips = getComputedStyle(box).overflowX !== 'visible'
    if (clips && (letter.left < left - 1 || letter.right > right + 1)) return false
    if (box === upTo) break
  }
  return letter.width > 0
}

/** At most two lines of 20 px, their padding and the rule. */
const CLOSED_HEIGHT = 59
const LINE_HEIGHT = 20
const heightOf = (element: Element) => element.getBoundingClientRect().height

const LONG_REVIEW =
  'The staff were friendly and the breakfast was wonderful, but the room was noisy at night, the air conditioning did not work and nobody could tell us when it would be repaired.'

/** Two lines are enough to remember the review by; a press brings every word and the name. */
export const TwoLinesUntilOpened: Story = {
  args: { detail: review({ reviewText: LONG_REVIEW }, LONG_NAME) },
  play: async ({ canvasElement }) => {
    const { group, summary, line } = closedLine(canvasElement)
    const words = line.getByText(/^The staff were friendly/)
    await expect(line.getByText('4.0')).toBeVisible()
    await expect(heightOf(group)).toBeLessThanOrEqual(CLOSED_HEIGHT)
    await expect(heightOf(words.parentElement!)).toBe(2 * LINE_HEIGHT)
    await expect(within(group).getByText(LONG_NAME)).not.toBeVisible()
    // Both ends of the line stand on the 16 px edge the whole view shares.
    const glyphs = [...summary.querySelectorAll('svg')].map((glyph) =>
      glyph.getBoundingClientRect(),
    )
    await expect(glyphs[0]!.left).toBe(16)
    await expect(glyphs.at(-1)!.right).toBe(window.innerWidth - 16)
    await userEvent.click(summary)
    await expect(words).not.toBeVisible()
    await expect(within(group).getByText(LONG_NAME)).toBeVisible()
    await expect(within(group).getByText(LONG_REVIEW)).toBeVisible()
  },
}

/** With little room above the keyboard one line is left, and the press area stays whole. */
export const OneLineInALowView: Story = {
  ...TwoLinesUntilOpened,
  decorators: [
    (Story) => (
      <div data-view-height="low">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const { summary, line } = closedLine(canvasElement)
    const words = line.getByText(/^The staff were friendly/)
    await expect(heightOf(words.parentElement!)).toBe(LINE_HEIGHT)
    await expect(heightOf(summary)).toBe(44)
    await userEvent.click(summary)
    await expect(words).not.toBeVisible()
  },
}

/** Stands for the reply box, which is where a changed review is noticed. */
function ReplyBoxReport({ changed }: Readonly<{ changed: boolean }>) {
  useReviewChangeReport(changed)
  return null
}

/** The reply box asks the manager to read the new review, so it is there to be read. */
export const OpensWhenTheCustomerChangedIt: Story = {
  args: { detail: review({ reviewText: LONG_REVIEW }) },
  render: function ChangedReview(args) {
    const [changed, setChanged] = useState(false)
    return (
      <ReviewChangeScope>
        <ReplyWritingReview {...args} />
        <Button onClick={() => setChanged(true)}>Change the review</Button>
        <ReplyBoxReport changed={changed} />
      </ReviewChangeScope>
    )
  },
  play: async ({ canvasElement }) => {
    const { group, summary } = closedLine(canvasElement)
    await expect(within(group).getByText(LONG_REVIEW)).not.toBeVisible()
    await userEvent.click(within(canvasElement).getByText('Change the review'))
    await expect(within(group).getByText(LONG_REVIEW)).toBeVisible()
    // Read and closed again, it stays closed.
    await userEvent.click(summary)
    await expect(within(group).getByText(LONG_REVIEW)).not.toBeVisible()
  },
}

/** The start of right-to-left words stays on screen. */
export const RightToLeft: Story = {
  args: {
    detail: review({
      reviewText:
        'الغرفة كانت نظيفة جدا والموظفون ساعدونا في كل شيء وسنعود مرة أخرى بالتأكيد',
    }),
  },
  play: async ({ canvasElement }) => {
    const { summary, line } = closedLine(canvasElement)
    await expect(firstLetterShows(line.getByText(/^الغرفة/), summary)).toBe(true)
  },
}

/** Text without spaces is cut by its length, so it is not read out twice in full. */
export const TextWithoutSpaces: Story = {
  args: {
    detail: review({
      reviewText: '朝食はとてもおいしく、スタッフの皆さんも親切でした。'.repeat(12),
    }),
  },
  play: async ({ canvasElement }) => {
    const words = closedLine(canvasElement).line.getByText(/^朝食/).textContent
    await expect(words.endsWith('…')).toBe(true)
    await expect([...words].length).toBeGreaterThan(81)
    await expect([...words].length).toBeLessThanOrEqual(161)
  },
}

const TRANSLATION =
  'Extraordinarily comfortable accommodations, wonderfully knowledgeable receptionists, ' +
  'exceptionally considerate housekeeping and thoroughly delightful breakfast arrangements ' +
  'throughout our entire anniversary celebration.'

/** Machine text says so on the closed line too, and is cut between words. */
export const TranslatedReview: Story = {
  args: {
    detail: review({
      reviewText: 'Odalar çok rahattı ve kahvaltı harikaydı.',
      reviewTranslatedText: TRANSLATION,
      reviewReplyLanguage: 'tr-Latn-TR',
      propertyDefaultReplyLanguage: 'en-Latn-US',
    }),
  },
  play: async ({ canvasElement }) => {
    const { group, summary, line } = closedLine(canvasElement)
    const mark = line.getByText('Translated:')
    await expect(mark).toBeVisible()
    const words = line.getByText(/^Extraordinarily/)
    await expect(words.getBoundingClientRect().width).toBeGreaterThan(0)
    const shown = words.textContent.replace(/…$/u, '')
    await expect(TRANSLATION.startsWith(`${shown} `)).toBe(true)
    await userEvent.click(summary)
    await expect(mark).not.toBeVisible()
    await expect(
      within(group).getByText('Translated from Turkish by Google'),
    ).toBeVisible()
  },
}

/** A rating with no words is a plain line with nothing to open. */
export const ReviewWithoutText: Story = {
  args: { detail: review({}) },
  play: async ({ canvasElement }) => {
    const group = within(canvasElement).getByRole('group', { name: 'Customer review' })
    await expect(within(group).getByText('No written review')).toBeVisible()
    await expect(within(group).getByText('4.0')).toBeVisible()
    await expect(heightOf(group)).toBeLessThanOrEqual(CLOSED_HEIGHT)
    await expect(group.querySelector('summary')).toBeNull()
    // The title above says who wrote it.
    await expect(within(group).queryByText('Jane Doe')).toBeNull()
  },
}
