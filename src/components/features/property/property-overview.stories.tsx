// Dashboard → Overview. Daily brief, current priorities and review totals.
//
// The four states the redesign requires of every dashboard page (ready, week
// one, filling in, unavailable) are stories here, at 1440 and 390 px. Week one
// is the state every property passes through and the one the old page failed
// hardest: four of its first six numbers were dashes with audit lines under
// them. The rule these stories enforce is row 12 — a number where there is one,
// otherwise one sentence and one action, never a dash.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { useRef } from 'react'
import { useSuspenseQuery } from '@tanstack/react-query'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { briefRefreshFailed } from '#/contexts/reporting/property-overview/ui/brief-dashboard'
import {
  AuthedRouterDecorator,
  withRole,
} from '../../../../.storybook/AuthedRouterDecorator'
import {
  answering,
  GOOGLE,
  googleUnavailable,
  googleViews,
  overviewArgs,
  property,
} from '../../../../.storybook/property-overview-fixtures'
import { expectNoLineStartsWithADot } from '../../../../.storybook/expect-dot-lanes'
import type { AwaitingReply, DashboardData } from '#/contexts/reporting/public-api'
import { formatNumber } from '#/shared/format/format'
import { inboxItemId } from '#/shared/domain/ids'
import {
  countsAnswer,
  periodCoverageText,
} from '../../../contexts/ai/guest-voice/ui/guest-voice-coverage'
import {
  CHECK_IN_NO_SEARCH,
  CHECK_IN_PREPARING,
  HAMPTON_READ,
} from '../../../contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'
import { PropertyOverview, type OverviewGuestVoiceServerFns } from './property-overview'
import type { PortalGoalCardView } from '#/contexts/reporting/monthly-goals/contracts'
import type { RatingGoalCardView } from '#/contexts/reporting/rating-goals/contracts'
import { RatingGoalOverview } from '#/contexts/reporting/rating-goals/ui/rating-goal-overview'
import { PortalGoalOverview } from '#/contexts/reporting/monthly-goals/ui/portal-goal-overview'
import { overviewPortalGoalView } from '#/contexts/reporting/monthly-goals/ui/portal-goal-overview-view'
import { CARD_RUNNING } from '#/contexts/reporting/monthly-goals/ui/portal-goal-running.stories.fixtures'
import {
  CARD,
  FIXTURE_NOW,
  FIXTURE_TIMEZONE,
} from '#/contexts/reporting/rating-goals/ui/rating-goal.stories.fixtures'
import {
  activeSignals,
  calmSignals,
  noDataDashboard,
  populatedDashboard,
  waitingReviews,
} from '../../../contexts/reporting/property-overview/ui/property-dashboard-stories-data'

/** The page's first "In short" line, which the row shows once its answer has settled. */
function firstLineOf(page: typeof HAMPTON_READ): string {
  const line = page.inShort[0]
  if (line === undefined) throw new Error('The fixture has a first line')
  return line.text
}

// Strict coverage-v1 answers for this property, exactly as the server sends them.
const READY = HAMPTON_READ
// The same figures for a reader whose Inbox search was refused.
const SEARCH_DENIED = CHECK_IN_NO_SEARCH

const aiOff = answering({ contract: READY.contract, status: 'disabled' })
const aiPreparing = answering(CHECK_IN_PREPARING)
const aiSearchDenied = answering(SEARCH_DENIED)
const aiFailing: OverviewGuestVoiceServerFns = {
  // Thrown when called: a rejection built at module scope would be unhandled before any
  // story mounts, failing whichever story ran first.
  getGuestVoice: async () => {
    throw new Error('Customer voice unavailable')
  },
}

/**
 * The Customer voice row, named by its heading. Taken once the row has settled: the loading
 * row is another element, so a row taken before the answer goes stale.
 */
const guestVoiceRow = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole('region', { name: 'Customer voice' }))

