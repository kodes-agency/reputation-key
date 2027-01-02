import { useState, type ReactNode } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Meta, StoryObj } from '@storybook/react'
import type { InboxQueue } from '#/contexts/reputation/public-api'
import { Button } from '#/components/ui/button'
import { InboxListHeader } from './inbox-list-header'
import { CLEARED_INBOX_LIST_FILTERS, type InboxListFilterValues } from './inbox-filters'
import { InboxQueueBar } from './inbox-queue-bar'
import { queueLabel } from './inbox-queues'
import { managerViewer, queueCounts, withCount } from './inbox-queue-stories-data'

const TWO_FILTERS: InboxListFilterValues = {
  ...CLEARED_INBOX_LIST_FILTERS,
  attention: 'urgent',
  sourceType: 'review',
}

const queueControl = (reply: number, filtered = false) => (
  <InboxQueueBar
    queue="reply"
    counts={{ ...queueCounts, reply }}
    viewer={managerViewer}
    showsEveryAge={false}
    filtered={filtered}
    onQueueChange={() => undefined}
  />
)

// Phone stories fill the window like the real panel does; the fixed 400px
// frame is the list column beside the queue rail.
const PHONE_FRAME = 'w-full'
const COLUMN_FRAME = 'w-[400px] max-w-full border-x'

function HeaderStory({
  queue = 'reply',
  filtered = false,
  initialSearch,
  phone = false,
  filters,
  selectionToolbar,
  totalCount = 18,
  onFiltersChange = () => undefined,
  onCompactRowsChange,
}: {
  queue?: InboxQueue
  filtered?: boolean
  initialSearch?: string
  phone?: boolean
  filters?: InboxListFilterValues
  selectionToolbar?: ReactNode
  totalCount?: number
  onFiltersChange?: (patch: Partial<InboxListFilterValues>) => void
  onCompactRowsChange?: (compact: boolean) => void
}) {
  const [search, setSearch] = useState<string | undefined>(initialSearch)
  const active =
    filters ??
    (filtered
      ? { ...CLEARED_INBOX_LIST_FILTERS, attention: 'urgent' as const }
      : CLEARED_INBOX_LIST_FILTERS)
  return (
    <div className={phone ? PHONE_FRAME : COLUMN_FRAME}>
      <InboxListHeader
        queue={queue}
        queueLabel={queueLabel(queue)}
        queueControl={queueControl(totalCount, active !== CLEARED_INBOX_LIST_FILTERS)}
        totalCount={totalCount}
        queueTotal={42}
        searchQ={search}
        filters={active}
        sort="newest"
        onSearchChange={setSearch}
        onFiltersChange={onFiltersChange}
        onSortChange={() => undefined}
        onClearFilters={() => undefined}
        onStartSelection={() => undefined}
        isCompactLayout={phone}
        onCompactRowsChange={onCompactRowsChange}
        selectionToolbar={selectionToolbar}
      />
    </div>
  )
}

const meta: Meta<typeof InboxListHeader> = {
  title: 'Inbox/List Header',
  component: InboxListHeader,
  parameters: { layout: 'centered' },
}
export default meta
type Story = StoryObj<typeof InboxListHeader>

/** What stands beside the list's title, which is its count or nothing. */
function countBesideTitle(canvasElement: HTMLElement) {
  const title = within(canvasElement).getByRole('heading', { level: 1 })
  return title.nextElementSibling?.textContent
}

// Beside the queue rail the header draws the queue's name, the sort select and the
// filter popover. The rail has the number of the whole queue, so the title has none.
export const Resting: Story = {
  render: () => <HeaderStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(countBesideTitle(canvasElement)).toBeUndefined()
    await expect(canvas.getByRole('combobox', { name: 'Sort reviews' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Filters' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Filters' }))
    // The popover is the dialog "Filters"; the compact bar's sheet is "Sort and filter".
    const page = within(canvasElement.ownerDocument.body)
    await expect(await page.findByRole('dialog', { name: 'Filters' })).toBeVisible()
    await expect(page.queryByRole('dialog', { name: 'Sort and filter' })).toBeNull()
  },
}

