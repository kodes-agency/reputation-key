// How much of the Inbox a phone shows: where the first review stands and how many
// reviews are whole on the screen. Then which numbers and names stand around the list,
// so that none of them is said twice. The app's top bar and bottom bar are not part of
// these stories.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import { propertyId } from '#/shared/domain/ids'
import {
  createInboxContainer,
  makeInboxItem,
  inboxTestIds,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { InboxPageV2 } from './inbox-page-v2'
import { InboxPageHarness, inboxPageFrame } from './inbox-page.stories.decorators'
import type { InboxCtx } from './inbox-types'
import type { InboxSearchParams } from './inbox-search-schema'

const orgCtx: InboxCtx = { activeOrganization: { id: String(inboxTestIds.ORG) } }
const HOUR_MS = 60 * 60 * 1_000

const SHORT = 'Great service, highly recommend!'
const LONG =
  'The room was quiet and very clean, and the staff at the front desk helped us with every question.'

/** An inbox of these Reviews, newest first and an hour apart. */
function inboxOf(reviews: ReadonlyArray<ReturnType<typeof makeInboxItem>>) {
  const container = createInboxContainer()
  container.seed(
    reviews.map((review, index) => ({
      ...review,
      sourceDate: new Date(Date.UTC(2025, 0, 2) - index * HOUR_MS),
    })),
  )
  return makeInboxFns(container)
}

const fiveStars = (id: string) => makeInboxItem({ id, sourceType: 'review', rating: 5 })

const twelveReviews = Array.from({ length: 12 }, (_, index) => ({
  ...fiveStars(`standard-${index + 1}`),
  snippet: index % 2 === 0 ? SHORT : LONG,
}))
const standardFns = inboxOf(twelveReviews)

const meta: Meta<typeof InboxPageV2> = {
  title: 'Pages/Inbox/Layout',
  component: InboxPageV2,
  ...inboxPageFrame(SidebarStoryProvider),
}
meta.parameters = { ...meta.parameters, viewport: { defaultViewport: 'mobileStaff' } }
export default meta
type Story = StoryObj<typeof InboxPageV2>

const boxOf = (element: Element) => element.getBoundingClientRect()

const listHeader = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>('[data-inbox-list-header]')!

async function rowsOf(canvasElement: HTMLElement) {
  await within(canvasElement).findAllByRole('listitem')
  return [...canvasElement.querySelectorAll('[data-inbox-list-row]')]
}

/** The card of rows: its top edge is where the list starts. */
const cardOf = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('list', { name: 'Inbox items' })

const expectNineWholeReviews: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const rows = await rowsOf(canvasElement)
  expect(boxOf(cardOf(canvasElement)).top - boxOf(canvasElement).top).toBe(60)

  const upper = boxOf(listHeader(canvasElement)).bottom
  const whole = rows
    .map(boxOf)
    .filter((row) => row.top >= upper && row.bottom <= window.innerHeight)
  expect(whole.length).toBeGreaterThanOrEqual(9)
}

/** One property: no row names it. */
export const PhoneOneProperty: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={standardFns}
      initialSearch={{ propertyId: String(inboxTestIds.PROP) }}
    />
  ),
  play: expectNineWholeReviews,
}

/** All properties: every row names its own. */
export const PhoneAllProperties: Story = {
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={standardFns} />,
  play: expectNineWholeReviews,
}

/** Held sideways a phone can be wider than the list: the ground beside it is the list's own. */
export const PhoneSideways: Story = {
  ...PhoneAllProperties,
  parameters: {
    viewport: {
      defaultViewport: 'sideways',
      viewports: {
        sideways: { name: 'Small sideways', styles: { width: '740px', height: '390px' } },
      },
    },
  },
  play: async ({ canvasElement }) => {
    await rowsOf(canvasElement)
    const panel = canvasElement.querySelector('[data-inbox-list-panel]')!
    const page = panel.parentElement!.parentElement!
    expect(boxOf(panel).width).toBe(680)
    expect(boxOf(page).width).toBe(740)
    const ground = getComputedStyle(page).backgroundColor
    expect(ground).not.toBe('rgba(0, 0, 0, 0)')
    expect(ground).toBe(getComputedStyle(panel).backgroundColor)
  },
}

const otherKindFns = inboxOf([
  ...twelveReviews,
  makeInboxItem({ id: 'private', sourceType: 'feedback', rating: 2 }),
])