/** The row's coverage line: dates, comments assessed, pending and unavailable. */
const coverageLine = (canvasElement: HTMLElement) =>
  canvasElement.querySelector('[data-slot="guest-voice-coverage"]')

const hrefOf = (link: HTMLElement) =>
  new URL(link.getAttribute('href') ?? '', 'https://example.test')

/** The Daily brief: the first action in its box, the next ones in rows under it. */
const briefOf = (canvasElement: HTMLElement) =>
  within(within(canvasElement).getByRole('region', { name: 'Today’s priority' }))

/** The goals as the route hands them over: each draws nothing until its card is read. */
const ratingGoal = (card?: RatingGoalCardView) => (
  <RatingGoalOverview
    propertyId={property.id}
    timezone={FIXTURE_TIMEZONE}
    now={new Date(FIXTURE_NOW)}
    card={card}
    cardReadAt={new Date(FIXTURE_NOW)}
    setup={undefined}
    history={undefined}
    notNowChosen={undefined}
    onStart={() => undefined}
  />
)
const portalGoal = (card?: PortalGoalCardView) => (
  <PortalGoalOverview
    view={overviewPortalGoalView({ card, canSet: true, canChange: true })}
    propertyId={property.id}
    onNotNow={() => undefined}
    notNowPending={false}
    checkIn={{
      commands: {
        changeMonthlyPortalGoalNowFn: async () => undefined,
        keepMonthlyPortalGoalFn: async () => undefined,
      },
      onAnswered: async () => undefined,
    }}
  />
)

/** The four tiles and the chart under them. */
const scorecardOf = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('region', { name: 'Performance' })

/** The reviews waiting for a reply, the last section of the page. */
const waitingSection = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('region', { name: 'Waiting for a reply' })

/** The row of goals, above the waiting reviews: in the page also while it is hidden. */
function goalsRow(canvasElement: HTMLElement) {
  const row = waitingSection(canvasElement).previousElementSibling
  if (row === null) throw new Error('The goals stand above the waiting reviews')
  return row
}

/** Week one: two reviews, both this month, no Google, no AI. */
const weekOne: DashboardData = {
  ...noDataDashboard,
  kpis: {
    ...noDataDashboard.kpis,
    reviews: { value: 2, priorValue: 0, trend: null },
    avgRating: {
      value: 5,
      priorValue: null,
      comparison: null,
      sampleCount: 2,
      priorSampleCount: 0,
      evidence: populatedDashboard.kpis.avgRating.evidence,
    },
  },
  replyPerformance: { ...noDataDashboard.replyPerformance, reviews: 2 },
}

const weekOneWaiting: readonly AwaitingReply[] = [
  {
    inboxItemId: inboxItemId('30000000-0000-4000-8000-000000000009'),
    rating: 5,
    reviewerName: 'Jane Doe',
    snippet: 'Great stay, easy parking.',
    contentAvailability: 'text',
    reviewedAt: new Date('2026-07-01T10:00:00Z'),
  },
  {
    inboxItemId: inboxItemId('30000000-0000-4000-8000-000000000010'),
    rating: 5,
    reviewerName: 'John Doe',
    snippet: 'Friendly team.',
    contentAvailability: 'text',
    // Unparsable on purpose: a provider timestamp that never arrived used to
    // take the whole page down with a RangeError.
    reviewedAt: new Date('not-a-date'),
  },
]

const meta: Meta<typeof PropertyOverview> = {
  title: 'Property/PropertyOverview',
  component: PropertyOverview,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [AuthedRouterDecorator],
  args: overviewArgs,
}
export default meta
type Story = StoryObj<typeof PropertyOverview>