const expectCount: NonNullable<Story['play']> = ({ canvasElement }) => {
  expect(countBesideTitle(canvasElement)).toBe('18')
}

export const Filtered: Story = {
  render: () => <HeaderStory filtered />,
  play: expectCount,
}
/** The rail shows these two without a number. */
export const Replied: Story = {
  render: () => <HeaderStory queue="replied" />,
  play: expectCount,
}
export const Older: Story = {
  render: () => <HeaderStory queue="older" />,
  play: expectCount,
}
export const Searching: Story = {
  render: () => <HeaderStory initialSearch="breakfast" />,
}
export const OldestFirst: Story = {
  args: {
    queue: 'approval',
    queueLabel: 'Awaiting approval',
    totalCount: 4,
    queueTotal: 42,
    searchQ: undefined,
    filters: CLEARED_INBOX_LIST_FILTERS,
    sort: 'oldest',
    onSearchChange: () => undefined,
    onFiltersChange: () => undefined,
    onSortChange: () => undefined,
    onClearFilters: () => undefined,
  },
  render: (args) => (
    <div className="w-[400px] max-w-full border-x">
      <InboxListHeader {...args} />
    </div>
  ),
}

export const CompactSelectionControl: Story = {
  args: {
    queueLabel: 'Needs reply',
    totalCount: 18,
    queueTotal: 42,
    searchQ: undefined,
    filters: CLEARED_INBOX_LIST_FILTERS,
    sort: 'newest',
    onSearchChange: fn(),
    onFiltersChange: fn(),
    onSortChange: fn(),
    onClearFilters: fn(),
    onStartSelection: fn(),
    isCompactLayout: true,
  },
  render: (args) => (
    <div className="w-[820px] max-w-full border-x">
      <InboxListHeader {...args} queueControl={queueControl(18)} />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const select = within(canvasElement).getByRole('button', {
      name: 'Select items',
    })
    await expect(select).toBeVisible()
    // The same bar as on a phone; from md its controls keep their computer size.
    expectBar(canvasElement, { height: 52, control: 36 })
    await userEvent.click(select)
    await expect(args.onStartSelection).toHaveBeenCalledOnce()
  },
}

// ── Phone (below md) ───────────────────────────────────────────────────────
// `viewport` really resizes the runner window, so these take the phone's sizes.
const phoneParameters = (viewport: 'mobileStaff' | 'mobileNarrow') => ({
  layout: 'fullscreen' as const,
  viewport: { defaultViewport: viewport },
})

const PHONE_BAR = { height: 60, control: 44 } as const

/** One bar, and every control on it of one height. */
function expectBar(
  canvasElement: HTMLElement,
  { height, control }: Readonly<{ height: number; control: number }>,
) {
  const header = canvasElement.querySelector<HTMLElement>('[data-inbox-list-header]')!
  expect(header.getBoundingClientRect().height).toBe(height)
  const heights = within(header)
    .getAllByRole('button')
    .map((button) => button.getBoundingClientRect().height)
  expect(new Set(heights)).toEqual(new Set([control]))
}

async function expectPhoneControls(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expectBar(canvasElement, PHONE_BAR)
  await expect(canvas.getByRole('button', { name: /^Needs reply/ })).toBeVisible()
  await expect(canvas.getByRole('button', { name: 'Search' })).toBeVisible()
  await expect(canvas.getByRole('button', { name: /^Filters/ })).toBeVisible()
  await expect(canvas.getByRole('button', { name: 'Select items' })).toBeVisible()
  // Sort lives in the filter sheet on a phone, not on the bar.
  await expect(canvas.queryByRole('combobox', { name: 'Sort reviews' })).toBeNull()
}

