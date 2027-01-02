// The list on a phone: one card around all the rows, on the page's own ground. These
// stories measure the card, and that everything else on the ground keeps to its edges.
// What a row says is in `inbox-list.stories.tsx`.
import { useRef } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import { textBox } from '../../../../../.storybook/text-box'
import type { InboxItem } from '#/contexts/reputation/public-api'
import { Alert, AlertTitle } from '#/components/ui/alert'
import { BackLink } from '#/components/ui/back-link'
import { InboxListPanel, type InboxListPanelProps } from './inbox-list'
import {
  dateOf,
  fullLineItem,
  longNameItem,
  makeItem,
  middleOf,
  MOBILE_WIDE,
} from './inbox-list-stories-data'
import { CLEARED_INBOX_LIST_FILTERS } from './page/inbox-filters'
import { InboxQueueBar, InboxQueueShortcutRow } from './page/inbox-queue-bar'
import { managerViewer, queueCounts } from './page/inbox-queue-stories-data'

/** From the edge of the screen to the card, and to everything that stands above it. */
const GUTTER = 12
const BAR_HEIGHT = 60
/** The air a control of the bar has under it, and so what parts any two rows of controls. */
const AIR = 8

const review = (id: string, more: Partial<Parameters<typeof makeItem>[0]> = {}) =>
  makeItem({ id, sourceType: 'review', reviewerName: `Guest ${id}`, ...more })

const calm = review('calm', { rating: 5 })
const urgent = review('urgent', { rating: 1, attention: 'urgent' })
const items: ReadonlyArray<InboxItem> = [longNameItem, fullLineItem, calm, urgent]
/** More rows than the screen holds. */
const longList = [...items, ...Array.from({ length: 6 }, (_, n) => review(`no-${n}`))]

const queueProps = {
  queue: 'reply',
  counts: queueCounts,
  viewer: managerViewer,
  onQueueChange: fn(),
} as const

const phone = (defaultViewport: 'mobileNarrow' | 'mobileStaff' | 'mobileWide') => ({
  viewport: { defaultViewport },
})

/** The panel in the height that the app's two bars leave it. */
function ListOnAPhone(props: InboxListPanelProps) {
  const listRef = useRef<HTMLDivElement>(null)
  return (
    <div className="h-[560px] bg-card">
      <InboxListPanel {...props} listRef={listRef} />
    </div>
  )
}

const meta: Meta<InboxListPanelProps> = {
  title: 'Inbox/List on a phone',
  component: ListOnAPhone,
  parameters: {
    layout: 'fullscreen',
    viewport: {
      defaultViewport: 'mobileStaff',
      viewports: MOBILE_WIDE,
    },
  },
  args: {
    queue: 'reply',
    queueLabel: 'Needs reply',
    queueControl: (
      <InboxQueueBar {...queueProps} showsEveryAge={false} filtered={false} />
    ),
    hasReplyStages: true,
    showPropertyNames: true,
    items,
    totalCount: items.length,
    queueTotal: 12,
    mayHaveOlder: false,
    olderCount: 0,
    filters: CLEARED_INBOX_LIST_FILTERS,
    searchQ: undefined,
    sort: 'newest',
    selectedIds: [],
    activeItemId: undefined,
    isLoading: false,
    error: null,
    nextCursor: null,
    loadAction: { isPending: false },
    listRef: { current: null },
    assignmentOptions: [{ userId: 'owner-1', name: 'Ada Owner' }],
    viewedUpTo: null,
    isCompactLayout: true,
    bulkUpdateFn: fn() as unknown as InboxListPanelProps['bulkUpdateFn'],
    bulkAssignFn: fn() as unknown as InboxListPanelProps['bulkAssignFn'],
    onRetry: fn(),
    onShowOlder: fn(),
    onSearchChange: fn(),
    onFiltersChange: fn(),
    onSortChange: fn(),
    onClearFilters: fn(),
    onToggleSelect: fn(),
    onSelectAll: fn(),
    onDeselectAll: fn(),
    onRowClick: fn(),
    onLoadMore: fn(async () => undefined),
    onBulkDone: fn(),
    onStartSelection: fn(),
  },
}
export default meta
type Story = StoryObj<InboxListPanelProps>
type Play = NonNullable<Story['play']>