export const Ready: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible()

    // Three sections, in order, each a real heading rather than an uppercase eyebrow.
    for (const heading of ['Performance', 'Customer voice', 'Waiting for a reply']) {
      expect(canvas.getByRole('heading', { name: heading, level: 2 })).toBeVisible()
    }

    // One list says what to do next, above the sections.
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: '3 replies are overdue' })).toBeVisible()
    expect(brief.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      '2 escalated items are still open',
      'One goal is below pace',
    ])
    expect(canvas.queryByRole('heading', { name: 'Next actions' })).toBeNull()

    // Overdue opens All open, narrowed to Reviews: late replies sit in any reply
    // stage, and All open is the shared view that offers the Source filter. It names
    // the most overdue one, so that reply is open on arrival.
    const overdue = hrefOf(brief.getByRole('link', { name: 'Open the most overdue' }))
    expect(overdue.pathname).toBe('/inbox')
    expect(overdue.searchParams.get('queue')).toBe('open')
    expect(overdue.searchParams.get('sourceType')).toBe('review')
    expect(overdue.searchParams.get('itemId')).toBe(activeSignals.oldestOverdueItemId)

    // The longest wait first, each row opening its own item in Needs reply.
    const rows = within(waitingSection(canvasElement))
      .getAllByRole('link')
      .filter((link) => link.textContent !== 'All reviews')
    expect(rows.map((row) => hrefOf(row).searchParams.get('itemId'))).toEqual(
      waitingReviews.map((review) => review.inboxItemId),
    )
    for (const row of rows) {
      expect(hrefOf(row).pathname).toBe('/inbox')
      expect(hrefOf(row).searchParams.get('queue')).toBe('reply')
      expect(hrefOf(row).searchParams.get('propertyId')).toBe(property.id)
    }
    expect(rows[0]).toHaveTextContent(/^2 starsJane Doe/u)
    expect(rows[1]).toHaveTextContent(/^1 starAnonymousStars only, no written review/u)
    expect(canvas.queryByText('Published')).toBeNull()

    // No range control: Overview is a reading, not a report you configure.
    expect(canvas.queryByRole('radiogroup', { name: 'Time range' })).toBeNull()

    // Identity beside pulse. The rating is Google's own, with Google's count;
    // reviews lead recent.
    expect(canvas.getByText('4.3')).toBeVisible()
    expect(canvas.getByText('412 reviews on Google')).toBeVisible()
    expect(await canvas.findByText(formatNumber(googleViews ?? 0))).toBeVisible()

    // One window for every tile, said in the tile: no note under them explains it.
    const reviews = canvas.getByRole('link', { name: 'Reviews — open Ratings' })
    expect(reviews).toHaveTextContent(
      'in the last 28 days · Up +18% vs the 28 days before',
    )
    const replies = canvas.getByRole('link', { name: 'Reply rate — open Ratings' })
    expect(replies).toHaveTextContent('in the last 28 days · typically about 7 hours')
    expectNoLineStartsWithADot(replies)
    expect(scorecardOf(canvasElement)).not.toHaveTextContent(
      /30 days|the rating is Google’s own/u,
    )

    // Every tile is the door to the page that explains it.
    expect(canvas.getByRole('link', { name: 'Rating — open Ratings' })).toBeVisible()
    expect(
      await canvas.findByRole('link', {
        name: 'Profile views — open Google Business Profile',
      }),
    ).toBeVisible()

    // The Customer voice row: the first serious group opens its own detail, then the
    // coverage line and the page's first finding with its own detail.
    expect(await canvas.findByText(firstLineOf(READY))).toBeVisible()
    const voice = guestVoiceRow(canvasElement)
    const lead = voice.getByRole('link', { name: / · \d+ reviews?$/u })
    expect(hrefOf(lead).pathname).toBe(`/properties/${property.id}/guests`)
    expect(hrefOf(lead).searchParams.get('detail')).toMatch(/^concern:/u)
    expect(coverageLine(canvasElement)).toHaveTextContent('132 of 132 comments assessed')
    expect(
      voice.getByRole('link', { name: /^Complaints: .*; open Customer voice$/u }),
    ).toBeVisible()

    // No charts, and nothing that was moved to a topic page.
    expect(canvas.queryByRole('img', { name: /rating/i })).toBeNull()
    expect(canvas.queryByText(/reputation over time/i)).toBeNull()
    expect(canvas.queryByText(/engagement funnel/i)).toBeNull()

    // Availability by exception: a ready metric says nothing about its pedigree.
    expect(canvas.queryByText(/Data through/)).toBeNull()
    expect(canvas.queryByText(/^Ready$/)).toBeNull()
  },
}

