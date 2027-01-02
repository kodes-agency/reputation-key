// Inbox list — Gmail-style multi-line rows with per-row checkbox selection
// and row click to open detail. Presentational; rows are React.memo'd. Stories
// cover populated/empty/selected states, reply-state chips, and select +
// row-open interactions. Items use distinct reviewer names so per-row
// aria-labels are unambiguous.
import type { Decorator, Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import { InboxList } from './inbox-list'
import { InboxListSkeleton } from './page/inbox-list-states'
import type { InboxItem } from '#/contexts/reputation/public-api'

// Minimal local factory — distinct names/snippets so getBy* queries are unique.
// Mirrors the makeInboxItem field shape from .storybook/in-memory/inbox-container.
function makeItem(opts: {
  id: string
  sourceType: 'review' | 'feedback'
  status?: InboxItem['status']
  rating?: number
  reviewerName?: string
  snippet?: string | null
  contentAvailability?: InboxItem['contentAvailability']
  isEscalated?: boolean
  propertyName?: string
  reviewLanguageCode?: string
  attention?: InboxItem['attention']
  managerPriority?: InboxItem['managerPriority']
  replyState?: InboxItem['replyState']
  assignedTo?: string | null
  createdAt?: Date
}): InboxItem {
  return {
    id: opts.id as InboxItem['id'],
    organizationId: 'org-1' as InboxItem['organizationId'],
    propertyId: 'prop-1' as InboxItem['propertyId'],
    sourceType: opts.sourceType,
    sourceId: opts.id as InboxItem['sourceId'],
    status: opts.status ?? 'open',
    rating: opts.rating ?? 4,
    sourceDate: new Date('2025-01-01'),
    platform: 'google',
    snippet:
      opts.snippet === undefined ? 'Great service, highly recommend!' : opts.snippet,
    ...(opts.contentAvailability !== undefined
      ? { contentAvailability: opts.contentAvailability }
      : {}),
    assignedTo: (opts.assignedTo ?? null) as InboxItem['assignedTo'],
    reviewerName: opts.reviewerName ?? 'Anonymous',
    propertyName: opts.propertyName ?? 'Acme Hotel',
    reviewLanguageCode: opts.reviewLanguageCode,
    attention: opts.attention,
    managerPriority: opts.managerPriority ?? null,
    ...(opts.replyState !== undefined ? { replyState: opts.replyState } : {}),
    isEscalated: opts.isEscalated ?? false,
    escalatedAt: null,
    escalatedBy: null,
    escalationResolvedAt: null,
    escalationResolvedBy: null,
    closedAt: null,
    firstReplySubmittedAt: null,
    firstReplyPublishedAt: null,
    commandRevision: 1,
    createdAt: opts.createdAt ?? new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  }
}

const items: ReadonlyArray<InboxItem> = [
  makeItem({
    id: 'rev-1',
    sourceType: 'review',
    status: 'open',
    rating: 4,
    reviewerName: 'Alice Reviewer',
    reviewLanguageCode: 'en',
  }),
  makeItem({
    id: 'rev-2',
    sourceType: 'review',
    status: 'open',
    rating: 5,
    reviewerName: 'Bob Critic',
    snippet: 'Fantastic experience overall.',
    propertyName: 'Beachside Resort',
    reviewLanguageCode: 'de',
  }),
  makeItem({
    id: 'fb-1',
    sourceType: 'feedback',
    status: 'open',
    attention: 'urgent',
    rating: 2,
    reviewerName: 'Carol Guest',
    snippet: 'Slow response from support.',
  }),
]

const meta: Meta<typeof InboxList> = {
  title: 'Inbox/Item List',
  component: InboxList,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
}
export default meta
type Story = StoryObj<typeof InboxList>

const identityOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('[data-inbox-row-identity]')!
const dateOf = (row: HTMLElement) => row.querySelector<HTMLElement>('time')!
const middleOf = (box: DOMRect) => (box.top + box.bottom) / 2

const baseArgs = {
  items,
  selectedIds: [] as ReadonlyArray<string>,
  activeItemId: undefined,
  onToggleSelect: fn(),
  onRowClick: fn(),
}

// Compact review and feedback rows with property-first metadata.
export const Default: Story = {
  args: { ...baseArgs },
}

export const AwaitingApprovalReply: Story = {
  args: {
    ...baseArgs,
    items: [
      makeItem({
        id: 'rev-awaiting-approval',
        sourceType: 'review',
        reviewerName: 'Approval Reviewer',
        replyState: {
          status: 'pending_approval',
          publicationState: null,
          publicationLastErrorClass: null,
          updatedAt: new Date('2025-01-01T00:00:00Z'),
        },
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/Awaiting approval/)).toBeVisible()
    expect(
      canvas.getByRole('button', {
        name: /open review from approval reviewer, awaiting approval/i,
      }),
    ).toBeVisible()
  },
}

export const WaitingForGoogleReply: Story = {
  args: {
    ...baseArgs,
    items: [
      makeItem({
        id: 'rev-waiting-google',
        sourceType: 'review',
        reviewerName: 'Waiting Reviewer',
        replyState: {
          status: 'approved',
          publicationState: 'pending_observation',
          publicationLastErrorClass: null,
          updatedAt: new Date('2025-01-01T00:00:00Z'),
        },
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/Waiting for Google/)).toBeVisible()
    expect(
      canvas.getByRole('button', {
        name: /open review from waiting reviewer, waiting for google/i,
      }),
    ).toBeVisible()
  },
}

export const NeedsCheckReply: Story = {
  args: {
    ...baseArgs,
    items: [
      makeItem({
        id: 'rev-needs-check',
        sourceType: 'review',
        reviewerName: 'Ambiguous Reviewer',
        replyState: {
          status: 'publish_failed',
          publicationState: 'ambiguous',
          publicationLastErrorClass: 'ambiguous',
          updatedAt: new Date('2025-01-01T00:00:00Z'),
        },
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/Needs a check/)).toBeVisible()
    expect(
      canvas.getByRole('button', {
        name: /open review from ambiguous reviewer, needs a check/i,
      }),
    ).toBeVisible()
  },
}

export const NotPublishedReply: Story = {
  args: {
    ...baseArgs,
    items: [
      makeItem({
        id: 'rev-not-published',
        sourceType: 'review',
        reviewerName: 'Retryable Reviewer',
        replyState: {
          status: 'publish_failed',
          publicationState: 'terminal',
          publicationLastErrorClass: 'retryable',
          updatedAt: new Date('2025-01-01T00:00:00Z'),
        },
      }),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText(/Not published/)).toBeVisible()
    expect(
      canvas.getByRole('button', {
        name: /open review from retryable reviewer, not published/i,
      }),
    ).toBeVisible()
  },
}

// No items — the panel-level empty state handles this in composition.
export const Empty: Story = {
  args: { ...baseArgs, items: [] },
}

// One row checked for a bulk action.
export const WithSelection: Story = {
  args: { ...baseArgs, selectedIds: ['rev-1'] },
}

export const AssignedOwnerIsDescribed: Story = {
  args: {
    ...baseArgs,
    items: [
      makeItem({
        id: 'rev-assigned',
        sourceType: 'review',
        reviewerName: 'Assigned Reviewer',
        assignedTo: 'owner-1',
      }),
    ],
    assignmentOptions: [{ userId: 'owner-1', name: 'Ada Owner' }],
  },
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole('button', {
      name: 'Open review from Assigned Reviewer',
    })
    expect(row).toHaveAccessibleDescription('Assigned to Ada Owner')
    // The owner stands left of the date, and both on the guest's line.
    const owner = within(row).getByTitle('Ada Owner').getBoundingClientRect()
    const date = dateOf(row).getBoundingClientRect()
    expect(owner.width).toBe(18)
    expect(owner.right).toBeLessThan(date.left)
    expect(middleOf(owner)).toBe(middleOf(identityOf(row).getBoundingClientRect()))
    expect(middleOf(date)).toBe(middleOf(owner))
  },
}

// Opening a row is independent of selecting it for a bulk action.
export const ActiveReview: Story = {
  args: {
    ...baseArgs,
    activeItemId: 'rev-2',
    selectedIds: ['rev-1'],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('button', { name: /open review from bob critic/i }),
    ).toHaveAttribute('aria-current', 'true')
    expect(
      canvas.getByRole('checkbox', { name: /select item from alice reviewer/i }),
    ).toBeChecked()
  },
}

export const SelectionLimit: Story = {
  args: {
    ...baseArgs,
    selectedIds: ['rev-1', ...Array.from({ length: 99 }, (_, index) => `other-${index}`)],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('checkbox', {
        name: 'Select item from Bob Critic (100 item limit reached)',
      }),
    ).toBeDisabled()
    expect(
      canvas.getByRole('checkbox', { name: 'Select item from Alice Reviewer' }),
    ).toBeEnabled()
  },
}

// Toggling a row checkbox fires onToggleSelect with that item's id.
// Module-level spies + mockClear keep the assertion stable across re-runs.
const toggleSpy = fn()
export const SelectRow: Story = {
  args: { ...baseArgs, onToggleSelect: toggleSpy },
  play: async ({ canvasElement }) => {
    toggleSpy.mockClear()
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('checkbox', { name: 'Select item from Alice Reviewer' }),
    )
    expect(toggleSpy).toHaveBeenCalledWith('rev-1')
  },
}

