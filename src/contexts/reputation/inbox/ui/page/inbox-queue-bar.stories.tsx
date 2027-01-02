// The compact layout's queue button, which names the queue in view and opens the
// rail's sections in a bottom sheet, and the row above the list that leads to the
// other kind's open queue (ADR 0057, amended 2026-10-28 and 2027-01-02). The list
// header's stories measure the bar the button stands in.
import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { InboxPropertySelect } from './inbox-property-select'
import {
  expectHotelOptions,
  hotelCounts,
  hotels,
} from './inbox-property-select-stories-data'
import { sortScopeProperties } from './inbox-property-scope'
import { InboxQueueBar, InboxQueueShortcutRow } from './inbox-queue-bar'
import {
  managerViewer,
  queueCounts as counts,
  withCount,
} from './inbox-queue-stories-data'
import type { InboxServerFns } from './types'
import type { InboxScopeProperty } from './inbox-property-scope'

const onQueueChange = fn()

const meta: Meta<typeof InboxQueueBar> = {
  title: 'Inbox/Queue Bar',
  component: InboxQueueBar,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'mobileStaff' } },
  args: {
    queue: 'reply',
    counts,
    viewer: managerViewer,
    showsEveryAge: false,
    filtered: false,
    onQueueChange,
  },
  render: (args) => (
    <>
      <InboxQueueBar {...args} />
      <InboxQueueShortcutRow {...args} />
    </>
  ),
  beforeEach: () => onQueueChange.mockClear(),
}
export default meta
type Story = StoryObj<typeof InboxQueueBar>
type Play = NonNullable<Story['play']>

/** The sheet is a Radix portal: it lives on `document.body`, not in the story root. */
async function openSheet(canvasElement: HTMLElement, current = /^Needs reply/) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: current }))
  return within(
    await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Queues',
    }),
  )
}

/** What a button is drawn with: its fill and the line around it. */
function lookOf(button: HTMLElement) {
  const { backgroundColor, borderTopWidth, borderTopColor } = getComputedStyle(button)
  return { backgroundColor, borderTopWidth, borderTopColor }
}

/** A Reviews queue: the bar holds the button that names it, the row under it To handle. */
const expectReviewsQueue: Play = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-inbox-queue-bar]')!
  const button = canvas.getByRole('button', { name: withCount('Needs reply', 12) })
  const chip = canvas.getByRole('button', { name: withCount('To handle', 5) })
  await expect(button).toBeVisible()
  await expect(chip).toBeVisible()
  expect(within(bar).getAllByRole('button')).toEqual([button])
  expect(chip.parentElement!.getBoundingClientRect().height).toBe(52)
  // One look for the two ways to a queue; the chip is the round one.
  expect(lookOf(chip)).toEqual({ ...lookOf(button), borderTopWidth: '1px' })
  const { borderTopLeftRadius } = getComputedStyle(chip)
  expect(parseFloat(borderTopLeftRadius)).toBeGreaterThan(chip.offsetHeight / 2)

  await userEvent.click(chip)
  await expect(onQueueChange).toHaveBeenCalledWith('feedback')
}

export const Resting: Story = { play: expectReviewsQueue }

export const RestingNarrow: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: expectReviewsQueue,
}

export const RestingOnATablet: Story = {
  parameters: { viewport: { defaultViewport: 'tablet' } },
  play: expectReviewsQueue,
}

/** A filter is on: the queue's own number would read as the number of the filtered list. */
export const Filtered: Story = {
  args: { filtered: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Needs reply' })).toHaveTextContent(
      /^Needs reply$/,
    )
    // The sheet and the way to the other kind name whole queues, so they keep theirs.
    await expect(
      canvas.getByRole('button', { name: withCount('To handle', 5) }),
    ).toBeVisible()
    const sheet = await openSheet(canvasElement)
    await expect(
      sheet.getByRole('button', { name: withCount('Needs reply', 12) }),
    ).toBeVisible()
  },
}

/** From a feedback queue the chip leads back to Needs reply. */
export const FeedbackQueue: Story = {
  args: { queue: 'feedback' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('button', { name: withCount('To handle', 5) }),
    ).toBeVisible()
    await userEvent.click(
      canvas.getByRole('button', { name: withCount('Needs reply', 12) }),
    )
    await expect(onQueueChange).toHaveBeenCalledWith('reply')
  },
}

/** A closed folder carries no count of its own, and still offers the other kind. */
export const RepliedFolder: Story = {
  args: { queue: 'replied' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Replied' })).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: withCount('To handle', 5) }),
    ).toBeVisible()
  },
}

