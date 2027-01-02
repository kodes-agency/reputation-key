// Reviews from before the day a Property's Inbox starts (ADR 0057, amended
// 2027-01-02): out of Needs reply and All open, in the list Older, and named at the
// end of the two lists that leave them out. The whole page runs over the in-memory
// container, so the lists, the counts and the words are read together.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { InboxPageV2 } from './inbox-page-v2'
import {
  createInboxContainer,
  makeInboxItem,
  inboxTestIds,
  type InboxContainerOptions,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { inboxItemId, reviewId } from '#/shared/domain/ids'
import { InboxPageHarness, inboxPageFrame } from './inbox-page.stories.decorators'
import type { InboxCtx } from './inbox-types'
import { INBOX_PAGE_SIZE, type InboxSearchParams } from './inbox-search-schema'

const orgCtx: InboxCtx = { activeOrganization: { id: String(inboxTestIds.ORG) } }
const INBOX_STARTS = new Date('2024-12-01T00:00:00Z')

const recent = makeInboxItem({ id: 'recent', sourceType: 'review', rating: 5 })
const older = {
  ...makeInboxItem({ id: 'older', sourceType: 'review', rating: 3 }),
  reviewerName: 'Test Reviewer',
  sourceDate: new Date('2024-10-05T10:00:00Z'),
  assignedTo: inboxTestIds.USER,
}

/** The same Review again, as another one. */
const copyOf = (item: typeof recent, id: string) => ({
  ...item,
  id: inboxItemId(id),
  sourceId: reviewId(id),
})
const copiesOf = (item: typeof recent, count: number) =>
  Array.from({ length: count }, (_, index) => copyOf(item, `${item.id}-${index + 1}`))

function inboxOf(
  items: Parameters<ReturnType<typeof createInboxContainer>['seed']>[0],
  options?: InboxContainerOptions,
) {
  const container = createInboxContainer(options)
  container.setInboxStart(inboxTestIds.PROP, INBOX_STARTS)
  container.seed(items)
  return makeInboxFns(container)
}

const withOlder = inboxOf([recent, older])
const withoutOlder = inboxOf([recent])
const onlyOlder = inboxOf([older])
const nothingOpen = inboxOf([])
/** Nothing new speaks of breakfast or has two stars; one of the two older Reviews does both. */
const lateBreakfast = inboxOf([
  recent,
  { ...older, rating: 2, snippet: 'Breakfast was late' },
  { ...copyOf(older, 'older-praise'), rating: 5, reviewerName: 'Jane Doe' },
])
const twoPages = inboxOf([...copiesOf(recent, INBOX_PAGE_SIZE + 1), older])
const tall = inboxOf([...copiesOf(recent, 20), ...copiesOf(older, 20)])
const awaitsApproval = inboxOf([older], {
  replyStages: { awaiting: [reviewId('older')], waiting: [] },
})
const waitsForGoogle = inboxOf([older], {
  replyStages: { awaiting: [], waiting: [reviewId('older')] },
})

/** A read that stays on its way. */
const neverAnswers = (() =>
  new Promise(() => undefined)) as unknown as typeof withOlder.getInboxQueueCounts

const page = (inboxFns: typeof withOlder, initialSearch: InboxSearchParams = {}) => (
  <InboxPageHarness ctx={orgCtx} inboxFns={inboxFns} initialSearch={initialSearch} />
)

const meta: Meta<typeof InboxPageV2> = {
  title: 'Pages/Inbox/Older reviews',
  component: InboxPageV2,
  ...inboxPageFrame(SidebarStoryProvider),
}
export default meta
type Story = StoryObj<typeof InboxPageV2>

const RECENT_ROW = /^Open review from Jane Doe/
const OLDER_ROW = /^Open review from Test Reviewer/

const queues = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole('navigation', { name: 'Queues' }))

/** The sentence at the end of a list, as a whole, or null. */
const olderLine = (canvasElement: HTMLElement) =>
  within(canvasElement).queryByText(/^Older imported reviews are under/)

async function expectOlderLine(canvasElement: HTMLElement) {
  await waitFor(() =>
    expect(olderLine(canvasElement)).toHaveTextContent(
      'Older imported reviews are under Older.',
    ),
  )
}

/** Follows the line at the end of the list into Older. */
async function followOlderLine(canvasElement: HTMLElement) {
  await expectOlderLine(canvasElement)
  await userEvent.click(
    within(olderLine(canvasElement)!).getByRole('button', { name: 'Older' }),
  )
}

/** The figure beside the title of the open list. */
async function expectListTotal(canvasElement: HTMLElement, title: string, total: number) {
  const heading = await within(canvasElement).findByRole('heading', {
    level: 1,
    name: title,
  })
  await waitFor(() => expect(heading.nextElementSibling?.textContent).toBe(String(total)))
}

