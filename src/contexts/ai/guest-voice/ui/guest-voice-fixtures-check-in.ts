// Entirely synthetic, dated populations for stories and UI tests. Every page and detail is
// made by the production builders and wrapped in the coverage-v1 wire the server returns:
// coverage counts come from classifying each population row once, examples carry only an
// Inbox item id (distinct from any review id), a day and stars, and every legacy text field
// is empty. Test-only; never imported by production code.
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceFullRead,
  type GuestVoiceAnnualEligibility,
  type GuestVoiceInboxSearch,
  type GuestVoicePeriod,
  type GuestVoicePageRead,
  type GuestVoiceRecentReview,
  type GuestVoiceWindow,
} from '../contracts'
import {
  projectGuestVoiceClaims,
  projectSeriousReports,
  type GuestVoiceBuildInput,
} from '#/contexts/ai/application/read-models/guest-voice-v2-build'
import {
  buildGuestVoiceDetail,
  withDetailExamples,
  type GuestVoiceDetailPeriod,
} from '#/contexts/ai/application/read-models/guest-voice-v2-details'
import {
  NO_EXAMPLES,
  planRecentExamples,
  recentReviewsOf,
} from '#/contexts/ai/application/read-models/guest-voice-v2-evidence'
import { calendarMonths } from '#/contexts/ai/application/read-models/guest-voice-v2-recency'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceMention,
  GuestVoiceReview,
} from '#/contexts/ai/guest-voice/guest-voice-v2-facts.contracts'
import { ratingCountsOf } from '#/contexts/ai/application/aspect-review-evidence'
import { addDays } from '#/contexts/ai/guest-voice/local-date.contracts'
import { reviewId } from '#/shared/domain/ids'
import { PROPERTY_ID, exampleOf, fixtureId } from './guest-voice-fixtures-build'

type Topic = GuestVoiceIssueGroup['topic']
type Stars = GuestVoiceReview['rating']

// ── The synthetic property ────────────────────────────────────────────────────────────
// Causes are invented analysis output: most are not in the approved display table, so
// the wire must carry them only as distinct counts under "Other details".
const definitions: readonly [Topic, string, string, boolean][] = [
  ['cleanliness', 'room', 'musty smell', false],
  ['facilities_equipment', 'room', 'worn furniture', false],
  ['price_billing', 'parking', 'unexpected charge', false],
  ['booking_arrival', 'arrival', 'booking not ready', false],
  ['staff_service', 'team', 'friendly and helpful', true],
  ['location_access', 'location', 'easy to reach', true],
  ['food_drink', 'breakfast', 'varied choices', true],
  ['atmosphere_noise', 'atmosphere', 'peaceful', true],
  ['main_service', 'experience', 'well organised', true],
  ['communication', 'information', 'unclear directions', false],
  ['speed_waiting', 'service', 'long wait', false],
  ['safety', 'parking', 'reported break-in', false],
]
const issueGroup = (index: number): GuestVoiceIssueGroup => {
  const [topic, thing] = definitions[index] ?? definitions[0]!
  return {
    id: fixtureId('a', index + 1),
    topic,
    canonicalThing: thing,
    displayName: null,
    hidden: false,
  }
}
const GROUPS: ReadonlyMap<string, GuestVoiceIssueGroup> = new Map(
  definitions.map((_, index) => [fixtureId('a', index + 1), issueGroup(index)] as const),
)

function mention(
  index: number,
  ordinal: number,
  polarity?: GuestVoiceMention['polarity'],
): GuestVoiceMention {
  const d = definitions[index]
  if (!d) throw new Error('Unknown synthetic issue')
  return {
    mentionOrdinal: ordinal,
    topic: d[0],
    thing: d[1],
    cause: d[2],
    issueGroupId: fixtureId('a', index + 1),
    polarity: polarity ?? (d[3] ? 'positive' : 'negative'),
    strength: 'clear',
    namesPerson: null,
  }
}
// Inclusive review-index ranges, in mention order. Quiet populations omit complaints.
const issuePopulations = [
  { issue: 0, start: 0, end: 8, quiet: false },
  { issue: 1, start: 9, end: 17, quiet: false },
  { issue: 2, start: 18, end: 25, quiet: false },
  { issue: 3, start: 26, end: 30, quiet: false },
  { issue: 4, start: 70, end: Infinity, quiet: true },
  { issue: 5, start: 90, end: 111, quiet: true },
  { issue: 6, start: 100, end: 119, quiet: true },
  { issue: 7, start: 115, end: 126, quiet: true },
  { issue: 8, start: 126, end: Infinity, quiet: true },
  { issue: 9, start: 40, end: 40, quiet: false },
  { issue: 10, start: 41, end: 41, quiet: false },
  { issue: 11, start: 3, end: 4, quiet: false },
] as const