/** Mine, Escalated and All open hold both kinds already: no chip. */
export const SharedViewHasNoChip: Story = {
  args: { queue: 'escalated' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('button', { name: withCount('Escalated', 2) }),
    ).toBeVisible()
    await expect(canvas.getAllByRole('button')).toHaveLength(1)
  },
}

/** The other queue is empty: nothing to jump to. */
export const NoChipWhenTheOtherQueueIsEmpty: Story = {
  args: { counts: { ...counts, feedback: 0 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getAllByRole('button')).toHaveLength(1)
  },
}

/** Reply stages are off: the one reply row reads Open, and so does the chip back to it. */
export const WithoutReplyStages: Story = {
  args: {
    viewer: { ...managerViewer, canManageReplies: false },
    counts: { ...counts, reply: 24, approval: null, waiting: null, replyStages: false },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByRole('button', { name: withCount('Open', 24) }),
    ).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: withCount('To handle', 5) }),
    ).toBeVisible()
  },
}

export const FeedbackQueueWithoutReplyStages: Story = {
  args: {
    queue: 'feedback',
    viewer: { ...managerViewer, canManageReplies: false },
    counts: { ...counts, reply: 24, approval: null, waiting: null, replyStages: false },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: withCount('Open', 24) }))
    await expect(onQueueChange).toHaveBeenCalledWith('reply')
  },
}

/** The sheet draws the desktop rail's sections, headings and all. */
export const SheetOpen: Story = {
  play: async ({ canvasElement }) => {
    const sheet = await openSheet(canvasElement)

    await expect(sheet.getByText('Reviews')).toBeVisible()
    await expect(sheet.getByText('Private feedback')).toBeVisible()
    for (const name of [
      /^Needs reply/,
      /^Awaiting approval/,
      /^Waiting for Google/,
      /^Replied$/,
      /^To handle/,
      /^Handled$/,
      /^Mine/,
      /^Escalated/,
      /^All open/,
    ]) {
      await expect(sheet.getByRole('button', { name })).toBeVisible()
    }
    // The queue in view is the one marked current.
    await expect(sheet.getByRole('button', { name: /^Needs reply/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
  },
}

/** Choosing a queue reports it and closes the sheet. */
export const ChooseFromSheet: Story = {
  play: async ({ canvasElement }) => {
    const sheet = await openSheet(canvasElement)

    await userEvent.click(sheet.getByRole('button', { name: /^Handled$/ }))

    await expect(onQueueChange).toHaveBeenCalledWith('handled')
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).queryByRole('dialog')).toBeNull(),
    )
  },
}

/** Choosing the queue already in view closes the sheet and changes nothing. */
export const ChooseTheQueueInView: Story = {
  play: async ({ canvasElement }) => {
    const sheet = await openSheet(canvasElement)

    await userEvent.click(sheet.getByRole('button', { name: /^Needs reply/ }))

    await expect(onQueueChange).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).queryByRole('dialog')).toBeNull(),
    )
  },
}

/** A section disappears with its permission, and All open with the second kind. */
export const ReviewsOnlySheet: Story = {
  args: { viewer: { ...managerViewer, canReadFeedback: false } },
  play: async ({ canvasElement }) => {
    const sheet = await openSheet(canvasElement)

    await expect(sheet.getByText('Reviews')).toBeVisible()
    await expect(sheet.queryByText('Private feedback')).toBeNull()
    await expect(sheet.queryByRole('button', { name: /^All open/ })).toBeNull()
  },
}

/** Older reviews have a row of their own above Replied, without a number. */
export const SheetWithOlderReviews: Story = {
  args: { counts: { ...counts, older: 240 } },
  play: async ({ canvasElement }) => {
    const sheet = await openSheet(canvasElement)
    const rows = within(sheet.getByRole('group', { name: 'Reviews' }))
      .getAllByRole('button')
      .map((row) => row.textContent)

    expect(rows.slice(-2)).toEqual(['Older', 'Replied'])
  },
}

/** Once the list is open, its number stands here: no title is drawn beside it. */
export const OlderQueue: Story = {
  args: { queue: 'older', counts: { ...counts, older: 240 } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('button', { name: withCount('Older', 240) }),
    ).toBeVisible()
  },
}

/** All open for a named period or topic: the queue's own number would be too small. */
export const OpenAtAnyAge: Story = {
  args: { queue: 'open', showsEveryAge: true },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button', {
      name: 'All open, any age',
    })
    expect(button).toHaveTextContent(/^All open, any age$/)

    const sheet = await openSheet(canvasElement, /^All open, any age$/)
    await expect(
      sheet.getByRole('button', { name: withCount('All open', 24) }),
    ).toBeVisible()
  },
}

const scopeHotels = sortScopeProperties(hotels)

const scopeCounts = (async () =>
  hotelCounts) as unknown as InboxServerFns['getInboxPropertyCounts']