// A blocked portal stays visible when overdue reviews lead the list.
export const PortalsGuestsCannotUse: Story = {
  args: { blockedPortals: 2 },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: '3 replies are overdue' })).toBeVisible()
    const row = brief.getByRole('link', { name: '2 portals are unavailable' })
    expect(row).toBeVisible()
    expect(hrefOf(row).pathname).toBe(`/properties/${property.id}/portals`)
    expect(hrefOf(row).searchParams.get('show')).toBe('attention')
    expect(hrefOf(row).searchParams.get('sort')).toBe('attention')
  },
}

export const OnePortalGuestsCannotUse: Story = {
  args: { signals: calmSignals, blockedPortals: 1 },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(
      brief.getByRole('heading', { name: 'One portal is unavailable' }),
    ).toBeVisible()
    expect(brief.getByRole('link', { name: 'Check portals' })).toBeVisible()
    // The calm sentence goes: something does need attention.
    expect(
      brief.queryByText('No open tasks were flagged in the latest check.'),
    ).toBeNull()
  },
}

export const NoPortalActionWhenGuestsCanUseThemAll: Story = {
  args: { signals: calmSignals, blockedPortals: 0 },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(
      await brief.findByText('No open tasks were flagged in the latest check.'),
    ).toBeVisible()
    expect(brief.queryByText(/portals? (?:is|are) unavailable/u)).toBeNull()
  },
}

// One portal goal below pace is words, with no "1" in front of it; two or more
// count. It opens the Goals page, and it is never called "behind".
export const PortalGoalBelowPace: Story = {
  args: { signals: { ...calmSignals, goalsBehindPace: 1 } },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: 'One goal is below pace' })).toBeVisible()
    const href = hrefOf(brief.getByRole('link', { name: 'Check progress' }))
    expect(href.pathname).toBe(`/properties/${property.id}/goals`)
    // It lands on the Portal goals section, not the top of the page (PG-16).
    expect(href.hash).toBe('#portal-goals')
    expect(within(canvasElement).queryByText(/behind pace/)).toBeNull()
  },
}

/** The one-goal action on a 320 px phone and on the light surface. */
export const PortalGoalBelowPaceNarrowPhone: Story = {
  ...PortalGoalBelowPace,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}

export const PortalGoalBelowPaceLight: Story = {
  ...PortalGoalBelowPace,
  parameters: { theme: 'light' },
}

export const PortalGoalsBelowPace: Story = {
  args: { signals: { ...calmSignals, goalsBehindPace: 2 } },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    expect(brief.getByRole('heading', { name: '2 goals are below pace' })).toBeVisible()
  },
}