const boxOf = (element: Element) => element.getBoundingClientRect()
const middleAcross = (element: Element) =>
  (boxOf(element).left + boxOf(element).right) / 2

const panelOf = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('[data-inbox-list-panel]')!
const barOf = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('[data-inbox-list-header]')!
const cardOf = (root: HTMLElement) =>
  within(root).getByRole('list', { name: 'Inbox items' })
const fillOf = (element: Element) => getComputedStyle(element).backgroundColor
const scrollerOf = (root: HTMLElement) => cardOf(root).parentElement!
const openButtonOf = (row: HTMLElement) =>
  within(row).getByRole('button', { name: /^Open (review|feedback) from/ })

/** From card edge to card edge, which is where everything on the ground starts and ends. */
function expectOnTheEdges(...elements: ReadonlyArray<Element>) {
  for (const element of elements) {
    expect(boxOf(element).left).toBe(GUTTER)
    expect(boxOf(element).right).toBe(window.innerWidth - GUTTER)
  }
}

/** The line above a row: none, or 16 px short of the card's fill and in its frame's colour. */
function lineAbove(row: Element) {
  const line = getComputedStyle(row, '::after')
  if (line.display === 'none') return null
  const isInFrameColour =
    line.borderTopColor === getComputedStyle(row.parentElement!).borderTopColor
  const { left, right, top, borderTopWidth } = line
  return { left, right, top, borderTopWidth, isInFrameColour }
}
const INSET_LINE = {
  left: '16px',
  right: '16px',
  top: '0px',
  borderTopWidth: '1px',
  isInFrameColour: true,
}

/** One frame with these rows in it, right under `above`, and nothing else drawn around them. */
function expectCard(card: HTMLElement, rows: ReadonlyArray<Element>, above: number) {
  expectOnTheEdges(card)
  expect(boxOf(card).top).toBe(above)
  const frame = getComputedStyle(card)
  expect(frame.borderTopLeftRadius).toBe('14px')
  expect(frame.borderBottomRightRadius).toBe('14px')
  expect(frame.boxShadow).toContain('0px 1px 2px 0px')
  const edges = rows.map(boxOf)
  expect(edges[0]!.top).toBe(above + 1)
  expect(edges.at(-1)!.bottom).toBe(boxOf(card).bottom - 1)
  edges.forEach((row, index) => {
    expect(row.left).toBe(GUTTER + 1)
    expect(row.right).toBe(window.innerWidth - GUTTER - 1)
    if (index > 0) expect(row.top).toBe(edges[index - 1]!.bottom)
  })
  for (const row of rows) {
    expect(getComputedStyle(row).borderTopWidth).toBe('0px')
    expect(getComputedStyle(row).borderBottomWidth).toBe('0px')
  }
  expect(lineAbove(rows[0]!)).toBeNull()
}

/**
 * A control on the ground wears what the card does. The dark theme tints it instead, as it
 * does every outlined button, and a line around it shows its shape in both.
 */
function expectRaised(root: HTMLElement, ...controls: ReadonlyArray<Element>) {
  const isDark = document.documentElement.classList.contains('dark')
  for (const control of controls) {
    if (isDark) expect(fillOf(control)).not.toBe(fillOf(panelOf(root)))
    else expect(fillOf(control)).toBe(fillOf(cardOf(root)))
    expect(fillOf(control)).not.toBe('rgba(0, 0, 0, 0)')
    expect(getComputedStyle(control).borderTopWidth).toBe('1px')
  }
}