function syntheticMentions(index: number, quiet: boolean): GuestVoiceMention[] {
  return issuePopulations
    .filter(
      (population) =>
        index >= population.start &&
        index <= population.end &&
        (!quiet || population.quiet),
    )
    .map((population, ordinal) => mention(population.issue, ordinal))
    .map((m) =>
      index === 70 && m.topic === 'staff_service'
        ? { ...m, namesPerson: 'team_member' }
        : m,
    )
}

function syntheticReviewDate(index: number, quiet: boolean): string {
  if (index < 31 && !quiet) return addDays('2026-09-01', index % 28)
  if (index < 92) return addDays('2025-10-02', Math.floor((index * 270) / 92))
  return addDays('2026-07-04', Math.floor(((index - 92) * 89) / 39))
}

function syntheticUrgentReason(
  index: number,
  quiet: boolean,
): GuestVoiceReview['urgentReason'] {
  if (quiet) return null
  if (index < 3) return 'health'
  if (index < 5) return 'safety'
  return null
}

function syntheticReview(index: number, quiet = false): GuestVoiceReview {
  return {
    reviewId: fixtureId('b', index + 1),
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: index + 1,
    localDate: syntheticReviewDate(index, quiet),
    rating: index < 92 ? (index % 2 ? 3 : 2) : 5,
    urgentReason: syntheticUrgentReason(index, quiet),
    namesAPerson: index === 70,
    mentions: syntheticMentions(index, quiet),
  }
}

// ── Building one read ─────────────────────────────────────────────────────────────────
/** A live review that is not assessed: what the coverage rule made of it. */
export type UnassessedRow = Readonly<{
  number: number
  localDate: string
  rating: Stars
  kind: 'pending' | 'unavailable' | 'star_only'
}>

/** Everything a fixture varies; the defaults are the 365-day Hampton-like property. */
type Scenario = Readonly<{
  reviews: readonly GuestVoiceReview[]
  unassessed?: readonly UnassessedRow[]
  groups?: ReadonlyMap<string, GuestVoiceIssueGroup>
  window?: GuestVoiceWindow
  startLocalDate?: string
  endLocalDate?: string
  /** Comments in the 365 days ending on the end day, when they differ from the selection. */
  annual?: GuestVoiceAnnualEligibility
  /** The 365 days before the selection: assessed and settled unless told otherwise. */
  comparison?: 'complete' | 'pending' | 'not_covered'
  inboxSearch?: GuestVoiceInboxSearch
}>

const COMPARISON_REVIEWS: readonly GuestVoiceReview[] = Array.from(
  { length: 50 },
  (_, index) => ({
    ...syntheticReview(index, true),
    reviewId: fixtureId('b', index + 500),
    localDate: '2025-08-01',
    mentions: [],
  }),
)

/** One live review as the coverage rule classified it. */
type ClassifiedRow = Readonly<{
  reviewId: string
  localDate: string
  kind: 'assessed' | 'pending' | 'unavailable' | 'star_only'
}>
type Coverage = GuestVoiceFullRead['coverage']

// The coverage arithmetic is restated here on purpose rather than imported: the strict
// contract check then holds these fixtures against the production rule independently.
function periodOf(
  rows: readonly ClassifiedRow[],
  startLocalDate: string,
  endLocalDate: string,
): GuestVoicePeriod {
  const inside = rows.filter(
    (row) => row.localDate >= startLocalDate && row.localDate <= endLocalDate,
  )
  const count = (kind: ClassifiedRow['kind']) =>
    inside.filter((row) => row.kind === kind).length
  const starOnlyCount = count('star_only')
  return {
    startLocalDate,
    endLocalDate,
    liveReviewCount: inside.length,
    textReviewCount: inside.length - starOnlyCount,
    starOnlyCount,
    breakdown: {
      status: 'known',
      analysedTextReviewCount: count('assessed'),
      pendingTextReviewCount: count('pending'),
      unavailableTextReviewCount: count('unavailable'),
    },
  }
}