export const WeekOne: Story = {
  args: {
    lifetime: weekOne,
    pulse: weekOne,
    awaitingReply: weekOneWaiting,
    signals: calmSignals,
    guestVoiceFns: aiOff,
    profileViewsFns: googleUnavailable,
    google: { ...GOOGLE, shows: 5, reviewCount: 2 },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    // The rule: a number where there is one, otherwise a sentence and an action.
    expect(canvas.queryByText('—')).toBeNull()

    expect(canvas.getByText('5.0')).toBeVisible()
    expect(canvas.getByText('2 reviews on Google')).toBeVisible()
    expect(canvas.getByText('2')).toBeVisible()
    // Two reviews arrived and neither has a reply: too few for a percentage, so the
    // tile counts them, and the line says what is missing rather than printing `—`.
    expect(canvas.getByText('0 of 2')).toBeVisible()
    expect(canvas.getByText(/nothing replied to yet/)).toBeVisible()

    // A calm property says so rather than dropping the row.
    expect(
      await canvas.findByText('No open tasks were flagged in the latest check.'),
    ).toBeVisible()

    // Both absent figures explain themselves and offer the action.
    expect(
      await canvas.findByText(/Turn on AI analysis to see what guests praise/),
    ).toBeVisible()
    expect(await canvas.findByRole('link', { name: 'Turn on AI analysis' })).toBeVisible()
    expect(await canvas.findByRole('link', { name: 'Connect Google' })).toBeVisible()

    // No goal has anything to show, so no line stands in its place.
    expect(goalsRow(canvasElement)).not.toBeVisible()

    // The unparsable review date loses its timestamp, not the page.
    expect(canvas.getByText('Friendly team.')).toBeVisible()
    expect(canvasElement.textContent).not.toMatch(/Invalid Date|NaN/)
  },
}

/** Nothing arrived in the window: 0 is the figure, and no second total stands beside it. */
export const QuietMonth: Story = {
  args: { pulse: noDataDashboard },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const reviews = canvas.getByRole('link', { name: 'Reviews — open Ratings' })
    expect(within(reviews).getByText('0')).toBeVisible()
    expect(within(reviews).getByText('in the last 28 days')).toBeVisible()
    expect(canvas.getByText('412 reviews on Google')).toBeVisible()
    expect(scorecardOf(canvasElement)).not.toHaveTextContent(/all time/u)
    // A rate needs something to reply to, so that tile keeps its sentence.
    const replies = canvas.getByRole('link', { name: 'Reply rate — open Ratings' })
    expect(replies).toHaveTextContent('No reviews needed a reply in the last 28 days.')
    expect(replies).not.toHaveTextContent('%')
  },
}

export const FillingIn: Story = {
  args: { guestVoiceFns: aiPreparing },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Totals proved before the first assessment: counts and why, never a finding.
    const page = CHECK_IN_PREPARING
    if (page.status !== 'preparing') throw new Error('The fixture is a preparing read')
    const { answer, hint, offerRetry } = countsAnswer(page)
    expect(offerRetry).toBe(true)
    expect(await canvas.findByText(answer)).toBeVisible()
    const voice = guestVoiceRow(canvasElement)
    if (hint === undefined) throw new Error('A preparing read gives its reason')
    expect(voice.getByText(hint)).toBeVisible()
    expect(coverageLine(canvasElement)).toHaveTextContent(
      periodCoverageText(page.coverage.selected),
    )
    expect(voice.queryByText(/^Complaints$/u)).toBeNull()
    // The row's own Try again, beside the way to the page.
    expect(voice.getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(voice.getByRole('link', { name: 'Open Customer voice' })).toBeVisible()
    // The rest of the page is unaffected by an analysis that has not settled.
    expect(canvas.getByText('4.3')).toBeVisible()
  },
}

/** A reader whose Inbox search was refused keeps every figure; only the searches go. */
export const GuestVoiceSearchDenied: Story = {
  args: { guestVoiceFns: aiSearchDenied },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText(firstLineOf(SEARCH_DENIED))).toBeVisible()
    const voice = guestVoiceRow(canvasElement)
    expect(coverageLine(canvasElement)).toHaveTextContent('132 of 132 comments assessed')
    expect(voice.getByText(/^Complaints$/u)).toBeVisible()
    expect(voice.queryByRole('link', { name: /^(Complaints|Praise): /u })).toBeNull()
    // The serious lead opens Customer voice's own detail, which is not a search: it stays.
    const lead = voice.getByRole('link', { name: / · \d+ reviews?$/u })
    expect(hrefOf(lead).searchParams.get('detail')).toMatch(/^concern:/u)
    expect(canvas.getByRole('link', { name: 'Rating — open Ratings' })).toBeVisible()
  },
}