function ScopedQueueBar({
  properties = scopeHotels,
  ...args
}: ComponentProps<typeof InboxQueueBar> &
  Readonly<{ properties?: ReadonlyArray<InboxScopeProperty> }>) {
  const [activePropertyId, setActivePropertyId] = useState<string | null>(null)
  const active = properties.find((hotel) => hotel.id === activePropertyId)
  return (
    <InboxQueueBar
      {...args}
      scopeControl={(onChosen) => (
        <InboxPropertySelect
          scope={{
            properties,
            activePropertyId,
            includeAll: true,
            onSelect: setActivePropertyId,
          }}
          scopeLabel={active?.name ?? 'All properties'}
          queue={args.queue}
          getInboxPropertyCounts={scopeCounts}
          onChosen={onChosen}
        />
      )}
    />
  )
}

/** With several properties the sheet begins with the choice between them. */
export const SheetPropertySelect: Story = {
  render: (args) => <ScopedQueueBar {...args} />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const sheet = await openSheet(canvasElement)
    const select = sheet.getByRole('combobox', { name: 'Property: All properties' })
    const queues = sheet.getByRole('navigation', { name: 'Queues' })
    expect(
      select.compareDocumentPosition(queues) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    // The list takes the focus from the sheet; Escape gives it back and leaves the sheet.
    await userEvent.click(select)
    let list = await page.findByRole('listbox')
    await expect(page.getByText('Needs reply by property')).toBeVisible()
    await expectHotelOptions(within(list))
    await waitFor(() =>
      expect(list.closest('[data-slot="popover-content"]')).toContainElement(
        canvasElement.ownerDocument.activeElement as HTMLElement,
      ),
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('listbox')).toBeNull())
    await waitFor(() => expect(select).toHaveFocus())
    await expect(page.getByRole('dialog', { name: 'Queues' })).toBeVisible()

    // A choice closes the sheet, as a queue does, and shows the list it changed.
    await userEvent.click(select)
    list = await page.findByRole('listbox')
    await userEvent.click(within(list).getByRole('option', { name: /hotel elmwood/i }))
    await waitFor(() => expect(page.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(
        within(canvasElement).getByRole('button', { name: /^Needs reply/ }),
      ).toHaveFocus(),
    )

    const again = await openSheet(canvasElement)
    await expect(
      again.getByRole('combobox', { name: 'Property: Hotel Elmwood' }),
    ).toBeVisible()
  },
}

export const SheetPropertySelectNarrow: Story = {
  ...SheetPropertySelect,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}

const manyHotels = Array.from({ length: 40 }, (_, index) => ({
  id: `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  name: `Hotel Elmwood ${index + 1}`,
}))

/**
 * A turn of the wheel over `element`. The browser scrolls for a person's turn only, so
 * this scrolls `list` itself, unless the page has refused the turn.
 */
function turnWheel(element: Element, list: Element, deltaY: number) {
  const turn = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })
  if (element.dispatchEvent(turn)) list.scrollTop += deltaY
}

/** More properties than the list can show: it scrolls over the sheet, and stays on the screen. */
const expectScrollingList: Play = async ({ canvasElement }) => {
  const page = within(canvasElement.ownerDocument.body)
  const sheet = await openSheet(canvasElement)
  await userEvent.click(sheet.getByRole('combobox', { name: 'Property: All properties' }))
  const list = await page.findByRole('listbox')
  const popover = list.closest('[data-slot="popover-content"]')!
  await waitFor(() => {
    const { top, bottom } = popover.getBoundingClientRect()
    expect(top).toBeGreaterThanOrEqual(0)
    expect(bottom).toBeLessThanOrEqual(window.innerHeight)
  })

  turnWheel(within(list).getByRole('option', { name: 'Hotel Elmwood 1' }), list, 200)
  expect(list.scrollTop).toBe(200)
}

export const SheetManyProperties: Story = {
  render: (args) => <ScopedQueueBar {...args} properties={manyHotels} />,
  play: expectScrollingList,
}

export const SheetManyPropertiesSideways: Story = {
  ...SheetManyProperties,
  parameters: {
    viewport: {
      defaultViewport: 'sideways',
      viewports: {
        sideways: {
          name: 'Phone held sideways',
          styles: { width: '844px', height: '390px' },
        },
      },
    },
  },
}

/** With one property there is nothing to choose, so the sheet begins with the queues. */
export const SheetWithOneProperty: Story = {
  args: { scopeControl: () => null },
  play: async ({ canvasElement }) => {
    const sheet = await openSheet(canvasElement)
    await expect(sheet.getByRole('navigation', { name: 'Queues' })).toBeVisible()
    expect(sheet.queryByRole('combobox')).toBeNull()
  },
}
