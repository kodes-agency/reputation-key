// The Inbox while an answer is on its way, after a read failed, and where the browser
// refuses storage: the rows appear in the place they keep, and no number is drawn that
// the list on screen does not have.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, spyOn, userEvent, waitFor, within } from 'storybook/test'
import {
  createInboxContainer,
  makeInboxItem,
  inboxTestIds,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { InboxPageV2 } from './inbox-page-v2'
import { InboxPageHarness, inboxPageFrame } from './inbox-page.stories.decorators'
import type { InboxSearchParams } from './inbox-search-schema'
import type { InboxServerFns } from './types'

// Two open Reviews, one of them low and about breakfast, and one private message.
const container = createInboxContainer()
container.seed([
  makeInboxItem({ id: 'praise', sourceType: 'review', rating: 5 }),
  {
    ...makeInboxItem({ id: 'complaint', sourceType: 'review', rating: 3 }),
    snippet: 'Breakfast was late',
  },
  makeInboxItem({ id: 'private', sourceType: 'feedback', rating: 2 }),
])
const inboxFns = makeInboxFns(container)

const meta: Meta<typeof InboxPageV2> = {
  title: 'Pages/Inbox/Loading and failures',
  component: InboxPageV2,
  ...inboxPageFrame(SidebarStoryProvider),
}
meta.parameters = { ...meta.parameters, viewport: { defaultViewport: 'mobileStaff' } }
export default meta
type Story = StoryObj<typeof InboxPageV2>
type Play = NonNullable<Story['play']>

const COMPUTER = { viewport: { defaultViewport: 'desktopManager' } }

const inbox =
  (fns: InboxServerFns, initialSearch?: InboxSearchParams): Story['render'] =>
  () => (
    <InboxPageHarness
      ctx={{ activeOrganization: { id: String(inboxTestIds.ORG) } }}
      inboxFns={fns}
      initialSearch={initialSearch}
    />
  )

const pageOf = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)

/** How far below the top of the page the card of rows starts. */
const cardTop = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('list', { name: 'Inbox items' }).getBoundingClientRect()
    .top - canvasElement.getBoundingClientRect().top

// ── The queue counts arrive after the list ──────────────────────────────────

let counts = Promise.withResolvers<void>()
const listAnswered = fn()

const countsOnTheirWay: InboxServerFns = {
  ...inboxFns,
  getInboxQueueCounts: (async (
    ...request: Parameters<InboxServerFns['getInboxQueueCounts']>
  ) => {
    await counts.promise
    return inboxFns.getInboxQueueCounts(...request)
  }) as InboxServerFns['getInboxQueueCounts'],
  // The page records the visit once it has the list.
  stampLastInboxView: (async (
    ...request: Parameters<InboxServerFns['stampLastInboxView']>
  ) => {
    listAnswered()
    return inboxFns.stampLastInboxView(...request)
  }) as InboxServerFns['stampLastInboxView'],
}

const withLateCounts: Pick<Story, 'beforeEach' | 'render'> = {
  beforeEach: () => {
    counts = Promise.withResolvers<void>()
    listAnswered.mockClear()
  },
  render: inbox(countsOnTheirWay),
}

/** The row above the list and the rows come together, so no row moves under a thumb. */
export const PhoneRowsWaitForTheOtherKind: Story = {
  ...withLateCounts,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(listAnswered).toHaveBeenCalled())
    expect(canvas.queryAllByRole('listitem')).toHaveLength(0)

    counts.resolve()
    expect(await canvas.findAllByRole('listitem')).toHaveLength(2)
    await expect(canvas.getByRole('button', { name: /^To handle/ })).toBeVisible()
    expect(cardTop(canvasElement)).toBe(60 + 52)
  },
}

/** Counts that fail keep nothing away: the rows stand right under the bar. */
export const PhoneCountsFail: Story = {
  ...withLateCounts,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(listAnswered).toHaveBeenCalled())
    counts.reject(new Error('Unavailable'))
    expect(await within(canvasElement).findAllByRole('listitem')).toHaveLength(2)
    expect(cardTop(canvasElement)).toBe(60)
  },
}

/** Nor do counts that do not come: after a moment the rows are drawn without them. */
export const PhoneCountsDoNotCome: Story = {
  ...withLateCounts,
  play: async ({ canvasElement }) => {
    const rows = await within(canvasElement).findAllByRole(
      'listitem',
      {},
      { timeout: 5_000 },
    )
    expect(rows).toHaveLength(2)
    expect(cardTop(canvasElement)).toBe(60)
  },
}

// ── A filter or a search has just changed ───────────────────────────────────

/** Every text `read` gives while the page changes, each once. */
function recordTexts(read: () => ReadonlyArray<string>) {
  const texts = new Set<string>()
  const observer = new MutationObserver(() => {
    for (const text of read()) if (text) texts.add(text)
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  })
  return () => {
    observer.disconnect()
    return texts
  }
}