const fullyAssessed = (period: GuestVoicePeriod) =>
  period.breakdown.status === 'known' &&
  period.textReviewCount > 0 &&
  period.breakdown.analysedTextReviewCount === period.textReviewCount

function coverageFrom(
  selected: GuestVoicePeriod,
  comparison: GuestVoicePeriod | null,
  annual: GuestVoiceAnnualEligibility,
): Coverage {
  const gap = (period: GuestVoicePeriod, side: 'selected' | 'comparison') =>
    fullyAssessed(period)
      ? null
      : period.textReviewCount === 0
        ? (`${side}_empty` as const)
        : (`${side}_incomplete` as const)
  const reason =
    comparison === null
      ? 'not_covered'
      : (gap(selected, 'selected') ?? gap(comparison, 'comparison'))
  return {
    selected,
    comparison:
      comparison === null
        ? { status: 'not_covered' }
        : { status: 'covered', coverage: comparison },
    comparisonSupport:
      reason === null ? { status: 'supported' } : { status: 'withheld', reason },
    annual,
  }
}

function populationRows(scenario: Scenario) {
  const assessed = scenario.reviews.map((r) => ({
    reviewId: reviewId(r.reviewId),
    sourceRevision: r.sourceRevision,
    analysisSequence: r.analysisSequence,
    localDate: r.localDate,
    rating: r.rating,
    hasText: true,
    analysisSizeEligible: true,
  }))
  const others = (scenario.unassessed ?? []).map((row) => ({
    reviewId: reviewId(fixtureId('b', row.number)),
    sourceRevision: 1,
    analysisSequence: row.number,
    localDate: row.localDate,
    rating: row.rating,
    hasText: row.kind !== 'star_only',
    // A refused oversized comment is unavailable on Review's own size decision.
    analysisSizeEligible: row.kind !== 'unavailable',
  }))
  return [...assessed, ...others]
}

function classifiedRows(scenario: Scenario): readonly ClassifiedRow[] {
  return [
    ...scenario.reviews.map((r) => ({
      reviewId: r.reviewId,
      localDate: r.localDate,
      kind: 'assessed' as const,
    })),
    ...(scenario.unassessed ?? []).map((row) => ({
      reviewId: fixtureId('b', row.number),
      localDate: row.localDate,
      kind: row.kind,
    })),
  ]
}

function coverageOf(scenario: Scenario, dates: { start: string; end: string }): Coverage {
  const selected = periodOf(classifiedRows(scenario), dates.start, dates.end)
  const comparison =
    scenario.comparison === 'not_covered'
      ? null
      : periodOf(
          COMPARISON_REVIEWS.map((r, index) => ({
            reviewId: r.reviewId,
            localDate: r.localDate,
            kind:
              scenario.comparison === 'pending' && index < 5
                ? ('pending' as const)
                : ('assessed' as const),
          })),
          addDays(dates.start, -365),
          addDays(dates.start, -1),
        )
  const count = selected.textReviewCount
  const annual: GuestVoiceAnnualEligibility =
    scenario.annual ??
    (count >= 10
      ? { status: 'qualified', textReviewCount: count }
      : { status: 'below_ten', textReviewCount: count })
  return coverageFrom(selected, comparison, annual)
}