/** While the list scrolls, its rows end exactly where what stands above them does. */
function expectRowsEndUnder(above: Element, root: HTMLElement) {
  const scroller = scrollerOf(root)
  const edge = boxOf(above).bottom
  expect(boxOf(scroller).top).toBe(edge)
  scroller.scrollTop = scroller.scrollHeight
  expect(scroller.scrollTop).toBeGreaterThan(0)
  for (const x of [GUTTER + 20, window.innerWidth / 2]) {
    expect(scroller.contains(document.elementFromPoint(x, edge - 1))).toBe(false)
    expect(cardOf(root).contains(document.elementFromPoint(x, edge + 1))).toBe(true)
  }
  scroller.scrollTop = 0
}

/** Every point of a row opens it, from edge to edge and on the line above it, but its box. */
function expectWholeRowOpens(row: HTMLElement) {
  const open = openButtonOf(row)
  const box = within(row).queryByRole('checkbox')
  const target = box && boxOf(box)
  // Down to the row's end: a tap that misses the box a little still selects.
  const isBox = (x: number, y: number) =>
    !!target &&
    Math.abs(x - (target.left + target.right) / 2) < 22 &&
    y > middleOf(target) - 22
  const { left, right, top, bottom } = boxOf(row)
  // Short of the card's round corners.
  const across = [left + 16, left + 30, (left + right) / 2, right - 16]
  const points = [
    ...[left, ...across, right - 1].map((x) => [x, (top + bottom) / 2] as const),
    ...[top, top + 5, bottom - 5, bottom - 1].flatMap((y) =>
      across.map((x) => [x, y] as const),
    ),
  ]
  for (const [x, y] of points) {
    const hit = document.elementFromPoint(x, y)?.closest('button')
    expect(hit).toBe(isBox(x, y) ? box : open)
  }
}

/** Scrolled to its end, a card that is higher than the screen still shows ground under it. */
function expectGroundAtTheEnd(card: HTMLElement) {
  const scroller = card.parentElement!
  scroller.scrollTop = scroller.scrollHeight
  expect(scroller.scrollTop).toBeGreaterThan(0)
  expect(boxOf(scroller).bottom - boxOf(card).bottom).toBe(GUTTER)
}

const expectOneCard: Play = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = barOf(canvasElement)
  const card = cardOf(canvasElement)
  const rows = canvas.getAllByRole('listitem')
  expect(boxOf(bar).height).toBe(BAR_HEIGHT)
  expect(getComputedStyle(bar).borderBottomWidth).toBe('0px')
  expectCard(card, rows, boxOf(bar).bottom)
  expect(rows.slice(1, -1).map(lineAbove)).toEqual([INSET_LINE, INSET_LINE])

  // The bar starts and ends where the card does.
  const queue = canvas.getByRole('button', { name: /^Needs reply/ })
  expect(boxOf(queue).left).toBe(GUTTER)
  const select = canvas.getByRole('button', { name: 'Select items' })
  if (select.textContent) {
    expect(textBox(select).right).toBeCloseTo(window.innerWidth - GUTTER, 0)
  } else {
    // Below 360 px it is a glyph, whose target reaches the screen's edge and not past it.
    expect(boxOf(select).right).toBe(window.innerWidth)
  }

  // The card clips and does not scroll; the list around it does.
  expect(getComputedStyle(card).overflowY).toBe('clip')
  expect(fillOf(card)).not.toBe(fillOf(panelOf(canvasElement)))
  expectRaised(canvasElement, queue)

  for (const row of rows) {
    expectWholeRowOpens(row)
    // A pointer at rest on the date still reads the exact time.
    const date = dateOf(row)
    const hit = document.elementFromPoint(middleAcross(date), middleOf(boxOf(date)))
    expect(hit).toBe(date)
  }
}

export const OneCard: Story = { play: playInThemes(expectOneCard) }
export const OneCardNarrow: Story = {
  parameters: phone('mobileNarrow'),
  play: expectOneCard,
}
export const OneCardWide: Story = {
  parameters: phone('mobileWide'),
  play: expectOneCard,
}

export const EndOfALongList: Story = {
  args: { items: longList },
  play: async ({ canvasElement }) => {
    expectRowsEndUnder(barOf(canvasElement), canvasElement)
    expectGroundAtTheEnd(cardOf(canvasElement))
  },
}