/** The line leads from the list on screen to Older, which holds its one review alone. */
async function expectLineOpensOlder(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  await followOlderLine(canvasElement)
  await expect(await canvas.findByRole('button', { name: OLDER_ROW })).toBeVisible()
  await expectListTotal(canvasElement, 'Older', 1)
  expect(canvas.queryByRole('button', { name: RECENT_ROW })).toBeNull()
}

/** The rail has its counts, and Older holds something. */
async function counted(canvasElement: HTMLElement) {
  await queues(canvasElement).findByRole('button', { name: 'Older' })
}

/** The list has its rows and the rail its counts, so what is missing stays missing. */
async function settled(canvasElement: HTMLElement, row: RegExp) {
  await within(canvasElement).findByRole('button', { name: row })
  await counted(canvasElement)
}

export const NeedsReplyLeadsToOlder: Story = {
  render: () => page(withOlder),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await settled(canvasElement, RECENT_ROW)
    expect(canvas.queryByRole('button', { name: OLDER_ROW })).toBeNull()
    // The rail has the number of Needs reply, so its title does not repeat it.
    expect(
      queues(canvasElement).getByRole('button', { name: /^Needs reply\s*1$/ }),
    ).toBeVisible()
    expect(canvas.getByRole('heading', { level: 1 }).nextElementSibling).toBeNull()
    await expectOlderLine(canvasElement)

    await userEvent.click(
      canvas.getByRole('checkbox', { name: 'Select item from Jane Doe' }),
    )
    await expect(await canvas.findByText('1 selected')).toBeVisible()
    await expectLineOpensOlder(canvasElement)

    expect(canvas.queryByText('1 selected')).toBeNull()
    expect(olderLine(canvasElement)).toBeNull()
    expect(queues(canvasElement).getByRole('button', { name: 'Older' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  },
}

/** The link reads as a word of its sentence. */
export const LineIsOneSize: Story = {
  render: () => page(withOlder),
  play: async ({ canvasElement }) => {
    await expectOlderLine(canvasElement)
    const line = olderLine(canvasElement)!
    const link = within(line).getByRole('button', { name: 'Older' })
    expect(getComputedStyle(line).fontSize).toBe(getComputedStyle(link).fontSize)
  },
}

/** The part of the page that scrolls: the list and what stands under it. */
const scrollRegion = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('list', { name: 'Inbox items' }).parentElement!

/** The line is the last thing in a long list, and Older starts at its first row. */
export const OlderOpensAtItsTop: Story = {
  // The app gives the Inbox the height of the window; the canvas grows with its list.
  render: () => <div className="h-[600px]">{page(tall)}</div>,
  play: async ({ canvasElement }) => {
    const leaveFromTheEnd = async () => {
      await within(canvasElement).findAllByRole('button', { name: RECENT_ROW })
      await expectOlderLine(canvasElement)
      olderLine(canvasElement)!.scrollIntoView()
      expect(scrollRegion(canvasElement).scrollTop).toBeGreaterThan(0)
      await followOlderLine(canvasElement)
      await within(canvasElement).findAllByRole('button', { name: OLDER_ROW })
      expect(scrollRegion(canvasElement).scrollTop).toBe(0)
      expect(scrollRegion(canvasElement)).toHaveFocus()
    }
    await leaveFromTheEnd()
    // The second time its rows are there at once, as tall as the list that was left.
    await userEvent.click(
      queues(canvasElement).getByRole('button', { name: /^Needs reply/ }),
    )
    await leaveFromTheEnd()
  },
}

/** A list with another page to load has not ended. */
export const LineWaitsForTheLastPage: Story = {
  render: () => page(twoPages),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const loadMore = await canvas.findByRole('button', { name: 'Load more' })
    await counted(canvasElement)
    expect(olderLine(canvasElement)).toBeNull()

    await userEvent.click(loadMore)
    await expectOlderLine(canvasElement)
    expect(canvas.getAllByRole('listitem')).toHaveLength(INBOX_PAGE_SIZE + 1)
    expect(canvas.queryByRole('button', { name: 'Load more' })).toBeNull()
  },
}

const expectNoLine =
  (row: RegExp): NonNullable<Story['play']> =>
  async ({ canvasElement }) => {
    await settled(canvasElement, row)
    expect(olderLine(canvasElement)).toBeNull()
  }

export const SearchResultsHaveNoLine: Story = {
  render: () => page(withOlder, { q: 'Great' }),
  play: expectNoLine(RECENT_ROW),
}

export const FilterResultsHaveNoLine: Story = {
  render: () => page(withOlder, { ratingMin: 4 }),
  play: expectNoLine(RECENT_ROW),
}

/** Without a match the manager is sent on to Older, and the search or filter goes along. */
const noMatchLeadsToOlder: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(await canvas.findByText('No matches')).toBeVisible()
  await expectLineOpensOlder(canvasElement)
}

export const SearchWithoutAMatch: Story = {
  render: () => page(lateBreakfast, { q: 'breakfast' }),
  play: noMatchLeadsToOlder,
}

export const FilterWithoutAMatch: Story = {
  render: () => page(lateBreakfast, { queue: 'open', ratingMax: 2 }),
  play: noMatchLeadsToOlder,
}

