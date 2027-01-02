// The case toolbar on a phone, under the real header: the facts in a line under the
// title, and one even row of buttons below them. The states themselves (what each control
// is named, opens and sends) are in `inbox-case-toolbar.stories.tsx`.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, waitFor, within } from 'storybook/test'
import { withPermissions } from '../../../../../.storybook/AuthedRouterDecorator'
import { makeInboxItem } from '../../../../../.storybook/in-memory/inbox-container'
import { reviewDetail } from '../../../../../.storybook/inbox-detail-sheet-fixtures'
import { playInThemes } from '../../../../../.storybook/play-in-themes'
import {
  actionsOf,
  caseToolbar,
  expectActions,
  expectChevronAtLastWord,
  expectFacts,
  expectHeader,
  expectHeaderButtonsFree,
  expectMenuOffTheEdges,
  expectNoActions,
  expectUnderTitle,
  expectWhole,
  expectWordsInTheirButtons,
  factsOf,
  finishTransitions,
  STACKED_ROW_AIR_PX,
} from '../../../../../.storybook/inbox-case-area'
import type {
  FeedbackHandlingState,
  InboxItem,
  ResponseTargetView,
} from '#/contexts/reputation/public-api'
import { feedbackId, userId } from '#/shared/domain/ids'
import { atWindowSize } from '#/shared/testing/phone-width'
import { InboxCaseToolbar } from './inbox-case-toolbar'
import { InboxDetailHeader } from './inbox-detail-header'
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

const overdueBy24h: ResponseTargetView = {
  ...repliedOnTime,
  dueAt: new Date('2026-01-31T12:00:00Z'),
  completionAt: null,
  result: null,
  stopReason: null,
  evaluation: { state: 'active', overdue: true, elapsedMinutes: 4_320 },
}

const feedback: InboxItem = makeInboxItem({
  id: 'fb-phone-toolbar',
  sourceType: 'feedback',
  rating: 2,
})

const handledOnTime: ResponseTargetView = {
  ...repliedOnTime,
  inboxItemId: feedback.id,
  targetKind: 'private_feedback_handling',
  stopReason: null,
}

const REVIEWED: NonNullable<FeedbackHandlingState['currentOutcome']> = {
  id: 'outcome-phone',
  inboxItemId: feedback.id,
  organizationId: feedback.organizationId,
  propertyId: feedback.propertyId,
  feedbackId: feedbackId('fb-phone-toolbar'),
  cycleNumber: 1,
  sourceRevision: 1,
  outcomeRevision: 1,
  outcome: 'reviewed_no_additional_step',
  internalNote: null,
  recordedBy: userId(GRACE_ID),
  recordedAt: AN_HOUR_AGO,
  completionAt: AN_HOUR_AGO,
  deadlineResult: 'on_time',
  supersedesOutcomeId: null,
}

const handledAs = (outcome: typeof REVIEWED.outcome): FeedbackHandlingState => ({
  cycleNumber: 1,
  sourceRevision: 1,
  stateRevision: 2,
  status: 'closed',
  closeReason: 'private_feedback_handled',
  currentOutcome: { ...REVIEWED, outcome },
  history: [{ ...REVIEWED, outcome }],
})

/** The longest status there is: an outcome in words. */
const HANDLED_CYCLE = handledAs('reviewed_no_additional_step')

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

/** Longer than a line of facts, and than a menu on the narrowest phone. */
const LONG_NAME = 'Grace-Ada-Maria-Grace Hopper-Lovelace-Petrova-Hopper'
const heldByALongName = {
  item: heldByGrace,
  assignmentOptions: [{ userId: GRACE_ID, name: LONG_NAME }],
}

const AT_320 = { viewport: { defaultViewport: 'mobileNarrow' } } as const
const AT_390 = { viewport: { defaultViewport: 'mobileStaff' } } as const