/** The way to the private feedback is the first thing in the list, and scrolls with it. */
export const PhoneOtherKindLeadsTheList: Story = {
  // The app gives the Inbox the height of the window; the canvas grows with its list.
  render: () => (
    <div className="h-[600px]">
      <InboxPageHarness ctx={orgCtx} inboxFns={otherKindFns} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await rowsOf(canvasElement)
    const chip = await canvas.findByRole('button', { name: /^To handle/ })
    const card = cardOf(canvasElement)
    const region = card.parentElement!
    expect(region.firstElementChild).toContainElement(chip)
    expect(boxOf(card).top - boxOf(canvasElement).top).toBe(60 + 52)

    region.scrollTop = 52
    expect(boxOf(card).top).toBe(boxOf(listHeader(canvasElement)).bottom)
    region.scrollTop = 0
  },
}

const fiveAndThreeStarsFns = inboxOf([
  ...twelveReviews,
  ...Array.from({ length: 3 }, (_, index) => ({
    ...fiveStars(`low-${index + 1}`),
    rating: 3,
  })),
])

/** With a filter the chips say how much of the queue is left, and the queue button says nothing. */
export const PhoneFiltered: Story = {
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={fiveAndThreeStarsFns}
      initialSearch={{ ratingMax: 3, sort: 'oldest' }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await rowsOf(canvasElement)).toHaveLength(3)
    const filters = canvas.getByRole('group', { name: 'Active filters' })
    await waitFor(() => expect(filters.firstElementChild).toHaveTextContent(/^3 of 15$/))
    // The row takes 52 px between the bar and the card.
    expect(boxOf(cardOf(canvasElement)).top - boxOf(canvasElement).top).toBe(60 + 52)
    const queueButton = canvas.getByRole('button', { name: 'Needs reply' })
    expect(queueButton).toHaveTextContent(/^Needs reply$/)
    await expect(canvas.getByRole('button', { name: 'Filters, 1 active' })).toBeVisible()

    // Without the filter the button counts the queue again; the order changes no number.
    await userEvent.click(
      within(filters).getByRole('button', { name: 'Remove filter: 3 stars and below' }),
    )
    await waitFor(() => expect(queueButton).toHaveTextContent(/^Needs reply\s*15$/))
    expect(filters).toHaveTextContent(/^Oldest first$/)
  },
}

const cedar = { id: String(inboxTestIds.PROP), name: 'Cedar Bay Lodge' }
const rila = {
  id: 'prop-00000000-0000-0000-0000-000000000002',
  name: 'Rila Grand Hotel',
}
const twoPropertiesFns = inboxOf([
  { ...fiveStars('cedar-1'), propertyName: cedar.name },
  {
    ...fiveStars('rila-1'),
    propertyId: propertyId(rila.id),
    propertyName: rila.name,
    reviewerName: 'Test Reviewer',
  },
])

/** The address holds the property, as the two routes of the Inbox do. */
function TwoPropertiesInbox({
  initialSearch = {},
  isRilaRemoved = false,
}: Readonly<{ initialSearch?: InboxSearchParams; isRilaRemoved?: boolean }>) {
  const [search, setSearch] = useState(initialSearch)
  const scoped = [cedar, rila].find((property) => property.id === search.propertyId)
  return (
    <InboxPageV2
      ctx={orgCtx}
      search={search}
      onNavigate={(to) => setSearch((prev) => ({ ...prev, ...to.search(prev) }))}
      inboxFns={twoPropertiesFns}
      scopeLabel={scoped?.name ?? 'All properties'}
      propertyScope={{
        properties: isRilaRemoved ? [cedar] : [cedar, rila],
        removed: isRilaRemoved ? [rila] : [],
        activePropertyId: scoped?.id ?? null,
        includeAll: true,
        onSelect: (id) => setSearch({ propertyId: id ?? undefined }),
      }}
    />
  )
}

async function pickProperty(select: HTMLElement, option: RegExp) {
  await userEvent.click(select)
  const page = within(select.ownerDocument.body)
  const properties = within(await page.findByRole('listbox'))
  await userEvent.click(properties.getByRole('option', { name: option }))
}

