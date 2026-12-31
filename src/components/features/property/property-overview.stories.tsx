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
import type { DashboardData, GoogleNumbersView } from '#/contexts/reporting/public-api'
import { googlePerformanceReportFixture } from '#/contexts/integration/performance/ui/google-performance-report-fixtures'
import { formatNumber } from '#/shared/format/format'
import type { getPropertyGooglePerformance } from '#/contexts/integration/server/google-performance'
import { reviewId } from '#/shared/domain/ids'
import {
  countsAnswer,
  periodCoverageText,
} from '../../../contexts/ai/guest-voice/ui/guest-voice-coverage'
import { PROPERTY_ID } from '../../../contexts/ai/guest-voice/ui/guest-voice-fixtures-build'
import {
  CHECK_IN_NO_SEARCH,
  CHECK_IN_PREPARING,
  HAMPTON_READ,
} from '../../../contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'
import { PropertyOverview, type OverviewGuestVoiceServerFns } from './property-overview'
import { RatingGoalCard } from '#/contexts/reporting/rating-goals/ui/rating-goal-card'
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
  property as dashboardProperty,
} from '../../../contexts/reporting/property-overview/ui/property-dashboard-stories-data'

/**
 * The dashboard property under a real UUID, as every property has: Customer voice keys and
 * checks its reads by that id (and the fixtures' Inbox links name it), so an id of
 * another shape is never trusted and the row would stay on its loading line.
 */
const property = { ...dashboardProperty, id: PROPERTY_ID }

// A lease that renews: `{ ok: false }` makes the hook clear the report as an
// authorization loss, which is correct behaviour and the wrong fixture here.
const renewLease = (async (input: { data: { leaseRef: string } }) => ({
  ok: true as const,
  lease: {
    leaseRef: input.data.leaseRef,
    expiresAt: '2030-08-12T12:20:30.000Z',
    ttlSeconds: 30,
    renewAfterMs: 10_000 as const,
  },
})) as never

const googleUnavailable = {
  getPerformance: (async () => ({
    status: 'unavailable',
    reason: 'disconnected',
    action: 'open_integrations',
  })) as unknown as typeof getPropertyGooglePerformance,
  renewLease,
}

const googleReport = googlePerformanceReportFixture()
const googleViews = googleReport.metrics.find((entry) => entry.key === 'views')?.current
  .total

const googleReady = {
  getPerformance: (async () => ({
    status: 'ready',
    // The fixture's 15 minutes are the real calendar's; a story outlives them.
    data: { ...googleReport, contentExpiresAt: '2030-08-12T12:35:00.000Z' },
  })) as unknown as typeof getPropertyGooglePerformance,
  renewLease,
}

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

const answering = (page: unknown): OverviewGuestVoiceServerFns => ({
  getGuestVoice: async () => page,
})

const aiReady = answering({ ...READY, dailyConcern: null })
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
  replyPerformance: { replyRate: 0, avgReplyHours: null },
  recentReviews: [
    {
      id: reviewId('rev-00000000-0000-0000-0000-000000000009'),
      rating: 5,
      snippet: 'Great stay, easy parking.',
      reviewedAt: new Date('2026-07-01T10:00:00Z'),
      replyStatus: 'none',
    },
    {
      id: reviewId('rev-00000000-0000-0000-0000-000000000010'),
      rating: 5,
      snippet: 'Friendly team.',
      // Unparsable on purpose: a provider timestamp that never arrived used to
      // take the whole page down with a RangeError.
      reviewedAt: new Date('not-a-date'),
      replyStatus: 'none',
    },
  ],
}

/** Google's own number and count, read an hour before the stories' clock. */
const GOOGLE: GoogleNumbersView = {
  shows: 4.3,
  reviewCount: 412,
  asOf: '2026-10-14T11:00:00.000Z',
  current: true,
}

const meta: Meta<typeof PropertyOverview> = {
  title: 'Property/PropertyOverview',
  component: PropertyOverview,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [AuthedRouterDecorator],
  args: {
    property,
    propertyId: property.id,
    lifetime: populatedDashboard,
    pulse: populatedDashboard,
    google: GOOGLE,
    signals: activeSignals,
    guestVoiceFns: aiReady,
    profileViewsFns: googleReady,
  },
}
export default meta
type Story = StoryObj<typeof PropertyOverview>