const textsOf = (elements: Iterable<Element>) =>
  Array.from(elements, (element) => element.textContent ?? '')

const resultCounts = (root: ParentNode) =>
  textsOf(root.querySelectorAll('[data-slot="result-count"]'))

async function openFilterSheet(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: /^Filters/ }))
  return within(
    await pageOf(canvasElement).findByRole('dialog', { name: 'Sort and filter' }),
  )
}

/** The number of the whole queue never stands beside a filter it was not counted with. */
export const PhoneFilterJustChosen: Story = {
  render: inbox(inboxFns),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByRole('listitem')
    const sheet = await openFilterSheet(canvasElement)
    await expect(sheet.getByRole('button', { name: 'Show 2 results' })).toBeVisible()

    const seen = recordTexts(() => {
      const chips = canvasElement.querySelector('[aria-label="Active filters"]')
      return chips
        ? [
            ...resultCounts(chips),
            ...textsOf(sheet.getAllByRole('button', { name: /result/ })),
          ]
        : []
    })
    await userEvent.click(sheet.getByRole('radio', { name: '3 stars and below' }))
    await sheet.findByRole('button', { name: 'Show 1 result' })
    await waitFor(() => expect(resultCounts(canvasElement)).toEqual(['1 of 2']))
    expect(seen()).toEqual(new Set(['Show results', 'Show 1 result', '1 of 2']))
  },
}

const countBesideTitle = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('heading', { level: 1 }).nextElementSibling?.textContent

export const ComputerSearchJustTyped: Story = {
  parameters: COMPUTER,
  render: inbox(inboxFns),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findAllByRole('listitem')
    const seen = recordTexts(() => [countBesideTitle(canvasElement) ?? ''])
    await userEvent.type(
      canvas.getByRole('searchbox', { name: 'Search reviews' }),
      'breakfast',
    )
    await waitFor(() => expect(countBesideTitle(canvasElement)).toBe('1'))
    expect(seen()).toEqual(new Set(['–', '1']))
  },
}

/** A search and a filter together leave one number, which the open search shows. */
export const PhoneSearchAndFilter: Story = {
  render: inbox(inboxFns, { q: 'breakfast', ratingMax: 3 }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const count = await canvas.findByText(/^\d+ of \d+$/)
    expect(count).toHaveTextContent('1 of 2')
    expect(canvasElement.querySelector('[data-inbox-list-header]')).toContainElement(
      count,
    )
    await expect(
      within(canvas.getByRole('group', { name: 'Active filters' })).getByRole('button', {
        name: 'Remove filter: 3 stars and below',
      }),
    ).toBeVisible()
  },
}

// ── The list could not be read ──────────────────────────────────────────────

const listFails: InboxServerFns = {
  ...inboxFns,
  getInboxItems: (async () => {
    throw new Error('Unavailable')
  }) as unknown as InboxServerFns['getInboxItems'],
}

const findFailure = (canvasElement: HTMLElement) =>
  within(canvasElement).findByText('The inbox couldn’t be loaded.')

/** Nothing was counted, so the title does not say 0. */
export const ComputerListFails: Story = {
  parameters: COMPUTER,
  render: inbox(listFails, { queue: 'older' }),
  play: async ({ canvasElement }) => {
    await findFailure(canvasElement)
    expect(countBesideTitle(canvasElement)).toBe('–')
  },
}

export const PhoneSearchFails: Story = {
  render: inbox(listFails, { q: 'breakfast' }),
  play: async ({ canvasElement }) => {
    await findFailure(canvasElement)
    expect(resultCounts(canvasElement)).toEqual([''])
  },
}

export const PhoneFilterFails: Story = {
  render: inbox(listFails, { ratingMax: 3 }),
  play: async ({ canvasElement }) => {
    await findFailure(canvasElement)
    const sheet = await openFilterSheet(canvasElement)
    await expect(sheet.getByRole('button', { name: 'Show results' })).toBeVisible()
  },
}

// ── The browser refuses storage ─────────────────────────────────────────────

/** As a browser that blocks site data answers every use of `localStorage`. */
function withStorageBlocked() {
  const storage = spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError')
  })
  return () => storage.mockRestore()
}

const expectRows: Play = async ({ canvasElement }) => {
  expect(await within(canvasElement).findAllByRole('listitem')).toHaveLength(2)
}

export const PhoneStorageBlocked: Story = {
  beforeEach: withStorageBlocked,
  render: inbox(inboxFns),
  play: expectRows,
}

/** The choice of row spacing holds for the visit. */
export const ComputerStorageBlocked: Story = {
  parameters: COMPUTER,
  beforeEach: withStorageBlocked,
  render: inbox(inboxFns),
  play: async (context) => {
    await expectRows(context)
    const { canvasElement } = context
    await userEvent.click(
      within(canvasElement).getByRole('radio', { name: 'Compact rows' }),
    )
    await waitFor(() =>
      expect(canvasElement.querySelectorAll('[data-density="compact"]')).toHaveLength(2),
    )
  },
}