/** With several properties the sheet of the queue button also chooses the property. */
export const PhonePropertyChoice: Story = {
  render: () => <TwoPropertiesInbox />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    expect(await rowsOf(canvasElement)).toHaveLength(2)
    await userEvent.click(canvas.getByRole('button', { name: /^Needs reply/ }))
    const queues = within(await page.findByRole('dialog', { name: 'Queues' }))
    await pickProperty(
      queues.getByRole('combobox', { name: 'Property: All properties' }),
      /^Rila Grand Hotel/,
    )

    await waitFor(() => expect(page.queryByRole('dialog')).toBeNull())
    await expect(
      await canvas.findByRole('button', { name: /^Open review from Test Reviewer/ }),
    ).toBeVisible()
    await waitFor(() => expect(canvas.getAllByRole('listitem')).toHaveLength(1))
  },
}

/** On a computer the rail's select names the property, so the list's heading does not. */
export const DesktopOnePropertyChosen: Story = {
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
  render: () => <TwoPropertiesInbox initialSearch={{ propertyId: cedar.id }} />,
  play: async ({ canvasElement }) => {
    expect(await rowsOf(canvasElement)).toHaveLength(1)
    expect(listHeader(canvasElement)).toHaveTextContent(/^Needs reply/)
    expect(listHeader(canvasElement)).not.toHaveTextContent(cedar.name)
    const rail = canvasElement.querySelector<HTMLElement>('[data-inbox-queue-rail]')!
    await expect(
      within(rail).getByRole('combobox', { name: `Property: ${cedar.name}` }),
    ).toBeVisible()
  },
}

/** On a tablet the one list keeps a readable width, with its chips above it. */
export const TabletOneList: Story = {
  parameters: { viewport: { defaultViewport: 'tablet' } },
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={fiveAndThreeStarsFns}
      initialSearch={{ ratingMax: 3 }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const rows = await rowsOf(canvasElement)
    const panel = canvasElement.querySelector('[data-inbox-list-panel]')!
    expect(boxOf(panel).width).toBeLessThanOrEqual(680)
    const filters = canvas.getByRole('group', { name: 'Active filters' })
    await expect(
      within(filters).getByRole('button', { name: 'Remove filter: 3 stars and below' }),
    ).toBeVisible()

    await userEvent.click(within(rows[0] as HTMLElement).getByRole('button'))
    const page = within(canvasElement.ownerDocument.body)
    await expect(await page.findByRole('dialog')).toBeVisible()
  },
}

/** On a computer the focus goes back to Filters once the last chip is gone. */
export const DesktopLastChipRemoved: Story = {
  // No viewport of that name: the runner's own window, 1200 px wide.
  parameters: { viewport: { defaultViewport: 'reset' } },
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={fiveAndThreeStarsFns}
      initialSearch={{ queue: 'open', ratingMax: 3 }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await rowsOf(canvasElement)
    await expect(canvasElement.querySelector('[data-inbox-queue-rail]')).not.toBeNull()
    const remove = canvas.getByRole('button', {
      name: 'Remove filter: 3 stars and below',
    })
    remove.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Filters' })).toHaveFocus(),
    )
  },
}

