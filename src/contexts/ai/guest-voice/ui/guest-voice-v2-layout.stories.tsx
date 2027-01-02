// How the check-in page lays out its urgent rows, praise mark and topic list.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { PageGutterDecorator } from '../../../../../.storybook/PageGutterDecorator'
import { AuthedRouterDecorator } from '../../../../../.storybook/AuthedRouterDecorator'
import type { GuestVoicePageRead } from '../contracts'
import { PropertyGuestVoicePage } from './property-guest-voice-page'
import { PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_ELEVEN_GROUPS,
  CHECK_IN_NEUTRAL_TOPIC,
  HAMPTON_READ,
} from './guest-voice-fixtures-check-in'
import { reviewsPhrase, topicLabel } from './guest-voice-words'

const noop = () => undefined

/** The page with its rows live; no story here opens a detail. */
function PageStory({ read }: Readonly<{ read: GuestVoicePageRead }>) {
  return (
    <PropertyGuestVoicePage
      propertyId={PROPERTY_ID}
      propertyName="Hampton-like demonstration property"
      range="auto"
      onRangeChange={noop}
      content={{
        kind: 'read',
        view: {
          read,
          drawer: { target: null, onTargetChange: noop, read: { status: 'pending' } },
          retry: { onRetry: noop, retrying: false },
        },
      }}
    />
  )
}

const meta = {
  title: 'Property/GuestVoice2/Check-in layout',
  component: PageStory,
  decorators: [AuthedRouterDecorator, PageGutterDecorator],
  parameters: {
    theme: 'light',
    layout: 'fullscreen',
    viewport: { defaultViewport: 'desktopManager' },
  },
  args: { read: CHECK_IN_ELEVEN_GROUPS },
} satisfies Meta<typeof PageStory>
export default meta
type Story = StoryObj<typeof meta>

/** Where the words of one fact of a row are drawn. */
function topOfWords(row: HTMLElement, words: string): number {
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent !== words) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    return Math.round(range.getBoundingClientRect().top)
  }
  throw new Error(`No words "${words}"`)
}

const threeOnAPhone: Story['play'] = async ({ canvas }) => {
  const { items, additionalItems } = CHECK_IN_ELEVEN_GROUPS.seriousConcerns
  const groups = [...items, ...additionalItems]
  const rows = () =>
    canvas
      .getAllByRole('button')
      .filter((button) => button.textContent?.includes('Unverified'))
  expect(rows()).toHaveLength(3)
  const urgent = canvas.getByRole('heading', { name: 'Anything urgent?' })
  const fixFirst = canvas.getByRole('heading', { name: 'What should we fix first?' })
  expect(
    fixFirst.getBoundingClientRect().top - urgent.getBoundingClientRect().top,
  ).toBeLessThanOrEqual(844)

  await userEvent.click(canvas.getByRole('button', { name: /^Show 8 more groups/u }))
  const all = rows()
  expect(all).toHaveLength(groups.length)
  for (const [index, row] of all.entries()) {
    const phrase = reviewsPhrase(groups[index]!.reviewCount)
    expect(topOfWords(row, 'Unverified')).toBe(topOfWords(row, phrase))
  }
}

export const ElevenGroupsPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: threeOnAPhone,
}
export const ElevenGroupsNarrowPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: /^Show 8 more groups/u }))
    const rows = canvas
      .getAllByRole('button')
      .filter((button) => button.textContent?.includes('Unverified'))
    expect(rows).toHaveLength(11)
    const { items, additionalItems } = CHECK_IN_ELEVEN_GROUPS.seriousConcerns
    for (const [index, item] of [...items, ...additionalItems].entries())
      expect(topOfWords(rows[index]!, 'Unverified')).toBe(
        topOfWords(rows[index]!, reviewsPhrase(item.reviewCount)),
      )
  },
}

const [loved, ...alsoLoved] = HAMPTON_READ.guestsLove

