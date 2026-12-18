// The periods a Guest voice read is drawn over. The Monday email keeps `guestVoicePeriod`
// and `buildGuestVoicePeriod`: one window, the year before it, and a seven-day shift for
// last week's page. The interactive page and its details use `interactiveWindows` and
// `buildInteractiveGuestVoicePeriod`, which classify every current review once and carry
// the selected dates, the year before them and the issue history apart.
import { addDays } from './local-date.contracts'
import type {
  GuestVoiceFactsCandidate,
  GuestVoiceFactsRead,
  GuestVoiceInteractiveFactsRead,
} from './ai-guest-voice-facts.port.server'
import type { GuestVoiceBuildInput } from '../application/read-models/guest-voice-v2-build'
import { ratingCountsOf } from '../application/aspect-review-evidence'
import {
  calendarMonths,
  twelveMonthStart,
  type CalendarMonth,
} from '../application/read-models/guest-voice-v2-recency'
import {
  coverageByMonth,
  guestVoiceCoverage,
  isSettled,
  type ClassifiedReview,
  type CoverageUnknownReason,
  type GuestVoiceCoverage,
  type PeriodCoverage,
} from '../domain/guest-voice-coverage'
import type { GuestVoiceReview } from './guest-voice-v2-facts.contracts'
import {
  interactiveFactsCandidates,
  joinInteractive,
  joinWindows,
  type ClassifiedPeriod,
  type InteractiveFactsSource,
  type InteractiveJoinFacts,
  type Period,
} from './guest-voice-v2-join.server'
import {
  BASELINE_DAYS,
  type PopulationChoice,
  type SelectedPopulation,
} from './guest-voice-v2-population.server'

/** The page and the Monday comparison use the same window and preceding year. */
export function guestVoicePeriod(
  choice: PopulationChoice,
  endLocalDate: string,
  daysBack = 0,
): Readonly<{ window: Period; before: Period | null }> {
  const window = {
    startLocalDate: addDays(choice.startLocalDate, -daysBack),
    endLocalDate: addDays(endLocalDate, -daysBack),
  }
  return {
    window,
    before: choice.hasBaseline
      ? {
          startLocalDate: addDays(window.startLocalDate, -BASELINE_DAYS),
          endLocalDate: addDays(window.startLocalDate, -1),
        }
      : null,
  }
}

export function buildGuestVoicePeriod(
  propertyId: string,
  choice: PopulationChoice,
  facts: GuestVoiceFactsRead,
  period: ReturnType<typeof guestVoicePeriod>,
): GuestVoiceBuildInput {
  const joined = joinWindows({ ...period, population: choice.reviews, facts })
  return {
    propertyId,
    window: choice.window,
    ...period.window,
    windowProvisional: joined.windowProvisional,
    comparisonProvisional: joined.comparisonProvisional,
    population: joined.now.population,
    currentPopulation: joined.now.currentPopulation,
    groups: new Map(facts.groups.map((group) => [group.id, group])),
    current: joined.now.analysed,
    baseline: joined.earlier?.analysed ?? [],
  }
}

/** Twelve calendar months when the read holds them, otherwise the selected window. */
export type HistorySpan = 'twelve_months' | 'window_only'
export type HistoryWindow = Period & Readonly<{ span: HistorySpan }>

/** The dates of one interactive read. */
export type InteractiveWindows = Readonly<{
  /** The dates the page counts. */
  selected: Period
  /** The 365 days before them, only when Review's read holds all of them. */
  comparison: Period | null
  /** An issue's monthly history; null when the read does not ask for it. */
  history: HistoryWindow | null
  /** What the facts read covers: from the earliest of the above to the selected end. */
  facts: Period
}>

function historyWindow(population: SelectedPopulation): HistoryWindow {
  const first = twelveMonthStart(population.selected.endLocalDate)
  return population.coveredStartLocalDate <= first
    ? {
        startLocalDate: first,
        endLocalDate: population.selected.endLocalDate,
        span: 'twelve_months',
      }
    : { ...population.selected, span: 'window_only' }
}

function joinedPeriods(windows: InteractiveWindows): readonly Period[] {
  return [windows.selected, windows.comparison, windows.history].flatMap((period) =>
    period === null ? [] : [period],
  )
}

export function interactiveWindows(
  population: SelectedPopulation,
  options: Readonly<{ withHistory?: boolean }> = {},
): InteractiveWindows {
  const { selected, comparison } = population
  const history = options.withHistory === true ? historyWindow(population) : null
  const startLocalDate = [comparison, history].reduce(
    (earliest, period) =>
      period !== null && period.startLocalDate < earliest
        ? period.startLocalDate
        : earliest,
    selected.startLocalDate,
  )
  return {
    selected,
    comparison,
    history,
    facts: { startLocalDate, endLocalDate: selected.endLocalDate },
  }
}