/** The builder input and coverage of one scenario: one population, classified once. */
export function scenarioInput(scenario: Scenario): Readonly<{
  build: GuestVoiceBuildInput
  coverage: Coverage
  inboxSearch: GuestVoiceInboxSearch
  window: GuestVoiceWindow
  classified: readonly ClassifiedRow[]
}> {
  const start = scenario.startLocalDate ?? '2025-10-02'
  const end = scenario.endLocalDate ?? '2026-10-01'
  const coverage = coverageOf(scenario, { start, end })
  const rows = populationRows(scenario)
  const window = scenario.window ?? '365d'
  return {
    window,
    classified: classifiedRows(scenario),
    inboxSearch: scenario.inboxSearch ?? 'permitted',
    coverage,
    build: {
      propertyId: PROPERTY_ID,
      window,
      startLocalDate: start,
      endLocalDate: end,
      windowProvisional:
        coverage.selected.breakdown.status !== 'known'
          ? true
          : coverage.selected.breakdown.pendingTextReviewCount > 0,
      comparisonProvisional: coverage.comparisonSupport.status !== 'supported',
      groups: scenario.groups ?? GROUPS,
      current: scenario.reviews,
      baseline: coverage.comparison.status === 'covered' ? COMPARISON_REVIEWS : [],
      currentPopulation: rows,
      population: {
        textReviews: rows.filter((row) => row.hasText).length,
        stars: ratingCountsOf(rows),
      },
    },
  }
}
type ScenarioInput = ReturnType<typeof scenarioInput>

/** What every interactive variant with a period carries. */
function periodRead(input: ScenarioInput) {
  return {
    contract: GUEST_VOICE_CONTRACT,
    window: input.window,
    coverage: input.coverage,
    inboxSearch: input.inboxSearch,
  }
}

/** A full page (`ready`), built exactly as the server projects it. */
function fullPageOf(input: ScenarioInput): GuestVoiceFullRead {
  return {
    ...periodRead(input),
    status: 'ready',
    ...projectGuestVoiceClaims(input, { inboxSearch: input.inboxSearch }),
  }
}

/** Every planned member is permitted: its Inbox item is the `c` id of the same number. */
function permitted(
  plan: Readonly<{
    candidates: readonly Readonly<{
      reviewId: string
      localDate: string
      rating: Stars
    }>[]
  }> | null,
) {
  const candidates = plan?.candidates ?? []
  const examples = candidates.slice(0, 3).map((candidate) =>
    exampleOf({
      itemNumber: Number(candidate.reviewId.slice(-12)),
      localDate: candidate.localDate,
      rating: candidate.rating,
    }),
  )
  return examples.length === 0
    ? NO_EXAMPLES
    : {
        ...NO_EXAMPLES,
        examples,
        sourceCheck: 'checked' as const,
        checkedCount: Math.min(candidates.length, 100),
        uncheckedCount: Math.max(candidates.length - 100, 0),
      }
}

/** Recent rows for a proved low-volume property, ordered and projected by production code. */
function recentRowsOf(
  input: ScenarioInput,
  scenario: Scenario,
): readonly GuestVoiceRecentReview[] {
  if (input.inboxSearch !== 'permitted') return []
  if (input.coverage.annual.status !== 'below_ten') return []
  return recentReviewsOf(permitted(planRecentExamples(populationRows(scenario))))
    .latestReviews
}

function recentOf(input: ScenarioInput, scenario: Scenario) {
  const latestReviews = recentRowsOf(input, scenario)
  return {
    allReviewCount: input.coverage.selected.liveReviewCount,
    latestReviewCount: latestReviews.length,
    latestReviews,
  }
}

/** Any page variant, chosen by the design's first matching row for the selected period. */
export function pageOf(scenario: Scenario): GuestVoicePageRead {
  const input = scenarioInput(scenario)
  const { breakdown } = input.coverage.selected
  const base = { ...periodRead(input), ...recentOf(input, scenario) }
  if (breakdown.status === 'unknown')
    return breakdown.reason === 'starting'
      ? { ...base, status: 'preparing' }
      : { ...base, status: 'coverage_only', seriousConcerns: null }
  if (breakdown.analysedTextReviewCount === 0)
    return { ...base, status: 'coverage_only', seriousConcerns: null }
  if (input.coverage.annual.status !== 'qualified')
    return {
      ...base,
      status: 'not_enough_reviews',
      seriousConcerns: projectSeriousReports(input),
    }
  return fullPageOf(input)
}

function asFull(page: GuestVoicePageRead): GuestVoiceFullRead {
  if (page.status !== 'ready')
    throw new Error(`Fixture must be a full page: ${page.status}`)
  return page
}

// ── Named scenarios ───────────────────────────────────────────────────────────────────
const HAMPTON_REVIEWS = Array.from({ length: 132 }, (_, index) => syntheticReview(index))
const HAMPTON: Scenario = { reviews: HAMPTON_REVIEWS }
export const CHECK_IN_INPUT = scenarioInput(HAMPTON)
export const HAMPTON_READ = fullPageOf(CHECK_IN_INPUT)
export const QUIET_READ = asFull(
  pageOf({
    reviews: Array.from({ length: 132 }, (_, index) => syntheticReview(index, true)),
  }),
)