/** Praise the engine calls likely rising carries a short mark, not a sentence. */
export const RisingPraise: Story = {
  args: {
    read: {
      ...HAMPTON_READ,
      guestsLove: loved
        ? [
            {
              ...loved,
              statistics: {
                ...loved.statistics,
                change: 'rising',
                evidenceLevel: 'likely',
              },
            },
            ...alsoLoved,
          ]
        : alsoLoved,
      whatChanged: [],
    },
  },
  play: async ({ canvas }) => {
    const praise = within(
      canvas
        .getByRole('heading', { name: 'What are we doing well?' })
        .closest('section')!,
    )
    await expect(praise.getAllByText('More often')[0]).toBeVisible()
    await expect(praise.queryByText(/More praise lately/u)).toBeNull()
  },
}

/** A phone topic row: the name, and one line of counts and badge under it. */
export const TopicRowsPhone: Story = {
  args: { read: HAMPTON_READ },
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvas }) => {
    const topics = within(canvas.getByRole('region', { name: 'Explore topics' }))
    const mentioned = HAMPTON_READ.everyTopic.filter(
      (row) => row.assessment.mentionedReviewCount > 0,
    )
    expect(topics.getAllByRole('listitem')).toHaveLength(mentioned.length)
    expect(topics.queryByRole('button', { name: 'Next topics' })).toBeNull()

    const judged = mentioned.find(
      (row) => row.topic === 'cleanliness' && row.assessment.status !== 'unjudged',
    )
    if (!judged) throw new Error('Fixture needs a judged cleanliness topic')
    const row = topics.getByRole('button', {
      name: (name) => name.startsWith(topicLabel(judged.topic)),
    })
    expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(64)
    const name = within(row).getByText(topicLabel(judged.topic))
    const complaints = within(row).getByText(String(judged.complaintReviews), {
      exact: false,
      selector: 'span',
      ignore: '.sr-only',
    })
    expect(complaints.getBoundingClientRect().left).toBeCloseTo(
      name.getBoundingClientRect().left,
      0,
    )
  },
}

export const NeutralTopicPhone: Story = {
  args: { read: CHECK_IN_NEUTRAL_TOPIC },
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvas }) => {
    const topics = within(canvas.getByRole('region', { name: 'Explore topics' }))
    const row = topics.getByRole('button', { name: /^Communication/u })
    const badge = within(row).getByText('Neutral feedback')
    expect(badge).toBeVisible()
    // No count words, so the badge starts the line under the name.
    expect(row.innerText).not.toMatch(/complaint|praise/u)
    const name = within(row).getByText('Communication')
    expect(badge.getBoundingClientRect().left).toBeCloseTo(
      name.getBoundingClientRect().left,
      0,
    )
  },
}

/** From a wide card the same elements stand in the header's columns. */
export const TopicColumns: Story = {
  args: { read: HAMPTON_READ },
  play: async ({ canvas }) => {
    const region = canvas.getByRole('region', { name: 'Explore topics' })
    const header = within(region).getByText('Assessment').parentElement!
    const row = within(region).getAllByRole('listitem')[0]!
    const cells = row.querySelector('button > span')!
    const left = (element: Element) => element.getBoundingClientRect().left
    const badge = cells.querySelector('[data-slot="badge"]')!
    expect(left(badge)).toBeCloseTo(left(within(header).getByText('Assessment')), 0)
    const counts = within(row).getByText('with complaints').closest('.tabular-nums')!
    expect(left(counts)).toBeCloseTo(left(within(header).getByText('Complaints')), 0)

    // One line: the picture, the name, the badge and the arrow share a middle.
    const middle = (element: Element) => {
      const box = element.getBoundingClientRect()
      return box.top + box.height / 2
    }
    const name = within(row).getByText(topicLabel(HAMPTON_READ.everyTopic[0]!.topic))
    for (const cell of [cells.querySelector('img')!, name, cells.querySelector('svg')!])
      expect(Math.abs(middle(cell) - middle(badge))).toBeLessThanOrEqual(2)
  },
}