/** A manager who may not turn analysis on is told who can, and is shown no dead button. */
export const AnalysisOffForManager: Story = {
  args: { guestVoiceFns: aiOff },
  decorators: [withRole('PropertyManager')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText(/An account admin can turn it on/)).toBeVisible()
    expect(canvas.queryByRole('link', { name: 'Turn on AI analysis' })).toBeNull()
    expect(canvas.getByText('4.3')).toBeVisible()
  },
}

/** Customer voice's read fails: its row says so with a retry; every other section works. */
export const GuestVoiceUnavailable: Story = {
  args: { guestVoiceFns: aiFailing },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText('Customer voice couldn’t be loaded.')).toBeVisible()
    const voice = guestVoiceRow(canvasElement)
    expect(voice.getByText(/Everything else on this page still works\./u)).toBeVisible()
    expect(voice.getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(canvas.getByText('4.3')).toBeVisible()
    expect(canvas.getByRole('link', { name: 'Rating — open Ratings' })).toHaveAttribute(
      'href',
      expect.stringContaining(`/properties/${property.id}/`),
    )
    expect(
      briefOf(canvasElement).getByRole('heading', { name: '3 replies are overdue' }),
    ).toBeVisible()
  },
}

export const GoogleUnavailable: Story = {
  args: { profileViewsFns: googleUnavailable },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByRole('link', { name: 'Connect Google' })).toBeVisible()
    // One tile degrading never takes the scorecard with it.
    expect(canvas.getByText('4.3')).toBeVisible()
    expect(canvas.getByText('78%')).toBeVisible()
  },
}

/**
 * Row 13: Overview is a phone screen. Two screens of a 390 × 844 viewport is
 * 1,688 px; the page it replaces was 5,837 px.
 */
export const Compact390: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText(formatNumber(googleViews ?? 0))).toBeVisible()
    // Measured once every row has its answer, Customer voice's included.
    expect(await canvas.findByText(firstLineOf(READY))).toBeVisible()
    const height = canvasElement.ownerDocument.documentElement.scrollHeight
    expect(height).toBeLessThanOrEqual(844 * 2)
  },
}

/** Google's numbers are more than a day old: its last number, with its date, never RepKey's. */
export const GoogleNumbersStale: Story = {
  args: { google: { ...GOOGLE, asOf: '2025-10-12T08:00:00.000Z', current: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('4.3')).toBeVisible()
    expect(canvas.getByText('412 reviews on Google')).toBeVisible()
    expect(canvas.getByText('as of Oct 12, 2025')).toBeVisible()
  },
}

/** Google never sent numbers for this binding: the tile says so; it shows no other average. */
export const GoogleNumbersNever: Story = {
  args: { google: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByText('Google hasn’t sent this property’s rating yet.'),
    ).toBeVisible()
    expect(canvas.queryByText('4.3')).toBeNull()
  },
}

/** Google is not linked: the tile says what to do, not to wait, and shows no other average. */
export const GoogleNotLinked: Story = {
  args: { google: null, property: { ...property, googleBindingState: 'unbound' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByText('Link Google to see this property’s rating.')).toBeVisible()
    expect(canvas.queryByText(/hasn’t sent/)).toBeNull()
  },
}