/** Twelve selected comments are still owed an analysis: the window and comparison wait. */
const WAITING_TAIL: readonly UnassessedRow[] = Array.from({ length: 12 }, (_, index) => ({
  number: 300 + index,
  localDate: addDays('2026-09-10', index),
  rating: 4,
  kind: 'pending',
}))
export const CHECK_IN_PROVISIONAL = asFull(
  pageOf({ ...HAMPTON, unassessed: WAITING_TAIL }),
)
// The window is final; only the 12 months before it still wait for their analysis.
export const CHECK_IN_COMPARISON_PROVISIONAL = asFull(
  pageOf({ ...HAMPTON, comparison: 'pending' }),
)
export const CHECK_IN_NO_SEARCH_INPUT = scenarioInput({
  ...HAMPTON,
  inboxSearch: 'denied',
})
export const CHECK_IN_NO_SEARCH = fullPageOf(CHECK_IN_NO_SEARCH_INPUT)

export const CHECK_IN_STEADY = asFull(
  pageOf({ reviews: HAMPTON_REVIEWS.map((r) => ({ ...r, rating: 4 })) }),
)
export const CHECK_IN_SLIPPING = asFull(
  pageOf({
    reviews: HAMPTON_REVIEWS.map((r) => ({
      ...r,
      rating: r.localDate < '2026-07-04' ? 5 : 2,
    })),
  }),
)
export const CHECK_IN_INSUFFICIENT = asFull(
  pageOf({ reviews: HAMPTON_REVIEWS.slice(0, 25) }),
)
export const CHECK_IN_ORDINARY = asFull(
  pageOf({ reviews: HAMPTON_REVIEWS.map((r) => ({ ...r, urgentReason: null })) }),
)

export const CHECK_IN_RENAMED_INPUT = scenarioInput({
  ...HAMPTON,
  groups: new Map(
    [...GROUPS].map(([id, group]) => [
      id,
      id === fixtureId('a', 1)
        ? {
            ...group,
            displayName:
              'The guest rooms in the east wing — a deliberately long manager label for a phone',
          }
        : group,
    ]),
  ),
})
export const CHECK_IN_RENAMED = fullPageOf(CHECK_IN_RENAMED_INPUT)

// Journey 2: twelve comments in October, one assessed, eleven refused as oversized,
// four star-only ratings. A complete year of twelve comments qualifies patterns.
const OCTOBER = {
  window: '30d',
  startLocalDate: '2026-10-01',
  endLocalDate: '2026-10-30',
} as const
const october = (number: number, kind: UnassessedRow['kind']): UnassessedRow => ({
  number,
  localDate: addDays('2026-10-01', number % 30),
  rating: kind === 'star_only' ? 5 : 3,
  kind,
})
const ONE_ASSESSED: GuestVoiceReview = {
  ...syntheticReview(0),
  reviewId: fixtureId('b', 601),
  analysisSequence: 601,
  localDate: '2026-10-12',
  urgentReason: null,
  mentions: [mention(0, 0)],
}
export const CHECK_IN_ONE_OF_TWELVE_SCENARIO: Scenario = {
  ...OCTOBER,
  comparison: 'not_covered',
  reviews: [ONE_ASSESSED],
  unassessed: [
    ...Array.from({ length: 11 }, (_, index) => october(610 + index, 'unavailable')),
    ...Array.from({ length: 4 }, (_, index) => october(630 + index, 'star_only')),
  ],
}
export const CHECK_IN_ONE_OF_TWELVE = asFull(pageOf(CHECK_IN_ONE_OF_TWELVE_SCENARIO))