/**
 * The fills run to the card's edges and follow its round corners. A fill ends in an edge of
 * its own, so no line is drawn there; two rows of one fill keep theirs.
 */
const expectFillsInTheCard: Play = async ({ canvasElement }) => {
  const card = cardOf(canvasElement)
  const rows = within(canvasElement).getAllByRole('listitem')
  const first = rows[0]!
  const last = rows.at(-1)!
  const { left, right, top, bottom } = boxOf(card)
  const hit = (x: number, y: number) => document.elementFromPoint(x, y)
  for (const [row, y, inward] of [
    [first, top + 2, 1],
    [last, bottom - 2, -1],
  ] as const) {
    expect(fillOf(row)).not.toBe('rgba(0, 0, 0, 0)')
    for (const [corner, side] of [
      [left + 2, 1],
      [right - 2, -1],
    ] as const) {
      expect(row.contains(hit(corner, y))).toBe(false)
      expect(row.contains(hit(corner + side * 12, y))).toBe(true)
      expect(row.contains(hit(corner, y + inward * 12))).toBe(true)
    }
  }
  const fills = rows.map(fillOf)
  for (const [index, row] of rows.entries()) {
    const isSameFill = index > 0 && fills[index] === fills[index - 1]
    expect(lineAbove(row)).toEqual(isSameFill ? INSET_LINE : null)
  }
}

export const UrgentFirstOpenLast: Story = {
  args: {
    items: [
      urgent,
      review('urgent-too', { rating: 2, attention: 'urgent' }),
      calm,
      longNameItem,
    ],
    activeItemId: longNameItem.id,
  },
  play: async (context) => {
    await expectFillsInTheCard(context)
    // The open row's bar stands on the card's edge, not where the text starts.
    const open = within(context.canvasElement).getAllByRole('listitem').at(-1)!
    const { left, width, height } = getComputedStyle(open, '::before')
    expect({ left, width }).toEqual({ left: '0px', width: '2px' })
    expect(parseFloat(height)).toBe(boxOf(open).height)
  },
}

export const OpenFirstUrgentLast: Story = {
  args: {
    items: [longNameItem, calm, review('plain'), urgent],
    activeItemId: longNameItem.id,
  },
  play: expectFillsInTheCard,
}

/** While selecting, the bar starts on the card's edge and the boxes stand where the text did. */
export const CheckedFirstAndLast: Story = {
  args: {
    items: [calm, review('checked-too'), urgent, longNameItem],
    selectionMode: true,
    selectedIds: ['calm', 'checked-too', longNameItem.id],
  },
  play: async (context) => {
    await expectFillsInTheCard(context)
    const canvas = within(context.canvasElement)
    expect(boxOf(barOf(context.canvasElement)).height).toBe(BAR_HEIGHT)
    const [all, ...boxes] = canvas.getAllByRole('checkbox')
    expect(boxOf(all!).left).toBe(GUTTER)
    expect(boxOf(canvas.getByRole('button', { name: 'Clear selection' })).right).toBe(
      window.innerWidth,
    )
    for (const box of boxes) {
      const row = boxOf(box.closest('[data-inbox-list-row]')!)
      const { left, top, width } = boxOf(box)
      expect(left).toBe(row.left + 16)
      const reach = (44 - width) / 2
      expect(left - reach).toBeGreaterThanOrEqual(row.left)
      expect(top - reach).toBeGreaterThanOrEqual(row.top)
    }
    for (const row of canvas.getAllByRole('listitem')) expectWholeRowOpens(row)
    expectRaised(
      context.canvasElement,
      canvas.getByRole('button', { name: 'Assign 3 items' }),
      canvas.getByRole('button', { name: 'Reopen' }),
    )
  },
}