/** The Google rating goal sits after the next actions and performance, as one short card. */
export const WithRatingGoal: Story = {
  args: { ratingGoal: ratingGoal(CARD) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const goal = canvas.getByRole('heading', { name: 'Google rating goal', level: 2 })
    const brief = canvas.getByRole('region', { name: 'Today’s priority' })
    const scorecard = canvas.getByRole('heading', { name: 'Performance', level: 2 })
    expect(
      brief.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      scorecard.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(canvas.getByRole('button', { name: 'Review plan' })).toBeVisible()
    expect(canvas.queryByRole('link', { name: 'View details' })).toBeNull()
  },
}

const DESKTOP = { viewport: { defaultViewport: 'desktopManager' } }

/** Both goals follow performance, side by side, with Google first and nothing filled. */
export const WithPortalGoal: Story = {
  args: { ratingGoal: ratingGoal(CARD), portalGoal: portalGoal(CARD_RUNNING) },
  parameters: DESKTOP,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const following = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    const google = canvas.getByRole('heading', { name: 'Google rating goal', level: 2 })
    const scorecard = canvas.getByRole('heading', { name: 'Performance', level: 2 })
    const portal = canvas.getByRole('heading', {
      name: 'Monthly portal goal',
      level: 2,
    })
    const voice = canvas.getByRole('heading', { name: 'Customer voice', level: 2 })
    expect(following(scorecard, portal)).toBe(true)
    expect(following(voice, portal)).toBe(true)
    expect(following(google, portal)).toBe(true)
    expect(following(scorecard, voice)).toBe(true)

    const row = goalsRow(canvasElement)
    const [left, right] = [...row.children].map((slot) => slot.getBoundingClientRect())
    expect(left?.right).toBeLessThan(right?.left ?? 0)
    expect(left?.top).toBe(right?.top)
    expect(canvas.getByRole('button', { name: 'Review plan' })).toBeVisible()
    expect(canvas.getByRole('button', { name: 'Progress and counts' })).toBeVisible()
    expect(canvas.queryByRole('link', { name: 'View details' })).toBeNull()
    expect(row.querySelector('[data-slot="button"][data-variant="default"]')).toBeNull()
    const sizes = canvas
      .getAllByRole('link', { name: 'View goal' })
      .map((link) => getComputedStyle(link).fontSize)
    expect(sizes).toEqual(['14px', '14px'])
  },
}

/** A goal with nothing to show takes no column: the other one fills the row. */
export const OneGoalOnly: Story = {
  args: { ratingGoal: ratingGoal(CARD), portalGoal: portalGoal() },
  parameters: DESKTOP,
  play: async ({ canvasElement }) => {
    const row = goalsRow(canvasElement)
    const card = row.querySelector('[data-slot="rating-goal-card"]')
    expect(card).toBeVisible()
    expect(card?.getBoundingClientRect().width).toBeCloseTo(
      row.getBoundingClientRect().width,
      0,
    )
  },
}

/** Neither goal has anything to show: no line and no space stands in their place. */
export const NoGoalToShow: Story = {
  args: { ratingGoal: ratingGoal(), portalGoal: portalGoal() },
  parameters: DESKTOP,
  play: async ({ canvasElement }) => {
    expect(goalsRow(canvasElement)).not.toBeVisible()
  },
}

