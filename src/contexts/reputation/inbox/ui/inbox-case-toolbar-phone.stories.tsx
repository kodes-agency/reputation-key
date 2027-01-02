// The case toolbar on a phone: every control says its word, and the row wraps
// instead of running past the edge. The states themselves (what each control is
// named, opens and sends) are in `inbox-case-toolbar.stories.tsx`.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, within } from 'storybook/test'
import { makeInboxItem } from '../../../../../.storybook/in-memory/inbox-container'
import type { InboxItem, ResponseTargetView } from '#/contexts/reputation/public-api'
import { InboxCaseToolbar } from './inbox-case-toolbar'
import { InboxDetailPending } from './inbox-detail-pending'

const NOW = new Date('2026-02-01T12:00:00Z')
const AN_HOUR_AGO = new Date('2026-02-01T11:00:00Z')
const GRACE_ID = 'user-grace'

const review: InboxItem = makeInboxItem({ id: 'rev-phone-toolbar', sourceType: 'review' })

const repliedOnTime: ResponseTargetView = {
  inboxItemId: review.id,
  cycleNumber: 1,
  organizationId: review.organizationId,
  propertyId: review.propertyId,
  targetKind: 'google_review_response',
  eligibility: 'measured',
  durationMinutes: 2_880,
  policySource: 'organization_policy',
  policyVersion: 1,
  startAt: new Date('2026-01-31T12:00:00Z'),
  dueAt: new Date('2026-02-02T12:00:00Z'),
  completionAt: AN_HOUR_AGO,
  result: 'on_time',
  stopReason: 'confirmed_on_google',
  propertyTimezone: 'America/New_York',
  excludedFromReporting: false,
  evaluation: { state: 'completed', overdue: false, elapsedMinutes: 1_380 },
}

const replyDue: ResponseTargetView = {
  ...repliedOnTime,
  completionAt: null,
  result: null,
  stopReason: null,
  evaluation: { state: 'active', overdue: false, elapsedMinutes: 1_440 },
}

const withPriority = (
  item: InboxItem,
  level: NonNullable<InboxItem['managerPriority']>,
): InboxItem => ({
  ...item,
  managerPriority: level,
  managerPrioritySetBy: GRACE_ID as InboxItem['managerPrioritySetBy'],
  managerPrioritySetAt: AN_HOUR_AGO,
})

const heldByGrace: InboxItem = {
  ...review,
  assignedTo: GRACE_ID as InboxItem['assignedTo'],
}

const AT_320 = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const AT_390 = { viewport: { defaultViewport: 'mobileStaff' } } as const

const meta: Meta<typeof InboxCaseToolbar> = {
  title: 'Inbox/Case Toolbar on a phone',
  component: InboxCaseToolbar,
  parameters: { layout: 'fullscreen', ...AT_390 },
  args: {
    item: review,
    target: null,
    feedbackHandling: null,
    prioritySuggestion: null,
    assignmentOptions: [{ userId: GRACE_ID, name: 'Grace Hopper' }],
    currentUser: { id: 'user-viewer', name: 'Maria Petrova', image: null },
    now: NOW,
    isEscalationActive: false,
    isPending: false,
    onAssign: fn(),
    onSetPriority: fn(),
    onEscalate: fn(),
    onResolveEscalation: fn(),
    onReopen: fn(),
  },
}
export default meta
type Story = StoryObj<typeof InboxCaseToolbar>

const toolbarIn = (canvasElement: HTMLElement): HTMLElement =>
  within(canvasElement).getByRole('region', { name: 'Case status' })

/**
 * Wider than this, a word is on screen. One hidden with `sr-only` is a 1 px box
 * that `toBeVisible` accepts, so the box is what has to be measured.
 */
const SHOWN_WORD_PX = 20

function expectWords(toolbar: HTMLElement, words: ReadonlyArray<string>): void {
  for (const word of words) {
    const { width } = within(toolbar).getByText(word).getBoundingClientRect()
    expect(width, `${word} is on screen`).toBeGreaterThan(SHOWN_WORD_PX)
  }
}

/** Everything in the toolbar ends inside it, so nothing is cut or scrolled to. */
function expectNothingRunsPast(toolbar: HTMLElement): void {
  expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth)
  const { right } = toolbar.getBoundingClientRect()
  for (const control of within(toolbar).getAllByRole('button')) {
    expect(
      control.getBoundingClientRect().right,
      `${control.getAttribute('aria-label') ?? control.textContent} ends inside`,
    ).toBeLessThanOrEqual(right)
  }
}

const shownBox = (element: HTMLElement): DOMRect => element.getBoundingClientRect()

const priorityIn = (toolbar: HTMLElement): HTMLElement =>
  within(toolbar).getByRole('button', { name: /^Priority: / })

/** Lines of controls, counted by the height of one control: the gaps are far less. */
const linesOf = (toolbar: HTMLElement): number =>
  Math.floor(toolbar.clientHeight / shownBox(priorityIn(toolbar)).height)

/**
 * The reply date reads between the two groups, as it is drawn: on the trailing
 * edge, and never below the priority.
 */