// Clicking a row body fires onRowClick with the full item.
const rowClickSpy = fn()
export const OpenRow: Story = {
  args: { ...baseArgs, onRowClick: rowClickSpy },
  play: async ({ canvasElement }) => {
    rowClickSpy.mockClear()
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: /open review from alice reviewer/i }),
    )
    expect(rowClickSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'rev-1' }))
  },
}

// ─── 390 px ──────────────────────────────────────────────────────────────────
// Fullscreen, so the list spans the window as it does on the page: a centered
// story shrink-wraps the rows, and their edges could not be read.
const onAPhone = (defaultViewport: 'mobileStaff' | 'mobileNarrow') => ({
  layout: 'fullscreen',
  viewport: { defaultViewport },
})
const PHONE = onAPhone('mobileStaff')

/** The height of a roomy row by its lines of text, the line under the row included. */
const ROW_HEIGHT = { one: 65, two: 83 } as const

/** A roomy row on a phone: the text runs from gutter to gutter, the date on one line. */
function expectPhoneRow(
  canvasElement: HTMLElement,
  guest: string,
  words: string,
  lines: keyof typeof ROW_HEIGHT,
) {
  const open = within(canvasElement).getByRole('button', {
    name: `Open review from ${guest}`,
  })
  const row = open.closest('[data-inbox-list-row]')!
  expect(row.getBoundingClientRect().height).toBe(ROW_HEIGHT[lines])
  const text = within(open).getByText(words).getBoundingClientRect()
  expect(text.left).toBe(16)
  expect(text.width).toBe(window.innerWidth - 32)
  const date = dateOf(open).getBoundingClientRect()
  expect(date.right).toBe(window.innerWidth - 16)
  expect(date.height).toBe(16)
  const name = identityOf(open).getBoundingClientRect()
  expect(name.left).toBe(16)
  expect(middleOf(date)).toBe(middleOf(name))
}