/** Until the count of Older has arrived, a Review may be there. */
export const NoMatchBeforeTheCounts: Story = {
  render: () =>
    page({ ...lateBreakfast, getInboxQueueCounts: neverAnswers }, { q: 'breakfast' }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No matches')).toBeVisible()
    await expectOlderLine(canvasElement)
  },
}

const noMatchHasNoLine: NonNullable<Story['play']> = async ({ canvasElement }) => {
  await expect(await within(canvasElement).findByText('No matches')).toBeVisible()
  await counted(canvasElement)
  expect(olderLine(canvasElement)).toBeNull()
}

/** All open holds every age for a period, so nothing of it is under Older. */
export const PeriodWithoutAMatch: Story = {
  render: () =>
    page(withOlder, { queue: 'open', since: '2024-11-01', until: '2024-11-30' }),
  play: noMatchHasNoLine,
}

/** Older holds Reviews only. */
export const FeedbackWithoutAMatch: Story = {
  render: () => page(withOlder, { queue: 'open', sourceType: 'feedback' }),
  play: noMatchHasNoLine,
}

/** What somebody was handed stays in Mine at any age, so nothing is left out there. */
export const MineKeepsOlder: Story = {
  render: () => page(withOlder, { queue: 'mine' }),
  play: expectNoLine(OLDER_ROW),
}

export const NothingOlder: Story = {
  render: () => page(withoutOlder),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: RECENT_ROW })
    await queues(canvasElement).findByRole('button', { name: /^Needs reply\s*1$/ })
    expect(queues(canvasElement).queryByRole('button', { name: /^Older/ })).toBeNull()
    expect(olderLine(canvasElement)).toBeNull()
  },
}

const PERIOD: InboxSearchParams = {
  queue: 'open',
  since: '2024-10-01',
  until: '2025-01-31',
}

/** A list opened for a period holds what the number that was followed counted. */
export const PeriodShowsEveryAge: Story = {
  render: () => page(withOlder, PERIOD),
  play: async ({ canvasElement }) => {
    await settled(canvasElement, OLDER_ROW)
    const rows = within(canvasElement).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    await expectListTotal(canvasElement, 'All open, any age', rows.length)
    // The rail keeps the number of the queue, which leaves Older out.
    await expect(
      queues(canvasElement).getByRole('button', { name: /^All open\s*1$/ }),
    ).toBeVisible()
    expect(olderLine(canvasElement)).toBeNull()
  },
}

export const PeriodOnAPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  render: () => page(withOlder, PERIOD),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: OLDER_ROW })).toBeVisible()
    const queueButton = canvas.getByRole('button', { name: 'All open, any age' })
    await userEvent.click(queueButton)
    const sheet = within(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', {
        name: 'Queues',
      }),
    )
    // The counts are here, and the button still shows none: its number would be smaller.
    await expect(
      await sheet.findByRole('button', { name: /^All open\s*1$/ }),
    ).toBeVisible()
    expect(queueButton).toHaveTextContent(/^All open, any age$/)
  },
}

/** Opens All open from the rail. */
async function openAllOpen(canvasElement: HTMLElement) {
  await userEvent.click(queues(canvasElement).getByRole('button', { name: /^All open/ }))
}

/** Only older Reviews wait: the empty lists say "new" and lead to them. */
export const OnlyOlderWaits: Story = {
  render: () => page(onlyOlder),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('No new review needs a reply')).toBeVisible()
    await expectOlderLine(canvasElement)
    expect(canvas.queryByText('Nothing needs a reply')).toBeNull()

    await openAllOpen(canvasElement)
    await expect(await canvas.findByText('No new open items')).toBeVisible()
    await expectOlderLine(canvasElement)
    expect(canvas.queryByText('No open items')).toBeNull()
  },
}

export const NothingOpenAtAll: Story = {
  render: () => page(nothingOpen),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Nothing needs a reply')).toBeVisible()
    expect(olderLine(canvasElement)).toBeNull()

    await openAllOpen(canvasElement)
    await expect(await canvas.findByText('No open items')).toBeVisible()
    expect(olderLine(canvasElement)).toBeNull()
  },
}

/** An older Review whose reply is on its way is in neither list, and it is still open. */
const nothingNewInAllOpen =
  (stage: RegExp): NonNullable<Story['play']> =>
  async ({ canvasElement }) => {
    await queues(canvasElement).findByRole('button', { name: stage })
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('No new open items')).toBeVisible()
    expect(canvas.queryByText('No open items')).toBeNull()
    expect(olderLine(canvasElement)).toBeNull()
  }

export const OlderAwaitsApproval: Story = {
  render: () => page(awaitsApproval, { queue: 'open' }),
  play: nothingNewInAllOpen(/^Awaiting approval\s*1$/),
}

export const OlderWaitsForGoogle: Story = {
  render: () => page(waitsForGoogle, { queue: 'open' }),
  play: nothingNewInAllOpen(/^Waiting for Google\s*1$/),
}