/** Twelve comments, none assessed and none owed: final, no spinner, no verdict. */
export const CHECK_IN_ALL_UNAVAILABLE = pageOf({
  ...OCTOBER,
  comparison: 'not_covered',
  reviews: [],
  unassessed: Array.from({ length: 12 }, (_, index) =>
    october(640 + index, 'unavailable'),
  ),
})
/** Twelve comments still owed their first analysis: counts only while the timer runs. */
export const CHECK_IN_WAITING = pageOf({
  ...OCTOBER,
  comparison: 'not_covered',
  reviews: [],
  unassessed: Array.from({ length: 12 }, (_, index) => october(660 + index, 'pending')),
})
/** The same page with its selected breakdown unknown for `reason`; comparison support follows. */
function withUnknownBreakdown(
  page: GuestVoicePageRead,
  reason: 'check_failed' | 'starting',
): GuestVoicePageRead {
  if (page.status !== 'coverage_only')
    throw new Error('Waiting fixture must be counts only')
  const coverage = coverageFrom(
    { ...page.coverage.selected, breakdown: { status: 'unknown', reason } },
    page.coverage.comparison.status === 'covered'
      ? page.coverage.comparison.coverage
      : null,
    page.coverage.annual,
  )
  return reason === 'starting'
    ? {
        contract: page.contract,
        window: page.window,
        inboxSearch: page.inboxSearch,
        allReviewCount: page.allReviewCount,
        latestReviewCount: page.latestReviewCount,
        latestReviews: page.latestReviews,
        status: 'preparing',
        coverage,
      }
    : { ...page, coverage }
}
/** Known comment and rating totals, but the facts check failed: no breakdown is claimed. */
export const CHECK_IN_UNKNOWN_BREAKDOWN = withUnknownBreakdown(
  CHECK_IN_WAITING,
  'check_failed',
)
/** Authorised read with no Review sequence head yet: counts only, four rechecks. */
export const CHECK_IN_PREPARING = withUnknownBreakdown(CHECK_IN_WAITING, 'starting')

// Journey 1: a small property; one assessed comment reports a health concern with no issue.
const SMALL_DAYS = ['2026-09-03', '2026-09-14', '2026-09-28'] as const
export const CHECK_IN_REASON_ONLY_SCENARIO: Scenario = {
  reviews: SMALL_DAYS.map((localDate, index) => ({
    ...syntheticReview(index),
    reviewId: fixtureId('b', 701 + index),
    analysisSequence: 701 + index,
    localDate,
    rating: index === 0 ? 1 : 4,
    urgentReason: index === 0 ? 'health' : null,
    mentions: index === 0 ? [] : [mention(4, 0)],
  })),
  unassessed: [october(720, 'star_only')].map((row) => ({
    ...row,
    localDate: '2026-09-20',
  })),
}
export const CHECK_IN_REASON_ONLY = pageOf(CHECK_IN_REASON_ONLY_SCENARIO)

// A small property with six assessed comments, and the same with one health report.
const SMALL_SCENARIO = (concern: boolean): Scenario => ({
  reviews: HAMPTON_REVIEWS.slice(0, 6).map((r, index) => ({
    ...r,
    urgentReason: concern && index === 0 ? 'health' : null,
  })),
})
export const CHECK_IN_SMALL_CONCERN = pageOf(SMALL_SCENARIO(true))
export const CHECK_IN_SMALL = pageOf(SMALL_SCENARIO(false))

// Eleven serious groups: ten on the first view, the eleventh (two reports) behind "Show more".
export const CHECK_IN_ELEVEN_GROUPS_SCENARIO: Scenario = {
  reviews: [
    ...HAMPTON_REVIEWS.map((r) => ({ ...r, urgentReason: null })),
    ...Array.from({ length: 12 }, (_, index): GuestVoiceReview => {
      const issue = Math.min(index, 10)
      return {
        ...syntheticReview(index),
        reviewId: fixtureId('b', 801 + index),
        analysisSequence: 801 + index,
        localDate: addDays('2026-08-01', index),
        rating: 1,
        urgentReason: 'safety',
        mentions: [mention(issue, 0, 'negative')],
      }
    }),
  ],
}
export const CHECK_IN_ELEVEN_GROUPS = asFull(pageOf(CHECK_IN_ELEVEN_GROUPS_SCENARIO))

// Six reviews mention communication only neutrally, beside a negative topic.
export const CHECK_IN_NEUTRAL_TOPIC = asFull(
  pageOf({
    reviews: HAMPTON_REVIEWS.map((r, index) =>
      index >= 60 && index < 66
        ? { ...r, mentions: [...r.mentions, mention(9, r.mentions.length, 'neutral')] }
        : index === 40
          ? { ...r, mentions: r.mentions.filter((m) => m.topic !== 'communication') }
          : r,
    ),
  }),
)