const meta: Meta<typeof InboxCaseToolbar> = {
  title: 'Inbox/Case Toolbar on a phone',
  component: InboxCaseToolbar,
  parameters: { layout: 'fullscreen', ...AT_390 },
  // What the sheet puts around it: the group the two halves find each other by.
  decorators: [
    (Story, { args }) => (
      <div className="group/case-sheet flex flex-col">
        <InboxDetailHeader
          item={{ ...args.item, propertyName: 'Cedar Bay Lodge' }}
          showPropertyName
          detail={reviewDetail}
          dismiss="back"
          onClose={fn()}
        />
        <Story />
      </div>
    ),
  ],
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

/** Everyone here may press all three. */
const ALL_FREE = ['Assignment: Unassigned', 'Priority: not set', 'Escalate'] as const

const buttonNamed = (name: string | RegExp) =>
  within(caseToolbar()).getByRole('button', { name })

const expectNothingSet = () => {
  expectHeader('above its facts')
  expectHeaderButtonsFree()
  expectFacts(['Open'])
  expectActions(ALL_FREE)
  expectWhole(['Assign', 'Priority', 'Escalate'])
  expect(caseToolbar().getBoundingClientRect().bottom).toBe(117)
}

/** An everyday review: one fact under the title, and three equal buttons. */
export const NothingSet390: Story = {
  play: playInThemes(async () => {
    expectNothingSet()
    // Only the bars are grey: a grey word would look switched off.
    const priority = buttonNamed('Priority: not set')
    expect(getComputedStyle(within(priority).getByText('Priority')).color).toBe(
      getComputedStyle(priority).color,
    )
  }),
}
/** Where there is no room for both, the word stays and the flag goes. */
export const NothingSet320: Story = {
  parameters: AT_320,
  play: async () => {
    expectNothingSet()
    expect(buttonNamed('Escalate').querySelector('svg')?.getClientRects()).toHaveLength(0)
  },
}

/** What makes the letters 3 % wider, as they are on some machines. */
const WIDER_LETTERS = '0.25px'

export const WiderLetters320: Story = {
  parameters: AT_320,
  args: { item: withPriority(review, 'medium') },
  play: async ({ canvasElement }) => {
    canvasElement.style.letterSpacing = WIDER_LETTERS
    expectActions(['Assignment: Unassigned', 'Priority: Medium', 'Escalate'])
    expectWhole(['Assign', 'Medium', 'Escalate'])
    // The glyph and the gap are a step smaller here, for the word's sake.
    const glyph = buttonNamed('Priority: Medium').querySelector('svg')!
    const { width, right } = glyph.getBoundingClientRect()
    expect(width).toBe(14)
    const word = within(caseToolbar()).getByText('Medium').getBoundingClientRect()
    expect(word.left - right).toBeCloseTo(4, 0)
  },
}

/** A page zoomed to 200 %, and text twice as large: the row wraps rather than spill. */
export const LargerWords390: Story = {
  play: async () => {
    const words = ['Assign', 'Priority', 'Escalate']
    await atWindowSize({ width: 195, height: 422 }, async () => {
      await waitFor(() => {
        expectWordsInTheirButtons()
        expectWhole(words)
      })
    })
    for (const name of ALL_FREE) buttonNamed(name).style.fontSize = '28px'
    expectWordsInTheirButtons()
    expectWhole(words)
  },
}
/** There a name is still cut, in a button that is no wider for it. */
export const LargerName390: Story = {
  args: heldByALongName,
  play: async () => {
    await atWindowSize({ width: 195, height: 422 }, async () => {
      await waitFor(expectWordsInTheirButtons)
      const name = within(caseToolbar()).getByText('Grace-Ada-Maria-Grace')
      expect(name.scrollWidth).toBeGreaterThan(name.clientWidth)
      // Room for its first letter and the ellipsis.
      expect(name.clientWidth).toBeGreaterThan(24)
      expect(buttonNamed(/^Assignment: /).getBoundingClientRect().width).toBeLessThan(
        buttonNamed('Priority: not set').getBoundingClientRect().width,
      )
    })
  },
}

/** A browser set to larger text: the header grows, and the facts stay under its title. */
export const LargerBrowserText390: Story = {
  args: {
    item: { ...review, isEscalated: true },
    target: overdueBy24h,
    isEscalationActive: true,
  },
  play: async () => {
    const root = document.documentElement
    try {
      for (const size of ['125%', '150%']) {
        root.style.fontSize = size
        finishTransitions()
        expectUnderTitle()
        const title = within(document.body).getByText('Google review')
        const scale = Number.parseFloat(size) / 100
        expect(Number.parseFloat(getComputedStyle(title).fontSize)).toBe(15 * scale)
      }
    } finally {
      root.style.fontSize = ''
    }
  },
}

/** Every menu of the toolbar keeps off the edges, also with a long name in it. */
export const Menus320: Story = {
  parameters: AT_320,
  args: {
    ...heldByALongName,
    item: withPriority({ ...heldByGrace, status: 'closed' }, 'high'),
    target: repliedOnTime,
  },
  play: async () => {
    for (const name of ['Work status: Closed', /^Assignment: /, 'Priority: High']) {
      await expectMenuOffTheEdges(buttonNamed(name))
    }
  },
}

/** The whole line there is for a manager: what it is, when it was due, who was asked. */
export const OverdueEscalated390: Story = {
  args: {
    item: { ...heldByGrace, isEscalated: true },
    target: overdueBy24h,
    isEscalationActive: true,
  },
  play: async () => {
    expectFacts(['Open', 'Overdue by 24 h', 'Escalated'])
    expectActions(['Assignment: Grace Hopper', 'Priority: not set', 'Resolve'])
    expectWhole(['Grace', 'Priority', 'Resolve'])
    const resolve = within(caseToolbar()).getByRole('button', { name: 'Resolve' })
    await expect(resolve).toHaveAccessibleDescription('Escalated')
  },
}
/** A line that has no room left ends before the dot; nothing in it is cut. */
export const OverdueEscalated320: Story = {
  ...OverdueEscalated390,
  parameters: AT_320,
  play: async () => {
    expectHeaderButtonsFree()
    expectFacts(['Open', 'Overdue by 24 h', 'Escalated'], 2)
    expectActions(['Assignment: Grace Hopper', 'Priority: not set', 'Resolve'])
  },
}

/** The widest review: closed (a menu), held by a colleague, Urgent and escalated. */
export const ClosedEscalatedUrgent320: Story = {
  parameters: AT_320,
  args: {
    item: withPriority({ ...heldByGrace, status: 'closed', isEscalated: true }, 'urgent'),
    target: repliedOnTime,
    isEscalationActive: true,
  },
  play: async () => {
    expectHeaderButtonsFree()
    expectFacts(['Closed', 'Replied on time', 'Escalated'], 2)
    expectActions(['Assignment: Grace Hopper', 'Priority: Urgent', 'Resolve'])
    expectWhole(['Grace', 'Urgent', 'Resolve'])
    await expect(
      within(factsOf(caseToolbar())).getByRole('button', { name: 'Work status: Closed' }),
    ).toBeEnabled()
  },
}
export const ClosedEscalatedUrgent390: Story = {
  ...ClosedEscalatedUrgent320,
  parameters: AT_390,
}

/**
 * The longest status there is. It wraps and is never cut, and the date below it stands a
 * finger away, since both can be pressed.
 */
export const LongOutcome390: Story = {
  args: {
    item: withPriority({ ...feedback, status: 'closed', isEscalated: true }, 'high'),
    target: handledOnTime,
    feedbackHandling: HANDLED_CYCLE,
    isEscalationActive: true,
  },
  play: async () => {
    const outcome = 'Handled · Reviewed — no additional step'
    expectHeader('above its facts')
    expectHeaderButtonsFree()
    expectFacts([outcome, 'Handled on time', 'Escalated'], null)
    expectWhole([outcome, 'High', 'Resolve'])
    expectActions(
      ['Assignment: Unassigned', 'Priority: High', 'Resolve'],
      STACKED_ROW_AIR_PX,
    )
  },
}
export const LongOutcome320: Story = {
  ...LongOutcome390,
  parameters: AT_320,
  play: async () => {
    // Here the outcome itself takes two lines.
    const outcome = 'Handled · Reviewed — no additional step'
    expectHeaderButtonsFree()
    expectFacts([outcome, 'Handled on time', 'Escalated'], null)
    const status = buttonNamed(`Work status: ${outcome}`)
    expect(status.getBoundingClientRect().height).toBeGreaterThan(30)
    expectActions(
      ['Assignment: Unassigned', 'Priority: High', 'Resolve'],
      STACKED_ROW_AIR_PX,
    )
  },
}
/** There `Escalated` goes below the date, and the date is a whole target all the same. */
export const LongOutcomeWiderLetters320: Story = {
  ...LongOutcome320,
  play: async (context) => {
    context.canvasElement.style.letterSpacing = WIDER_LETTERS
    await LongOutcome320.play!(context)
  },
}

const OUTCOMES = [
  'follow_up_completed',
  'follow_up_attempted',
  'handled_with_team',
  'reviewed_no_additional_step',
  'content_concern_reviewed',
] as const

/** On no phone does the chevron of a status drop below its words, whatever they are. */
export const EveryOutcome: Story = {
  args: { item: { ...feedback, status: 'closed' } },
  render: (args) => (
    <>
      <InboxCaseToolbar {...args} />
      {OUTCOMES.map((outcome) => (
        <div key={outcome} className="pt-8">
          <InboxCaseToolbar {...args} feedbackHandling={handledAs(outcome)} />
        </div>
      ))}
    </>
  ),
  play: async ({ canvasElement }) => {
    const facts = canvasElement.querySelectorAll<HTMLElement>('[data-case-facts]')
    expect(facts).toHaveLength(OUTCOMES.length + 1)
    for (let width = 320; width <= 440; width += 1) {
      canvasElement.style.width = `${width}px`
      facts.forEach(expectChevronAtLastWord)
    }
    canvasElement.style.width = ''
  },
}

/** Feedback that waits: the same line and the same row, with its own words. */
export const FeedbackToHandle390: Story = {
  args: { item: feedback, target: { ...overdueBy24h, inboxItemId: feedback.id } },
  play: async () => {
    expectHeader('above its facts')
    expectFacts(['To handle', 'Overdue by 24 h'])
    expectActions(ALL_FREE)
  },
}

/** Nothing to press: who has it and how urgent it is join the facts, and no row is left. */
export const ReadOnly390: Story = {
  decorators: [withPermissions(['inbox.read', 'review.read', 'feedback.read'])],
  args: {
    item: withPriority({ ...heldByGrace, isEscalated: true }, 'urgent'),
    target: overdueBy24h,
    isEscalationActive: true,
  },
  play: async () => {
    expectHeaderButtonsFree()
    expectFacts(['Open', 'Overdue by 24 h', 'Escalated', 'Grace Hopper', 'Urgent'], 2)
    expectNoActions()
  },
}
export const ReadOnly320: Story = {
  ...ReadOnly390,
  parameters: AT_320,
  play: async () => {
    expectHeaderButtonsFree()
    expectFacts(['Open', 'Overdue by 24 h', 'Escalated', 'Grace Hopper', 'Urgent'], null)
    expectNoActions()
  },
}
/** As a fact a name is never cut: one longer than the line goes on below. */
export const ReadOnlyLongName390: Story = {
  ...ReadOnly390,
  args: heldByALongName,
  play: async () => {
    expectFacts(['Open', LONG_NAME], null)
    expectWhole([LONG_NAME])
  },
}
export const ReadOnlyOneLine390: Story = {
  ...ReadOnly390,
  args: { item: review },
  play: async () => {
    expectHeader('above its facts')
    expectFacts(['Open', 'Unassigned'])
    expectNoActions()
  },
}

/** One move only: one button, as wide as it is beside the two others. */
export const ClaimOnly390: Story = {
  decorators: [
    withPermissions(['inbox.read', 'inbox.write', 'review.read', 'feedback.read']),
  ],
  args: { target: overdueBy24h },
  play: async () => {
    expectFacts(['Open', 'Overdue by 24 h'])
    expectActions(['Assignment: Unassigned'])
  },
}

/** A long first name is cut inside its button; the button is still named in full. */
export const LongFirstName320: Story = {
  parameters: AT_320,
  args: {
    item: heldByGrace,
    target: overdueBy24h,
    assignmentOptions: [{ userId: GRACE_ID, name: 'Grace-Ada-Maria-Grace Hopper' }],
  },
  play: async () => {
    expectActions([
      'Assignment: Grace-Ada-Maria-Grace Hopper',
      'Priority: not set',
      'Escalate',
    ])
    const name = within(caseToolbar()).getByText('Grace-Ada-Maria-Grace')
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth)
    expect(name.clientWidth).toBeGreaterThan(40)
  },
}