/** A browser set to larger text: every size in a row grows alike. */
export const LargerBrowserText: Story = {
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getAllByRole('listitem')[0]!
    const sizes = () =>
      Array.from(openButtonOf(row).querySelectorAll('span, time'), (part) =>
        Number.parseFloat(getComputedStyle(part).fontSize),
      )
    const usual = sizes()
    try {
      document.documentElement.style.fontSize = '125%'
      expect(sizes()).toEqual(usual.map((size) => size * 1.25))
    } finally {
      document.documentElement.style.fontSize = ''
    }
  },
}

const shortcut = <InboxQueueShortcutRow {...queueProps} />
const notice = (
  <Alert variant="success">
    <AlertTitle wrap>1 of 3 reports answered. 2 still open.</AlertTitle>
  </Alert>
)

/** Chips, the other kind's queue and a notice: each starts on the card's edge, evenly apart. */
export const EverythingAboveTheCard: Story = {
  args: {
    items: longList,
    filters: { ...CLEARED_INBOX_LIST_FILTERS, attention: 'urgent', sourceType: 'review' },
    queueTotal: null,
    queueShortcut: shortcut,
    notice,
  },
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const chips = canvas.getByRole('group', { name: 'Active filters' })
    const [chip] = within(chips).getAllByRole('button')
    const toHandle = canvas.getByRole('button', { name: /^To handle/ })
    const status = canvas.getByRole('status')
    const queue = canvas.getByRole('button', { name: /^Needs reply/ })
    const controls = [queue, chip!, toHandle]
    for (const control of controls) expect(boxOf(control).left).toBe(GUTTER)
    expectRaised(canvasElement, queue, toHandle)
    expectOnTheEdges(status, cardOf(canvasElement))

    const column = [...controls, status].map(boxOf)
    const gaps = column.slice(1).map((box, index) => box.top - column[index]!.bottom)
    expect(gaps).toEqual([AIR, AIR, AIR])
    expect(boxOf(cardOf(canvasElement)).top - boxOf(status).bottom).toBe(GUTTER)
    for (const row of [chips, toHandle.parentElement!]) {
      expect(getComputedStyle(row).borderBottomWidth).toBe('0px')
    }
    expectRowsEndUnder(chips, canvasElement)

    // The row of chips clips, and leaves room for a focus ring, 2 px wide and 2 px away.
    expect(boxOf(chip!).top - boxOf(chips).top).toBeGreaterThanOrEqual(4)
    // The list clips right above its first control, whose ring is drawn inside it.
    expect(boxOf(toHandle).top).toBe(boxOf(scrollerOf(canvasElement)).top)
    toHandle.focus()
    await waitFor(() => {
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(toHandle)
      expect([outlineStyle, outlineWidth, outlineOffset]).toEqual([
        'solid',
        '2px',
        '-2px',
      ])
    })
    toHandle.blur()
  }),
}

/** The open search is a field with a frame and the card's fill, as high as the queue button. */
export const Searching: Story = {
  args: { searchQ: 'breakfast', totalCount: 4 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvasElement.querySelector('[data-slot="search-field"]')!
    expect(boxOf(barOf(canvasElement)).height).toBe(BAR_HEIGHT)
    expect(boxOf(field)).toMatchObject({ left: GUTTER, top: AIR, height: 44 })
    expect(getComputedStyle(field).borderTopWidth).toBe('1px')
    expect(fillOf(field)).not.toBe(fillOf(panelOf(canvasElement)))
    // The dark theme gives a plain input a fill, which would be a box within the frame.
    expect(fillOf(canvas.getByRole('searchbox'))).toBe('rgba(0, 0, 0, 0)')
    expect(canvas.getByText('4 of 12')).toBeVisible()
    expect(boxOf(canvas.getByRole('button', { name: 'Close search' })).right).toBe(
      window.innerWidth,
    )
    // The whole frame is the field: its edge and its glyph take a tap too.
    const box = canvas.getByRole('searchbox', { name: 'Search reviews' })
    const { left, top, height } = boxOf(field)
    for (const x of [left + 4, middleAcross(field.querySelector('svg')!)]) {
      box.blur()
      await userEvent.click(document.elementFromPoint(x, top + height / 2)!)
      expect(box).toHaveFocus()
    }
  },
}
export const SearchingNarrow: Story = {
  ...Searching,
  parameters: phone('mobileNarrow'),
}