// Two automatic "Room" complaints whose ids share their last eight characters, and a
// manager's rename of a third group with the same object.
const TWIN_ROOM_IDS = [
  'a1000000-0000-4000-8000-00000000ab12',
  'a2000000-0000-4000-8000-00000000ab12',
] as const
const RENAMED_ROOM_ID = 'a3000000-0000-4000-8000-00000000ab12'
export const CHECK_IN_COLLIDING_TITLES_SCENARIO: Scenario = {
  groups: new Map([
    ...GROUPS,
    ...TWIN_ROOM_IDS.map(
      (id) =>
        [
          id,
          {
            id,
            topic: 'cleanliness',
            canonicalThing: 'room',
            displayName: null,
            hidden: false,
          },
        ] as const,
    ),
    [
      RENAMED_ROOM_ID,
      {
        id: RENAMED_ROOM_ID,
        topic: 'cleanliness',
        canonicalThing: 'room',
        displayName: 'Room',
        hidden: false,
      },
    ] as const,
  ]),
  reviews: HAMPTON_REVIEWS.map((r, index) => {
    const twin = index >= 31 && index < 37 ? TWIN_ROOM_IDS[index % 2] : null
    const renamed = index >= 37 && index < 40 ? RENAMED_ROOM_ID : null
    const id = twin ?? renamed
    return id === null
      ? r
      : {
          ...r,
          mentions: [
            ...r.mentions,
            { ...mention(0, r.mentions.length), issueGroupId: id },
          ],
        }
  }),
}
export const CHECK_IN_COLLIDING_TITLES = asFull(
  pageOf(CHECK_IN_COLLIDING_TITLES_SCENARIO),
)
export const COLLIDING_ROOM_IDS = {
  twins: TWIN_ROOM_IDS,
  renamed: RENAMED_ROOM_ID,
} as const

// ── Details ───────────────────────────────────────────────────────────────────────────
export type DetailExamples = 'some' | 'none'

/**
 * A production-built detail for `target` with the same input as its page, its examples
 * resolved as permitted Inbox links (or none), and the search scope withheld when the
 * reader may not search. `not_found` when the target is not part of this read.
 */
/** The read's selected window, classified, as the period builder hands it to a detail. */
function detailPeriod(input: ScenarioInput): GuestVoiceDetailPeriod {
  const { startLocalDate, endLocalDate } = input.build
  const inside = input.classified.filter(
    (row) => row.localDate >= startLocalDate && row.localDate <= endLocalDate,
  )
  return {
    build: input.build,
    coverage: input.coverage,
    selected: {
      coverage: input.coverage.selected,
      analysed: input.build.current,
      reviews: inside.map((row) => ({
        reviewId: row.reviewId,
        localDate: row.localDate,
        classification: { kind: row.kind },
      })),
      months: calendarMonths({ startLocalDate, endLocalDate }).map((month) => ({
        ...month,
        coverage: periodOf(input.classified, month.startLocalDate, month.endLocalDate),
      })),
    },
    history: null,
  }
}

export function checkInDetail(
  target: GuestVoiceDetailTarget,
  input: ScenarioInput = CHECK_IN_INPUT,
  examples: DetailExamples = 'some',
): GuestVoiceDetailResult {
  const draft = buildGuestVoiceDetail({
    period: detailPeriod(input),
    target,
    inboxSearch: input.inboxSearch,
    source: { sourceEpoch: 1, timezone: 'America/New_York' },
  })
  if (draft === null) return { contract: GUEST_VOICE_CONTRACT, status: 'not_found' }
  // A topic has no individual examples. Model the server's permitted link to all its reviews.
  if (draft.read.drawer.kind === 'topic' && input.inboxSearch === 'permitted') {
    return {
      ...draft.read,
      drawer: {
        ...draft.read.drawer,
        reviewSet: { range: input.window, revision: 'a'.repeat(64) },
      },
    }
  }
  const resolved = examples === 'some' ? permitted(draft.examples) : NO_EXAMPLES
  return withDetailExamples(draft, resolved, input.inboxSearch)
}