/** Held by somebody who has left: the widest word of the first button. */
export const HeldByAFormerMember320: Story = {
  parameters: AT_320,
  args: {
    item: withPriority({ ...heldByGrace, isEscalated: true }, 'medium'),
    isEscalationActive: true,
    assignmentOptions: [],
  },
  play: async () => {
    expectWhole(['Assigned', 'Medium', 'Resolve'])
    expectActions(['Assignment: Assigned', 'Priority: Medium', 'Resolve'])
  },
}

/**
 * What stands here while the review loads has the places of the facts and the buttons,
 * so the guest's words below do not move.
 */
export const LoadsAtTheSameHeight390: Story = {
  args: { target: overdueBy24h },
  render: (args) => (
    <>
      <InboxDetailPending />
      <InboxCaseToolbar {...args} />
    </>
  ),
  play: async ({ canvasElement }) => {
    const pending = canvasElement.querySelector<HTMLElement>(
      '[data-case-toolbar-placeholder]',
    )!
    const places = (area: HTMLElement) =>
      [area, factsOf(area), actionsOf(area)!].map((part) => {
        const { left, right, top, bottom } = part.getBoundingClientRect()
        const from = area.getBoundingClientRect().top
        return { left, right, top: top - from, bottom: bottom - from }
      })
    expect(places(pending)).toEqual(places(caseToolbar()))
  },
}