const REVIEWER_AT_SPA = 'Bartholomew Featherstone'
const ONE_LINE = 'Great service, highly recommend!'
const TWO_LINES =
  'The room was quiet and the bed was good, but breakfast had ended before we came down and nobody at the desk could tell us where else to go that early.'

const longNameItem = makeItem({
  id: 'rev-long',
  sourceType: 'review',
  reviewerName: 'Bartholomew Featherstonehaugh-Smythe',
  propertyName: 'The Grand Riverside Hotel and Spa',
  snippet: TWO_LINES,
})

// A short property name must remain distinguishable from the longer one ending in “Spa”.
const shortPropertyItem = makeItem({
  id: 'rev-short-property',
  sourceType: 'review',
  reviewerName: REVIEWER_AT_SPA,
  propertyName: 'Spa',
  snippet: ONE_LINE,
})

// The fullest line: a badge, a rating, an owner, a date with its year and a long property.
const fullLineItem = makeItem({
  id: 'fb-full-line',
  sourceType: 'feedback',
  reviewerName: 'Guest feedback',
  rating: 2,
  assignedTo: 'owner-1',
  propertyName: 'Acme Hotel and Conference Center at the Old Harbor Waterfront',
  snippet: ONE_LINE,
})

/** The property stands between the guest's part, its rating whole, and the date. */
function expectPropertiesApart(canvasElement: HTMLElement) {
  for (const row of within(canvasElement).getAllByRole('listitem')) {
    const identity = identityOf(row)
    const property = row.querySelector('[id^="inbox-property-"]')!.getBoundingClientRect()
    const rating = within(identity).getByText(/^\d$/).getBoundingClientRect()
    expect(middleOf(property)).toBe(middleOf(identity.getBoundingClientRect()))
    expect(property.left).toBeGreaterThanOrEqual(rating.right + 8)
    expect(property.left).toBeGreaterThanOrEqual(
      identity.getBoundingClientRect().right + 8,
    )
    expect(property.right).toBeLessThanOrEqual(
      dateOf(row).getBoundingClientRect().left - 8,
    )
  }
}