/** A list opened from Customer voice: its words start on the card's edge too. */
export const OpenedFromAFinding: Story = {
  args: {
    items: longList,
    finding: <BackLink to="/" label="Back to Customer voice" />,
    queueLabel: 'Matching reviews',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const bar = barOf(canvasElement)
    expect(getComputedStyle(bar).borderBottomWidth).toBe('0px')
    const back = canvas.getByRole('link', { name: 'Back to Customer voice' })
    expect(boxOf(back.querySelector('svg')!).left).toBe(GUTTER)
    expect(boxOf(canvas.getByRole('heading', { level: 1 })).left).toBe(GUTTER)
    expectCard(cardOf(canvasElement), canvas.getAllByRole('listitem'), boxOf(bar).bottom)
    expectRowsEndUnder(bar, canvasElement)
  },
}

/** The rows on their way stand in the card of the rows that take their place. */
export const Loading: Story = {
  args: { items: [], isLoading: true },
  play: async ({ canvasElement }) => {
    const rows = [...canvasElement.querySelectorAll('[data-inbox-row-placeholder]')]
    expect(rows).toHaveLength(8)
    const card = rows[0]!.parentElement!
    expectCard(card, rows, BAR_HEIGHT)
    expect(rows.slice(1).map(lineAbove)).toEqual(Array(7).fill(INSET_LINE))
    expectGroundAtTheEnd(card)
  },
}

/** From a tablet up, who chose compact rows also waits for compact rows. */
export const LoadingCompactOnADesktop: Story = {
  args: { items: [], isLoading: true, compactRows: true },
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
  play: async ({ canvasElement }) => {
    const rows = [...canvasElement.querySelectorAll('[data-inbox-row-placeholder]')]
    expect(rows.map((row) => boxOf(row).height)).toEqual(Array(8).fill(45))
  },
}

/** A panel that explains has a frame of its own: no card is drawn, around it or without rows. */
const expectPanelWithoutACard =
  (words: string): Play =>
  async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(words)).toBeVisible()
    expect(canvas.queryByRole('list')).toBeNull()
    const frame = canvas.getByText(words).closest('[data-slot="empty-state"]')!
    expectOnTheEdges(frame)
    expect(boxOf(frame).top).toBe(BAR_HEIGHT)
    for (
      let on = frame.parentElement!;
      on !== panelOf(canvasElement);
      on = on.parentElement!
    ) {
      expect(fillOf(on)).toBe('rgba(0, 0, 0, 0)')
      expect(getComputedStyle(on).borderTopWidth).toBe('0px')
    }
  }

export const NothingToReplyTo: Story = {
  args: { items: [], totalCount: 0 },
  play: playInThemes(expectPanelWithoutACard('Nothing needs a reply')),
}

export const CouldNotBeRead: Story = {
  args: { items: [], totalCount: 0, error: 'The inbox couldn’t be loaded.' },
  play: playInThemes(expectPanelWithoutACard('The inbox couldn’t be loaded.')),
}

/** What follows the card brings its own air. */
export const MoreToLoad: Story = {
  args: {
    totalCount: 51,
    nextCursor: { id: 'next' as InboxItem['id'], sourceDate: new Date('2025-01-01') },
  },
  play: async ({ canvasElement }) => {
    const count = within(canvasElement).getByText('4 of 51')
    expect(boxOf(count).top - boxOf(cardOf(canvasElement)).bottom).toBe(16)
    const more = within(canvasElement).getByRole('button', { name: 'Load more' })
    expectRaised(canvasElement, more)
  },
}

export const OlderReviewsElsewhere: Story = {
  args: { olderCount: 3 },
  play: async ({ canvasElement }) => {
    const line = within(canvasElement).getByText(/^Older imported reviews are under/)
    expect(boxOf(line).top).toBe(boxOf(cardOf(canvasElement)).bottom)
  },
}