/** The header's select says the order on a computer, so no chip repeats it. */
export const DesktopOrderHasNoChip: Story = {
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
  render: () => (
    <InboxPageHarness
      ctx={orgCtx}
      inboxFns={fiveAndThreeStarsFns}
      initialSearch={{
        queue: 'open',
        sourceType: 'review',
        ratingMax: 3,
        sort: 'oldest',
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await rowsOf(canvasElement)
    const filters = canvas.getByRole('group', { name: 'Active filters' })
    expect(filters).not.toHaveTextContent('Oldest first')

    // Clear takes the filters, and the whole row with them. The order stays in the header.
    await userEvent.click(within(filters).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(filters).not.toBeInTheDocument())
    expect(canvas.queryByRole('group', { name: 'Active filters' })).toBeNull()
    const order = canvas.getByRole('combobox', { name: 'Sort reviews' })
    expect(order).toHaveTextContent('Oldest')
    await userEvent.click(order)
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(await page.findByRole('option', { name: 'Newest' }))
    await waitFor(() => expect(order).toHaveTextContent('Newest'))
  },
}

/** The browser holds the choice of compact rows for the length of one story. */
function withStoredCompactRows() {
  window.localStorage.setItem('inbox-row-spacing', 'compact')
  return () => window.localStorage.removeItem('inbox-row-spacing')
}

const densitiesOf = async (canvasElement: HTMLElement) =>
  new Set((await rowsOf(canvasElement)).map((row) => row.getAttribute('data-density')))

/** The choice a computer made is still there on the next visit. */
export const TabletKeepsCompactRows: Story = {
  parameters: { viewport: { defaultViewport: 'tablet' } },
  beforeEach: withStoredCompactRows,
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={standardFns} />,
  play: async ({ canvasElement }) => {
    await waitFor(async () =>
      expect(await densitiesOf(canvasElement)).toEqual(new Set(['compact'])),
    )
  },
}

/** A phone draws roomy rows whatever is stored, and leaves the stored choice alone. */
export const PhoneStaysRoomy: Story = {
  beforeEach: withStoredCompactRows,
  render: () => <InboxPageHarness ctx={orgCtx} inboxFns={standardFns} />,
  play: async ({ canvasElement }) => {
    expect(await densitiesOf(canvasElement)).toEqual(new Set(['roomy']))
    expect(window.localStorage.getItem('inbox-row-spacing')).toBe('compact')
  },
}

/** Opens the first Review, reads the open item's header, and leaves it again. */
async function expectOpenHeader(
  canvasElement: HTMLElement,
  leave: 'Back to list' | 'Close detail',
  words: RegExp,
) {
  const page = within(canvasElement.ownerDocument.body)
  const [first] = await rowsOf(canvasElement)
  await userEvent.click(
    within(first as HTMLElement).getByRole('button', { name: /^Open review from/ }),
  )
  const back = await page.findByRole('button', { name: leave })
  await expect(back.closest('header')).toHaveTextContent(words)
  await userEvent.click(back)
  await waitFor(() => expect(page.queryByRole('button', { name: leave })).toBeNull())
}

const NAMES_NO_PROPERTY = /^Google review$/
const NAMES_ITS_PROPERTY = /^Google review· Cedar Bay Lodge$/

/** The open item says its property only while All properties is on screen. */
export const PhoneOpenReviewNamesItsProperty: Story = {
  name: 'Open Review names its property, phone',
  render: () => <TwoPropertiesInbox initialSearch={{ propertyId: cedar.id }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectOpenHeader(canvasElement, 'Back to list', NAMES_NO_PROPERTY)
    await userEvent.click(await canvas.findByRole('button', { name: /^Needs reply/ }))
    const page = within(canvasElement.ownerDocument.body)
    const queues = within(await page.findByRole('dialog', { name: 'Queues' }))
    await pickProperty(
      queues.getByRole('combobox', { name: `Property: ${cedar.name}` }),
      /^All properties/,
    )
    await waitFor(() => expect(page.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(canvas.getAllByRole('listitem')).toHaveLength(2))
    await expectOpenHeader(canvasElement, 'Back to list', NAMES_ITS_PROPERTY)
  },
}

export const DesktopOpenReviewNamesItsProperty: Story = {
  name: 'Open Review names its property, computer',
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
  render: () => <TwoPropertiesInbox initialSearch={{ propertyId: cedar.id }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectOpenHeader(canvasElement, 'Close detail', NAMES_NO_PROPERTY)
    await pickProperty(
      canvas.getByRole('combobox', { name: `Property: ${cedar.name}` }),
      /^All properties/,
    )
    await waitFor(() => expect(canvas.getAllByRole('listitem')).toHaveLength(2))
    await expectOpenHeader(canvasElement, 'Close detail', NAMES_ITS_PROPERTY)
  },
}

/** The property name on each row, in the order of the list; null on a row without one. */
const propertyNamesOf = async (canvasElement: HTMLElement) =>
  (await rowsOf(canvasElement)).map(
    (row) => row.querySelector('[id^="inbox-property-"]')?.textContent ?? null,
  )

/** The frame around the page already names the only property, so nothing in it does. */
export const PhoneOnlyPropertyIsNotRepeated: Story = {
  render: () => (
    <InboxPageV2
      ctx={orgCtx}
      search={{}}
      onNavigate={fn()}
      inboxFns={standardFns}
      propertyScope={{
        properties: [cedar],
        activePropertyId: null,
        includeAll: true,
        onSelect: fn(),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    expect(new Set(await propertyNamesOf(canvasElement))).toEqual(new Set([null]))
  },
}

/** Reviews of a removed property stay in the list, so both places say whose they are. */
export const PhoneRemovedPropertyKeepsNames: Story = {
  render: () => <TwoPropertiesInbox isRilaRemoved />,
  play: async ({ canvasElement }) => {
    expect(await propertyNamesOf(canvasElement)).toEqual([cedar.name, rila.name])
    await expectOpenHeader(canvasElement, 'Back to list', NAMES_ITS_PROPERTY)
  },
}