export const CheckReportsFirst: Story = {
  args: {
    guestVoiceFns: answering({
      ...READY,
      seriousConcerns: {
        ...READY.seriousConcerns,
        items: READY.seriousConcerns.items.map((g, index) =>
          index === 0
            ? { ...g, lastReportedLocalDate: READY.coverage.selected.endLocalDate }
            : g,
        ),
      },
      dailyConcern: {
        key: READY.seriousConcerns.items[0]?.key,
        openCount: 1,
        lastLocalDate: READY.coverage.selected.endLocalDate,
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const priority = briefOf(canvasElement)
    expect(await priority.findByText('Needs verification')).toBeVisible()
    const report = priority.getByRole('link', { name: 'Check report' })
    const params = hrefOf(report).searchParams
    expect(params.get('detail')).toMatch(/^open:/u)
    const { startLocalDate, endLocalDate } = READY.coverage.selected
    expect(JSON.parse(params.get('dates') ?? 'null')).toEqual({
      startLocalDate,
      endLocalDate,
    })
    expect(hrefOf(report).pathname).toBe(`/properties/${property.id}/guests`)
    // The overdue replies stay in sight, in the first row under the report.
    expect(priority.getByRole('link', { name: '3 replies are overdue' })).toBeVisible()
  },
}

export const PortalReadUnavailable: Story = {
  args: { signals: calmSignals, blockedPortals: 'unavailable', guestVoiceFns: aiOff },
  play: async ({ canvasElement }) => {
    const priority = briefOf(canvasElement)
    expect(await priority.findByText('Portal status is unavailable.')).toBeVisible()
    expect(priority.queryByText('No urgent actions')).toBeNull()
  },
}

export const DailyBriefRefreshFailed: Story = {
  args: { guestVoiceFns: aiOff },
  render: function BriefAcrossMidnight(args) {
    const attempts = useRef(0)
    const read = useSuspenseQuery({
      queryKey: dashboardKeys.property({ propertyId: args.propertyId, timeRange: 'all' }),
      // The loader started before midnight. Both the new read and its retry fail.
      initialData: {
        startedAt: Date.parse('2026-03-31T20:59:59Z'),
        signals: activeSignals,
      },
      retry: 1,
      retryDelay: 0,
      queryFn: async () => {
        if (++attempts.current <= 2) throw new Error('Offline')
        return { startedAt: Date.now(), signals: calmSignals }
      },
    })
    return (
      <PropertyOverview
        {...args}
        signals={read.data.signals}
        readStartedAt={read.data.startedAt}
        refreshFailed={briefRefreshFailed(read)}
      />
    )
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const notice = await canvas.findByRole('alert')
    expect(notice).toHaveTextContent('Overview couldn’t be updated.')
    expect(canvas.getByText(/^As of Mar 31/u)).toBeVisible()
    expect(canvas.getByRole('region', { name: 'Last known priority' })).toHaveTextContent(
      '3 replies are overdue',
    )
    expect(canvas.queryByRole('region', { name: 'Today’s priority' })).toBeNull()
    await userEvent.click(within(notice).getByRole('button', { name: 'Try again' }))
    const current = await canvas.findByRole('region', { name: 'Today’s priority' })
    expect(current).toHaveTextContent('No urgent actions')
    expect(canvas.queryByRole('alert')).toBeNull()
  },
}

export const PrivateFeedbackFirst: Story = {
  args: {
    signals: { ...calmSignals, privateFeedback: 2, itemsToTriage: 2 },
    blockedPortals: 1,
    guestVoiceFns: aiOff,
  },
  play: async ({ canvasElement }) => {
    const brief = briefOf(canvasElement)
    const link = brief.getByRole('link', { name: 'Read feedback' })
    expect(hrefOf(link).searchParams.get('queue')).toBe('feedback')
    expect(hrefOf(link).searchParams.get('propertyId')).toBe(property.id)
    expect(brief.getByRole('link', { name: 'One portal is unavailable' })).toBeVisible()
  },
}
export const DailyComparison: Story = {
  args: {
    pulse: {
      ...populatedDashboard,
      reviewVolume: [
        { date: '2026-03-04', count: 12 },
        { date: '2026-03-29', count: 18 },
        { date: '2026-03-31', count: 112 },
      ],
      volumeComparison: {
        start: '2026-03-04',
        end: '2026-03-31',
        priorStart: '2026-02-04',
        prior: [
          { date: '2026-02-04', count: 20 },
          { date: '2026-02-28', count: 100 },
        ],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = await canvas.findByText('Daily totals', {}, { timeout: 10_000 })
    await userEvent.click(trigger)
    const table = within(canvas.getByRole('table'))
    // The head and 28 whole days.
    expect(table.getAllByRole('row')).toHaveLength(29)
    const last = table.getAllByRole('row').at(-1)
    expect(last).toHaveTextContent('142')
    expect(last).toHaveTextContent('120')
    expect(
      canvas.getByText(
        'Running total · 142 reviews against 120 in the 28 days before (dashed)',
      ),
    ).toBeVisible()
    expect(canvas.getByText('Running totals by property date.')).toBeVisible()
  },
}