export const PhoneResting: Story = {
  render: () => <HeaderStory phone />,
  parameters: phoneParameters('mobileStaff'),
  play: async ({ canvasElement }) => {
    await expectPhoneControls(canvasElement)
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Filters' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Select items' })).toHaveTextContent(
      'Select',
    )
  },
}

// The narrowest phone and the longest count that a busy queue has: the queue keeps its
// whole name, because Select is a glyph there and the queue's own glyph is gone.
export const PhoneNarrow: Story = {
  render: () => <HeaderStory phone totalCount={128} />,
  parameters: phoneParameters('mobileNarrow'),
  play: async ({ canvasElement }) => {
    await expectPhoneControls(canvasElement)
    const canvas = within(canvasElement)
    const queue = canvas.getByRole('button', { name: withCount('Needs reply', 128) })
    await expect(queue).toBeVisible()
    expect(getComputedStyle(queue).paddingLeft).toBe('10px')
    expect(getComputedStyle(queue).paddingRight).toBe('10px')
    const label = canvas.getByText('Needs reply', { selector: 'button *' })
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
    expect(canvas.getByRole('button', { name: 'Select items' }).textContent).toBe('')
  },
}

export const PhoneFiltered: Story = {
  render: () => <HeaderStory phone filters={TWO_FILTERS} />,
  parameters: phoneParameters('mobileStaff'),
  play: async ({ canvasElement }) => {
    await expectPhoneControls(canvasElement)
    await expect(
      within(canvasElement).getByRole('button', { name: 'Filters, 2 active' }),
    ).toBeVisible()
  },
}

export const PhoneSearching: Story = {
  render: () => <HeaderStory phone initialSearch="breakfast" />,
  parameters: phoneParameters('mobileStaff'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('searchbox', { name: 'Search reviews' })).toHaveValue(
      'breakfast',
    )
    await expect(canvas.getByRole('button', { name: 'Close search' })).toBeVisible()
    expectBar(canvasElement, PHONE_BAR)
    // Search replaces the bar's controls; it does not sit beside them.
    for (const name of [/^Needs reply/, /^Filters/, 'Select items'])
      expect(canvas.queryByRole('button', { name })).toBeNull()
  },
}

// The closed search takes its focused button with it. The button that opened it gets
// the focus, so a keyboard goes on from here and not from the top of the page.
const expectFocusOnSearch: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const isOnSearch = () =>
    waitFor(() => expect(canvas.getByRole('button', { name: 'Search' })).toHaveFocus())
  await userEvent.click(canvas.getByRole('button', { name: 'Close search' }))
  await isOnSearch()

  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('searchbox', { name: 'Search reviews' })).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await isOnSearch()
}

export const PhoneSearchClosed: Story = {
  ...PhoneSearching,
  play: expectFocusOnSearch,
}

export const PhoneNarrowSearchClosed: Story = {
  ...PhoneSearchClosed,
  parameters: phoneParameters('mobileNarrow'),
}

export const TabletSearchClosed: Story = {
  ...PhoneSearchClosed,
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'tablet' } },
}