export const Ready: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('heading', { name: 'Daily brief', level: 1 })).toBeVisible()

    // Four rows, in order, each a real heading rather than an uppercase eyebrow.
    for (const heading of [
      'Next actions',
      'Performance',
      'Customer voice',
      'Latest reviews',
    ]) {
      expect(canvas.getByRole('heading', { name: heading, level: 2 })).toBeVisible()
    }

    // The attention chips keep their 16 px glyphs beside the 14 px label: Badge's
    // own 12 px glyph size is replaced on the chip, not left to win on specificity.
    const chip = canvas.getByRole('link', { name: /Overdue/ })
    expect(chip.querySelector(':scope > svg')).not.toBeNull()
    expect(chip.className).toContain('[&>svg]:size-4')
    expect(chip.className).not.toContain('[&>svg]:size-3')

    // Overdue opens All open, narrowed to Reviews: late replies sit in any reply
    // stage, and All open is the shared view that offers the Source filter.
    const overdue = new URL(chip.getAttribute('href') ?? '', 'http://localhost')
    expect(overdue.pathname).toBe('/inbox')
    expect(overdue.searchParams.get('queue')).toBe('open')
    expect(overdue.searchParams.get('sourceType')).toBe('review')

    // A latest review opens its own Inbox item, by the key the Inbox reads; one
    // the reader has no item for opens the Property's Inbox.
    const rows = within(
      canvas.getByRole('heading', { name: 'Latest reviews' }).closest('section')!,
    )
    const withItem = new URL(
      rows.getByRole('link', { name: /Amazing service/ }).getAttribute('href') ?? '',
      'http://localhost',
    )
    expect(withItem.searchParams.get('itemId')).toBe(
      '30000000-0000-4000-8000-000000000001',
    )
    expect(withItem.searchParams.has('reviewId')).toBe(false)
    const withoutItem = new URL(
      rows.getByRole('link', { name: /Slow response/ }).getAttribute('href') ?? '',
      'http://localhost',
    )
    expect(withoutItem.searchParams.has('itemId')).toBe(false)

    // No range control: Overview is a reading, not a report you configure.
    expect(canvas.queryByRole('radiogroup', { name: 'Time range' })).toBeNull()

    // Identity beside pulse. The rating is Google's own, with Google's count;
    // reviews lead recent.
    expect(canvas.getByText('4.3')).toBeVisible()
    expect(canvas.getByText('412 reviews on Google')).toBeVisible()
    expect(canvas.queryByText(/over the last 30 days/)).toBeNull()
    expect(await canvas.findByText(formatNumber(googleViews ?? 0))).toBeVisible()
    expect(canvas.getByText(/the rating is Google’s own/)).toBeVisible()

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
    expect(coverageLine(canvasElement)).toHaveTextContent(
      '132 of 132 comments assessed · 0 pending · 0 unavailable',
    )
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
    const canvas = within(canvasElement)
    const chip = canvas.getByRole('link', { name: /2\s*portals guests can’t use/ })
    const chips = within(
      canvas.getByRole('region', { name: 'Next actions' }),
    ).getAllByRole('link')
    expect(chips.indexOf(chip)).toBeGreaterThan(
      chips.indexOf(canvas.getByRole('link', { name: /Overdue/ })),
    )
    const href = new URL(chip.getAttribute('href') ?? '', 'http://localhost')
    expect(href.pathname).toBe(`/properties/${property.id}/portals`)
    expect(href.searchParams.get('show')).toBe('attention')
    expect(href.searchParams.get('sort')).toBe('attention')
    // It is not named "Next actions": the Portals toggle of that name keeps more.
    expect(chip).not.toHaveTextContent(/needs attention/i)
  },
}

export const OnePortalGuestsCannotUse: Story = {
  args: { signals: calmSignals, blockedPortals: 1 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(
      canvas.getByRole('link', { name: /1\s*portal guests can’t use/ }),
    ).toBeVisible()
    // The calm sentence goes: something does need attention.
    expect(canvas.queryByText('Nothing needs your attention.')).toBeNull()
  },
}

export const NoPortalChipWhenGuestsCanUseThemAll: Story = {
  args: { signals: calmSignals, blockedPortals: 0 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.queryByRole('link', { name: /guests can’t use/ })).toBeNull()
    expect(await canvas.findByText('Nothing needs your attention.')).toBeVisible()
  },
}