// The guest names the row. Its property follows on the same line and describes the row.
export const AllPropertiesPhone: Story = {
  args: {
    ...baseArgs,
    items: [longNameItem, shortPropertyItem, fullLineItem, ...items],
    assignmentOptions: [{ userId: 'owner-1', name: 'Ada Owner' }],
    allProperties: true,
  },
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Bartholomew Featherstonehaugh-Smythe')).toBeVisible()
    expect(canvas.getByText(/The Grand Riverside Hotel and Spa/)).toBeVisible()
    const spaRow = canvas.getByRole('button', {
      name: `Open review from ${REVIEWER_AT_SPA}`,
    })
    expect(within(spaRow).getByText(REVIEWER_AT_SPA)).toBeVisible()
    expect(within(spaRow).getByText('Spa')).toBeVisible()
    expect(spaRow).toHaveAccessibleDescription('Spa')
    expect(canvas.getByText(/Beachside Resort/)).toBeVisible()
    expectPhoneRow(canvasElement, longNameItem.reviewerName!, TWO_LINES, 'two')
    expectPhoneRow(canvasElement, REVIEWER_AT_SPA, ONE_LINE, 'one')
    expectPropertiesApart(canvasElement)
  },
}

export const AllPropertiesNarrowPhone: Story = {
  ...AllPropertiesPhone,
  parameters: onAPhone('mobileNarrow'),
}

// The checkbox column takes its width from the same line.
export const AllPropertiesSelectingNarrowPhone: Story = {
  ...AllPropertiesNarrowPhone,
  args: { ...AllPropertiesPhone.args, selectionMode: true },
  play: async ({ canvasElement }) => expectPropertiesApart(canvasElement),
}

// A property name only shows when the list spans properties.
export const SingleProperty: Story = {
  args: {
    ...baseArgs,
    items: [longNameItem, shortPropertyItem],
    allProperties: false,
  },
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Bartholomew Featherstonehaugh-Smythe')).toBeVisible()
    expect(canvas.queryByText(/The Grand Riverside/)).toBeNull()
    expectPhoneRow(canvasElement, longNameItem.reviewerName!, TWO_LINES, 'two')
    expectPhoneRow(canvasElement, REVIEWER_AT_SPA, ONE_LINE, 'one')
  },
}

// A row on its way is as high as one with a single line of text, so a list of
// those does not move when it arrives.
export const LoadingRowsPhone: Story = {
  args: baseArgs,
  parameters: PHONE,
  render: () => <InboxListSkeleton />,
  play: async ({ canvasElement }) => {
    const rows = [...canvasElement.firstElementChild!.children]
    expect(rows).toHaveLength(8)
    for (const row of rows) {
      expect(row.getBoundingClientRect().height).toBe(ROW_HEIGHT.one)
    }
  },
}

// Unread rows carry a dot in the left gutter, announced to screen readers.
export const NewSinceLastVisitPhone: Story = {
  args: { ...baseArgs, viewedUpTo: new Date('2024-12-31') },
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    expect(within(canvasElement).getAllByText('New since your last visit')).toHaveLength(
      items.length,
    )
  },
}

// Selecting on a phone: every row shows its checkbox, on the same gutter as the
// bulk bar's select-all.
export const SelectingPhone: Story = {
  args: { ...baseArgs, selectionMode: true, selectedIds: ['rev-1'] },
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getAllByRole('checkbox')).toHaveLength(items.length)
    expect(
      canvas.getByRole('checkbox', { name: 'Select item from Alice Reviewer' }),
    ).toBeChecked()
    expect(canvas.queryByText('New since your last visit')).toBeNull()
  },
}

// ─── Urgent ──────────────────────────────────────────────────────────────────
// An urgent review's row wears a light red tint, and its "Urgent" label the red
// with the alert icon; Escalated keeps its red Flag, so the two stay apart. The
// open row wears the accent fill every open row does, its red label still
// saying urgent. The new dot, the hover wash and the focus ring sit on the tint
// as on any row, and a rating-only review's fallback copy prints in the
// summary's ink there as everywhere. The list is the desktop pane's default
// width (400 px), and the full window below `md`, where the row takes its phone
// layout.
const URGENT_PANE = {
  layout: 'fullscreen',
} as const

const UrgentPane: Decorator = (Story) => (
  <div style={{ width: '100%', maxWidth: 400 }}>
    <Story />
  </div>
)

/**
 * On a computer a row's own checkbox lies over its star until it is used. Neither it,
 * nor opening a row, nor its new mark moves the text, and the checkbox opens nothing.
 */