/** What the interactive facts read is asked for: its dates and every joined comment. */
export type InteractiveFactsRequest = Readonly<{
  period: Period
  candidates: readonly GuestVoiceFactsCandidate[]
}>

export function interactiveFactsRequest(
  population: SelectedPopulation,
  windows: InteractiveWindows,
): InteractiveFactsRequest {
  return {
    period: windows.facts,
    candidates: interactiveFactsCandidates(population.reviews, joinedPeriods(windows)),
  }
}

type ReadableFacts = Extract<GuestVoiceInteractiveFactsRead, { status: 'readable' }>

/**
 * The analysis side as the period builder takes it: a readable facts read as it stands,
 * or why the analysis cannot be counted (`starting` while the Review head or the
 * aggregate is missing, `check_failed` when the facts read failed).
 */
export type InteractivePeriodFacts =
  | (InteractiveJoinFacts & Pick<ReadableFacts, 'status' | 'groups'>)
  | Readonly<{ status: 'unreadable'; reason: CoverageUnknownReason }>

export type CoveredMonth = CalendarMonth & Readonly<{ coverage: PeriodCoverage }>

/** One joined window: what was assessed in it, and each review and month classified. */
export type ClassifiedWindow = Readonly<{
  coverage: PeriodCoverage
  /** Reviews with a matching ready v3 analysis, each once: what a month's support counts. */
  analysed: readonly GuestVoiceReview[]
  /** Every live review of the window, classified once (those with only stars included). */
  reviews: readonly ClassifiedReview[]
  /** Calendar months clipped to the window, each with its live comments and breakdown. */
  months: readonly CoveredMonth[]
}>

export type ClassifiedHistory = ClassifiedWindow & Readonly<{ span: HistorySpan }>

/** One interactive read's periods: shared by the page, its details and its copy. */
export type GuestVoiceInteractivePeriod = Readonly<{
  windows: InteractiveWindows
  coverage: GuestVoiceCoverage
  /**
   * The builder's input for the selected dates: `current` holds the assessed comments,
   * `baseline` those of the comparison year (none unless Review's read covered it).
   * Figures are provisional until the selected period settles, and no change is
   * claimed unless the coverage supports a comparison.
   */
  build: GuestVoiceBuildInput
  selected: ClassifiedWindow
  history: ClassifiedHistory | null
}>

function classifiedWindow(period: Period, joined: ClassifiedPeriod): ClassifiedWindow {
  return {
    coverage: joined.coverage,
    analysed: joined.analysed,
    reviews: joined.reviews,
    months: coverageByMonth(joined.reviews, calendarMonths(period)),
  }
}

function sourceOf(facts: InteractivePeriodFacts): InteractiveFactsSource {
  return facts.status === 'readable' ? { status: 'readable', facts } : facts
}

/** Classify every review of the read once, then split it into its periods. */
export function buildInteractiveGuestVoicePeriod(
  input: Readonly<{
    propertyId: string
    population: SelectedPopulation
    windows: InteractiveWindows
    facts: InteractivePeriodFacts
  }>,
): GuestVoiceInteractivePeriod {
  const { population, windows, facts } = input
  const join = joinInteractive(population.reviews, sourceOf(facts))
  const selected = join(windows.selected)
  const comparison = windows.comparison === null ? null : join(windows.comparison)
  const coverage = guestVoiceCoverage({
    selected: selected.coverage,
    comparison: comparison?.coverage ?? null,
    annual: population.annual,
  })
  const history = windows.history
  return {
    windows,
    coverage,
    build: {
      propertyId: input.propertyId,
      window: population.window,
      ...windows.selected,
      windowProvisional: !isSettled(coverage.selected),
      comparisonProvisional: coverage.comparisonSupport.status !== 'supported',
      population: {
        stars: ratingCountsOf(selected.currentPopulation),
        textReviews: coverage.selected.textReviewCount,
      },
      currentPopulation: selected.currentPopulation,
      groups: new Map(
        (facts.status === 'readable' ? facts.groups : []).map((group) => [
          group.id,
          group,
        ]),
      ),
      current: selected.analysed,
      baseline: comparison?.analysed ?? [],
    },
    selected: classifiedWindow(windows.selected, selected),
    history:
      history === null
        ? null
        : { ...classifiedWindow(history, join(history)), span: history.span },
  }
}

/**
 * Proved counts while the analysis cannot be read: every comment unknown for `reason`,
 * nothing assessed and no issues. An empty selection still has a known, empty breakdown.
 */
export function buildCountsOnlyGuestVoicePeriod(
  input: Readonly<{
    propertyId: string
    population: SelectedPopulation
    windows: InteractiveWindows
    reason: CoverageUnknownReason
  }>,
): GuestVoiceInteractivePeriod {
  return buildInteractiveGuestVoicePeriod({
    propertyId: input.propertyId,
    population: input.population,
    windows: input.windows,
    facts: { status: 'unreadable', reason: input.reason },
  })
}