// One portal goal below pace is a chip of words, with no "1" in front of it;
// two or more count. It opens the Goals page, and its words are the Properties
// list's ("Portal goal below pace"), never "behind".
export const PortalGoalBelowPaceChip: Story = {
  args: { signals: { ...calmSignals, goalsBehindPace: 1, needsAttention: 1 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const chip = canvas.getByRole('link', { name: 'Portal goal below pace' })
    expect(chip).toHaveTextContent(/^Portal goal below pace$/)
    const href = new URL(chip.getAttribute('href') ?? '', 'http://localhost')
    expect(href.pathname).toBe(`/properties/${property.id}/goals`)
    // It lands on the Portal goals section, not the top of the page (PG-16).
    expect(href.hash).toBe('#portal-goals')
    expect(canvas.queryByText(/behind pace/)).toBeNull()
  },
}

/** The one-goal chip on a 320 px phone and on the light surface. */
export const PortalGoalBelowPaceChipNarrowPhone: Story = {
  ...PortalGoalBelowPaceChip,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}

export const PortalGoalBelowPaceChipLight: Story = {
  ...PortalGoalBelowPaceChip,
  parameters: { theme: 'light' },
}

export const PortalGoalsBelowPaceChip: Story = {
  args: { signals: { ...calmSignals, goalsBehindPace: 2, needsAttention: 2 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const chip = canvas.getByRole('link', { name: /2\s*portal goals below pace/ })
    expect(chip).toHaveTextContent(/^2\s*portal goals below pace$/)
  },
}

export const WeekOne: Story = {
  args: {
    lifetime: weekOne,
    pulse: weekOne,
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
    // Two reviews arrived and neither has a reply: 0% is a true figure, not a
    // dash, and the line says what is missing rather than printing `—`.
    expect(canvas.getByText('0%')).toBeVisible()
    expect(canvas.getByText(/nothing replied to yet/)).toBeVisible()

    // A calm property says so rather than dropping the row.
    expect(await canvas.findByText('Nothing needs your attention.')).toBeVisible()

    // Both absent figures explain themselves and offer the action.
    expect(
      await canvas.findByText(/Turn on AI analysis to see what guests praise/),
    ).toBeVisible()
    expect(await canvas.findByRole('link', { name: 'Turn on AI analysis' })).toBeVisible()
    expect(await canvas.findByRole('link', { name: 'Connect Google' })).toBeVisible()

    // The unparsable review date loses its timestamp, not the page.
    expect(canvas.getByText('Friendly team.')).toBeVisible()
    expect(canvasElement.textContent).not.toMatch(/Invalid Date|NaN/)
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
    expect(canvas.getByRole('heading', { name: 'Next actions', level: 2 })).toBeVisible()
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

/** The Google rating goal sits after next actions. */
export const WithRatingGoal: Story = {
  args: {
    ratingGoal: (
      <RatingGoalCard
        card={CARD}
        propertyId={property.id}
        timezone={FIXTURE_TIMEZONE}
        now={new Date(FIXTURE_NOW)}
      />
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const goal = canvas.getByRole('heading', { name: 'Google rating goal', level: 2 })
    const band = canvas.getByRole('heading', { name: 'Next actions', level: 2 })
    const scorecard = canvas.getByRole('heading', { name: 'Performance', level: 2 })
    expect(
      band.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      scorecard.compareDocumentPosition(goal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  },
}

/** Both goals follow performance, with Google first. */
export const WithPortalGoal: Story = {
  args: {
    ratingGoal: (
      <RatingGoalCard
        card={CARD}
        propertyId={property.id}
        timezone={FIXTURE_TIMEZONE}
        now={new Date(FIXTURE_NOW)}
      />
    ),
    portalGoal: (
      <PortalGoalOverview
        view={overviewPortalGoalView({
          card: CARD_RUNNING,
          canSet: true,
          canChange: true,
        })}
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
    ),
  },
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
    const canvas = within(canvasElement)
    const priority = within(canvas.getByRole('region', { name: 'Today’s priority' }))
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
    expect(canvas.getByRole('link', { name: /Overdue/ })).toBeVisible()
  },
}

export const PortalReadUnavailable: Story = {
  args: { signals: calmSignals, blockedPortals: 'unavailable', guestVoiceFns: aiOff },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const priority = within(canvas.getByRole('region', { name: 'Today’s priority' }))
    const next = within(canvas.getByRole('region', { name: 'Next actions' }))
    expect(await priority.findByText('Portal status is unavailable.')).toBeVisible()
    expect(next.getByText('Portal status is unavailable.')).toBeVisible()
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
    expect(notice).toHaveTextContent('The daily brief couldn’t be updated.')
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
    const canvas = within(canvasElement)
    const link = canvas.getByRole('link', { name: 'Read feedback' })
    expect(hrefOf(link).searchParams.get('queue')).toBe('feedback')
    expect(hrefOf(link).searchParams.get('propertyId')).toBe(property.id)
    expect(
      canvas.getByRole('link', { name: /1\s*portal guests can’t use/ }),
    ).toBeVisible()
  },
}
export const DailyComparison: Story = {
  args: {
    pulse: {
      ...populatedDashboard,
      reviewVolume: [
        { date: '2026-03-01', count: 12 },
        { date: '2026-03-29', count: 18 },
        { date: '2026-03-31', count: 112 },
      ],
      volumeComparison: {
        start: '2026-03-01',
        end: '2026-03-31',
        priorStart: '2026-01-30',
        prior: [
          { date: '2026-01-30', count: 20 },
          { date: '2026-02-28', count: 100 },
        ],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = await canvas.findByText('Daily totals', {}, { timeout: 10_000 })
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    const table = within(canvas.getByRole('table'))
    expect(table.getAllByRole('row')).toHaveLength(32)
    const last = table.getAllByRole('row').at(-1)
    expect(last).toHaveTextContent('142')
    expect(last).toHaveTextContent('120')
  },
}