const selectsOverTheStar: NonNullable<Story['play']> = async ({
  args,
  canvasElement,
}) => {
  const canvas = within(canvasElement)
  const rows = canvas.getAllByRole('listitem')
  for (const row of rows) {
    const edge = row.getBoundingClientRect().left + 16
    const star = row.querySelector('.lucide-star')!.getBoundingClientRect()
    expect(identityOf(row).getBoundingClientRect().left).toBe(edge)
    const checkbox = within(row).getByRole('checkbox')
    const box = checkbox.getBoundingClientRect()
    expect(box.left).toBe(edge)
    expect(box.right).toBeGreaterThanOrEqual(star.right)
    expect(Math.abs(middleOf(box) - middleOf(star))).toBeLessThanOrEqual(1)
  }

  const [first] = rows
  const checkbox = within(first!).getByRole('checkbox')
  within(first!).getByRole('button').focus()
  await waitFor(() => expect(getComputedStyle(checkbox).opacity).toBe('1'))
  await userEvent.click(checkbox)
  expect(args.onToggleSelect).toHaveBeenCalledWith('rev-1')
  expect(args.onRowClick).not.toHaveBeenCalled()
}

const reviewItems = items.filter((item) => item.sourceType === 'review')

export const SelectOverTheStar: Story = {
  args: {
    ...baseArgs,
    items: reviewItems,
    activeItemId: 'rev-2',
    viewedUpTo: new Date('2024-12-31'),
  },
  decorators: [UrgentPane],
  parameters: URGENT_PANE,
  play: selectsOverTheStar,
}

export const SelectOverTheStarCompact: Story = {
  ...SelectOverTheStar,
  args: { ...SelectOverTheStar.args, compactRows: true },
}

export const SelectOverTheStarCompactAllProperties: Story = {
  ...SelectOverTheStar,
  args: { ...SelectOverTheStar.args, compactRows: true, allProperties: true },
}

const urgentItems: ReadonlyArray<InboxItem> = [
  makeItem({
    id: 'rev-calm',
    sourceType: 'review',
    rating: 5,
    reviewerName: 'Calm Reviewer',
    snippet: 'Lovely stay, the staff were kind.',
  }),
  makeItem({
    id: 'rev-urgent',
    sourceType: 'review',
    rating: 1,
    reviewerName: 'Urgent Reviewer',
    snippet: 'The fire exit on our floor was locked all night.',
    attention: 'urgent',
    createdAt: new Date('2025-01-02'),
  }),
  makeItem({
    id: 'rev-urgent-escalated',
    sourceType: 'review',
    rating: 1,
    reviewerName: 'Escalated Reviewer',
    snippet: 'I was charged twice and nobody answers the phone.',
    attention: 'urgent',
    isEscalated: true,
  }),
  makeItem({
    id: 'rev-urgent-open',
    sourceType: 'review',
    rating: 2,
    reviewerName: 'Open Reviewer',
    snippet: 'Found broken glass by the pool.',
    attention: 'urgent',
    replyState: {
      status: 'pending_approval',
      publicationState: null,
      publicationLastErrorClass: null,
      updatedAt: new Date('2025-01-01T00:00:00Z'),
    },
  }),
  makeItem({
    id: 'rev-urgent-rating-only',
    sourceType: 'review',
    rating: 1,
    reviewerName: 'Silent Reviewer',
    snippet: null,
    contentAvailability: 'rating_only',
    attention: 'urgent',
  }),
  makeItem({
    id: 'rev-escalated',
    sourceType: 'review',
    rating: 3,
    reviewerName: 'Flagged Reviewer',
    snippet: 'Our room was not ready until the evening.',
    isEscalated: true,
  }),
]

const urgentArgs = {
  ...baseArgs,
  items: urgentItems,
  activeItemId: 'rev-urgent-open',
  viewedUpTo: new Date('2025-01-01T12:00:00Z'),
}