function expectDateBetweenTheGroups(toolbar: HTMLElement, label: string): void {
  const date = within(toolbar).getByRole('button', {
    name: `${label}. Show timing details`,
  })
  const priority = priorityIn(toolbar)
  const controls = within(toolbar).getAllByRole('button')
  expect(controls.indexOf(date)).toBe(controls.indexOf(priority) - 1)
  expect(shownBox(date).bottom).toBeLessThanOrEqual(shownBox(priority).top)
  expect(date.scrollWidth).toBeLessThanOrEqual(date.clientWidth)
  const { paddingRight } = getComputedStyle(toolbar)
  expect(shownBox(date).right).toBeCloseTo(
    shownBox(toolbar).right - Number.parseFloat(paddingRight),
    0,
  )
}

/**
 * The widest review row: closed (a menu), held by a named colleague, Urgent and
 * escalated. Priority and the escalation go to the next line together, so the
 * status and the owner keep the first one.
 */
export const ClosedEscalatedUrgent320: Story = {
  parameters: AT_320,
  args: {
    item: withPriority({ ...heldByGrace, status: 'closed', isEscalated: true }, 'urgent'),
    target: repliedOnTime,
    isEscalationActive: true,
  },
  play: async ({ canvasElement }) => {
    const toolbar = toolbarIn(canvasElement)
    expectNothingRunsPast(toolbar)
    expectWords(toolbar, ['Closed', 'Grace', 'Urgent', 'Resolve', 'Escalated'])

    const [work, signals, ...more] = within(toolbar).getAllByRole('group')
    expect(more).toEqual([])
    expect(work).toContainElement(
      within(toolbar).getByRole('button', { name: 'Assignment: Grace Hopper' }),
    )
    expect(signals).toContainElement(
      within(toolbar).getByRole('button', { name: 'Priority: Urgent' }),
    )
    expect(signals?.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      work?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY,
    )
    expectDateBetweenTheGroups(toolbar, 'Replied on time')
  },
}
/** At 390 px the date stands on the first line, so the busiest review is two lines. */
export const ClosedEscalatedUrgent390: Story = {
  ...ClosedEscalatedUrgent320,
  parameters: AT_390,
  play: async (context) => {
    expect(linesOf(toolbarIn(context.canvasElement))).toBe(2)
    await ClosedEscalatedUrgent320.play?.(context)
  },
}

/** A long first name is cut inside its button; the status and the date are whole. */
export const LongNameWithADate320: Story = {
  parameters: AT_320,
  args: {
    item: { ...heldByGrace, status: 'closed' },
    target: repliedOnTime,
    assignmentOptions: [{ userId: GRACE_ID, name: 'Grace-Ada-Maria-Grace Hopper' }],
  },
  play: async ({ canvasElement }) => {
    const toolbar = toolbarIn(canvasElement)
    expectNothingRunsPast(toolbar)
    const status = within(toolbar).getByText('Closed')
    expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth)
    expectDateBetweenTheGroups(toolbar, 'Replied on time')
  },
}

/**
 * What stands here while the review loads is as high as the toolbar that takes
 * its place, so the guest's words below do not move.
 */
export const LoadsAtTheSameHeight390: Story = {
  args: { target: replyDue },
  render: (args) => (
    <>
      <InboxDetailPending />
      <InboxCaseToolbar {...args} />
    </>
  ),
  play: async ({ canvasElement }) => {
    const toolbar = toolbarIn(canvasElement)
    expect(linesOf(toolbar)).toBe(2)
    const pending = canvasElement.querySelector<HTMLElement>(
      '[data-case-toolbar-placeholder]',
    )
    expect(pending?.offsetHeight).toBe(toolbar.offsetHeight)
  },
}

/** Nobody has it and nobody set a level: the controls still say what they do. */
export const NothingSet320: Story = {
  parameters: AT_320,
  play: async ({ canvasElement }) => {
    const toolbar = toolbarIn(canvasElement)
    expectWords(toolbar, ['Assign', 'Priority', 'Escalate'])
    expectNothingRunsPast(toolbar)
  },
}
export const NothingSet390: Story = { ...NothingSet320, parameters: AT_390 }

/** A person is shown by the first name; the button is still named in full. */
export const HeldByAColleague390: Story = {
  args: { item: heldByGrace },
  play: async ({ canvasElement }) => {
    const toolbar = toolbarIn(canvasElement)
    expectWords(toolbar, ['Grace'])
    await expect(
      within(toolbar).getByRole('button', { name: 'Assignment: Grace Hopper' }),
    ).toBeEnabled()
  },
}

/** Medium is the longest level, so this is the widest second line there is. */
export const EscalatedMedium320: Story = {
  parameters: AT_320,
  args: {
    item: withPriority({ ...review, isEscalated: true }, 'medium'),
    isEscalationActive: true,
  },
  play: async ({ canvasElement }) => {
    const toolbar = toolbarIn(canvasElement)
    expectWords(toolbar, ['Medium', 'Resolve', 'Escalated'])
    expectNothingRunsPast(toolbar)
  },
}

/** A low level is a word on a phone too, not bars alone. */
export const EscalatedLow390: Story = {
  args: {
    item: withPriority({ ...review, isEscalated: true }, 'low'),
    isEscalationActive: true,
  },
  play: async ({ canvasElement }) => {
    const toolbar = toolbarIn(canvasElement)
    expectWords(toolbar, ['Low', 'Resolve', 'Escalated'])
    expectNothingRunsPast(toolbar)
  },
}