export const PhoneSelection: Story = {
  render: () => (
    <HeaderStory
      phone
      selectionToolbar={
        <div className="flex min-w-0 flex-1 items-center justify-between">
          <span className="text-sm font-medium">2 selected</span>
          <Button variant="ghost" size="sm" className="-mr-2 h-9 px-2">
            Cancel
          </Button>
        </div>
      }
    />
  ),
  parameters: phoneParameters('mobileStaff'),
  play: async ({ canvasElement }) => {
    expectBar(canvasElement, PHONE_BAR)
    // The selection toolbar REPLACES the bar's controls: with it up, Cancel is
    // the only button, so nothing (the queue, Search, Filters, Select) rides beside it.
    await expect(
      within(canvasElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel'])
  },
}

export const PhoneFilterSheet: Story = {
  args: {
    // A shared view, which offers the Source choice the play makes.
    queue: 'open',
    queueLabel: 'All open',
    totalCount: 18,
    queueTotal: 42,
    searchQ: undefined,
    filters: CLEARED_INBOX_LIST_FILTERS,
    sort: 'newest',
    onSearchChange: fn(),
    onFiltersChange: fn(),
    onSortChange: fn(),
    onClearFilters: fn(),
    onStartSelection: fn(),
    isCompactLayout: true,
  },
  render: (args) => (
    <div className={PHONE_FRAME}>
      <InboxListHeader {...args} />
    </div>
  ),
  parameters: phoneParameters('mobileStaff'),
  play: async ({ args, canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Filters' }))
    const sheet = within(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', {
        name: 'Sort and filter',
      }),
    )
    const source = within(sheet.getByRole('radiogroup', { name: 'Source' }))
    await userEvent.click(source.getByRole('radio', { name: 'Reviews' }))
    await expect(args.onFiltersChange).toHaveBeenCalledWith({ sourceType: 'review' })
    await userEvent.click(
      within(sheet.getByRole('radiogroup', { name: 'Sort' })).getByRole('radio', {
        name: 'Oldest',
      }),
    )
    await expect(args.onSortChange).toHaveBeenCalledWith('oldest')
  },
}

// The header is what hands the sheet its loading state and its one-step clear,
// so this drives both through the real header rather than the sheet alone.
export const PhoneFilterSheetWhileLoading: Story = {
  args: {
    ...PhoneFilterSheet.args,
    filters: TWO_FILTERS,
    totalCount: 0,
    queueTotal: 42,
    isLoading: true,
  },
  render: PhoneFilterSheet.render,
  parameters: phoneParameters('mobileStaff'),
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Filters, 2 active' }),
    )
    const sheet = within(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', {
        name: 'Sort and filter',
      }),
    )
    await expect(sheet.getByRole('button', { name: 'Show results' })).toBeVisible()
    await userEvent.click(sheet.getByRole('button', { name: 'Clear filters' }))
    await expect(args.onClearFilters).toHaveBeenCalledTimes(1)
    await expect(args.onFiltersChange).not.toHaveBeenCalled()
    await expect(args.onSortChange).not.toHaveBeenCalled()
  },
}

async function openFilterSheet(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: /^Filters/ }))
  return within(
    await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Sort and filter',
    }),
  )
}

// A phone always draws roomy rows, so it is offered no choice between two.
export const PhoneNoRowSpacing: Story = {
  render: () => <HeaderStory phone onCompactRowsChange={() => undefined} />,
  parameters: phoneParameters('mobileStaff'),
  play: async ({ canvasElement }) => {
    const sheet = await openFilterSheet(canvasElement)
    await expect(sheet.queryByRole('radiogroup', { name: 'Row spacing' })).toBeNull()
    await expect(sheet.queryByText('Row spacing')).toBeNull()
  },
}

export const TabletRowSpacingInTheSheet: Story = {
  render: () => <HeaderStory phone onCompactRowsChange={fn()} />,
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'tablet' } },
  play: async ({ canvasElement }) => {
    const sheet = await openFilterSheet(canvasElement)
    await expect(sheet.getByRole('heading', { name: 'Row spacing' })).toBeVisible()
    const spacing = within(sheet.getByRole('radiogroup', { name: 'Row spacing' }))
    await expect(spacing.getByRole('radio', { name: 'Roomy' })).toBeChecked()
    await expect(spacing.getByRole('radio', { name: 'Compact' })).toHaveTextContent(
      'Compact',
    )
  },
}

/** Beside the rail the two choices are glyphs, and a pointer reads their names. */
export const DesktopRowSpacingTitles: Story = {
  render: () => <HeaderStory onCompactRowsChange={() => undefined} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const name of ['Roomy rows', 'Compact rows'])
      await expect(canvas.getByRole('radio', { name })).toHaveAttribute('title', name)
  },
}