async function expectUrgentRows(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  // The label's icon is decoration: the row's name already says "Urgent".
  const labels = canvas.getAllByText('Urgent ·')
  expect(labels).toHaveLength(4)
  for (const label of labels) {
    expect(label.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  }
  expect(
    canvas.getByRole('button', { name: 'Open review from Urgent Reviewer, Urgent, new' }),
  ).toBeVisible()
  expect(
    canvas.getByRole('button', {
      name: 'Open review from Escalated Reviewer, Escalated, Urgent',
    }),
  ).toBeVisible()
  expect(
    canvas.getByRole('button', { name: /open review from open reviewer, .*urgent/i }),
  ).toHaveAttribute('aria-current', 'true')
  expect(
    canvas.getByRole('button', { name: 'Open review from Silent Reviewer, Urgent' }),
  ).toBeVisible()
  expect(canvas.getByText('Rating only')).toBeVisible()
  expect(
    canvas.getByRole('button', { name: 'Open review from Flagged Reviewer, Escalated' }),
  ).toBeVisible()
}

export const UrgentRows: Story = {
  args: urgentArgs,
  decorators: [UrgentPane],
  parameters: URGENT_PANE,
  play: playInThemes(({ canvasElement }) => expectUrgentRows(canvasElement)),
}

// Selecting on a phone: a checked urgent row wears the checked fill, and the
// unchecked one keeps its tint beside its checkbox.
export const UrgentRowsSelectingPhone: Story = {
  args: {
    ...urgentArgs,
    activeItemId: undefined,
    selectionMode: true,
    selectedIds: ['rev-urgent-escalated'],
  },
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('checkbox', { name: 'Select item from Escalated Reviewer' }),
    ).toBeChecked()
    expect(
      canvas.getByRole('checkbox', { name: 'Select item from Urgent Reviewer' }),
    ).not.toBeChecked()
    expect(canvas.getAllByText('Urgent ·')).toHaveLength(4)
  },
}

// ─── Priority (ADR 0071) ─────────────────────────────────────────────────────
// The row prints the EFFECTIVE level: a person's, else the review signals'
// suggestion. High priority is in the page ink with the three-bar glyph and no
// tint; Medium and Low are silent; a manager's Low takes the red off a review
// the signals call Urgent, and a manager's Urgent tints private feedback, which
// is never analysed. The list does not tell set from suggested; the toolbar does.
const priorityItems: ReadonlyArray<InboxItem> = [
  makeItem({
    id: 'rev-suggested-high',
    sourceType: 'review',
    rating: 2,
    reviewerName: 'Suggested Reviewer',
    snippet: 'Breakfast was cold two mornings in a row.',
    attention: 'high',
  }),
  makeItem({
    id: 'rev-downgraded',
    sourceType: 'review',
    rating: 1,
    reviewerName: 'Downgraded Reviewer',
    snippet: 'The lift was out of order for an hour.',
    attention: 'urgent',
    managerPriority: 'low',
  }),
  makeItem({
    id: 'fb-set-urgent',
    sourceType: 'feedback',
    rating: 1,
    reviewerName: 'Feedback Guest',
    snippet: 'Someone walked into our room by mistake.',
    managerPriority: 'urgent',
  }),
  makeItem({
    id: 'rev-set-medium',
    sourceType: 'review',
    rating: 3,
    reviewerName: 'Medium Reviewer',
    snippet: 'Parking was hard to find.',
    managerPriority: 'medium',
  }),
]

/** The room on each side of a signal's dot: to its own word, and to what follows it. */
function roomAroundTheDot(signal: HTMLElement) {
  const box = (node: Node, start: number) => {
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + 1)
    return range.getBoundingClientRect()
  }
  const dot = [...signal.childNodes].find((node) => node.textContent?.includes('·'))!
  const at = dot.textContent!.indexOf('·')
  return {
    before: box(dot, at - 1).width,
    after: box(signal.nextSibling!, 0).left - box(dot, at).right,
  }
}

export const PriorityRows: Story = {
  args: { ...baseArgs, items: priorityItems },
  decorators: [UrgentPane],
  parameters: URGENT_PANE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const high = canvas.getByText('High priority ·')
    expect(high.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    const room = roomAroundTheDot(high)
    expect(room.before).toBeGreaterThan(0)
    expect(Math.abs(room.after - room.before)).toBeLessThanOrEqual(0.5)
    expect(
      canvas.getByRole('button', {
        name: 'Open review from Suggested Reviewer, High priority',
      }),
    ).toBeVisible()
    expect(
      canvas.getByRole('button', { name: 'Open review from Downgraded Reviewer' }),
    ).toBeVisible()
    expect(
      canvas.getByRole('button', { name: 'Open feedback from Feedback Guest, Urgent' }),
    ).toBeVisible()
    expect(
      canvas.getByRole('button', { name: 'Open review from Medium Reviewer' }),
    ).toBeVisible()
    expect(canvas.getAllByText('Urgent ·')).toHaveLength(1)
  },
}

export const PriorityRowsPhone: Story = {
  ...PriorityRows,
  parameters: PHONE,
}
