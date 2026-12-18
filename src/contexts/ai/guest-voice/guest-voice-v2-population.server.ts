// Which reviews a Guest voice 2.0 read counts, and over which window: Review's own count
// of the Property's reviews (those with only stars included), read once for the window
// and the 12 months before it, with the same fallbacks the v2 insights read has when a
// Property has more reviews than one read can hold.
//
// The Monday email keeps `choosePopulation`. The interactive page and its details use
// `selectInteractivePopulation`, which keeps three local windows apart (the selection,
// the year that decides pattern eligibility and the year before the selection that a
// change is measured against) and says why it could not choose.
import type {
  AiReviewSourcePort,
  AiTrendPopulationRequest,
  AiTrendPopulationResult,
  AiTrendPopulationReview,
} from '#/contexts/reputation/public-api'
import { annualEligibility, type AnnualEligibility } from '../domain/guest-voice-coverage'
import { chooseEvidenceWindow } from '../domain/guest-voice-statistics'
import { addDays } from './local-date.contracts'
import type { Window } from './contracts'

const WINDOW_DAYS: Readonly<Record<Window, number>> = {
  '30d': 30,
  '90d': 90,
  '180d': 180,
  '365d': 365,
}

/** The 12 months a change is measured against, which end the day before the window starts. */
export const BASELINE_DAYS = 365

/** The most reviews one population read may hold; a full result is strictly smaller. */
export const POPULATION_QUERY_LIMIT = 10_001

export type PopulationScope = Omit<
  AiTrendPopulationRequest,
  'startLocalDate' | 'detectEvidenceBeforeStart'
>

export const GUEST_VOICE_RANGES = ['auto', '30d', '90d', '180d', '365d'] as const
export type PopulationRange = (typeof GUEST_VOICE_RANGES)[number]

export type PopulationChoice = Readonly<{
  window: Window
  startLocalDate: string
  coveredStartLocalDate: string
  /** Every review from (at least) the window's start to its end. */
  reviews: readonly AiTrendPopulationReview[]
  /** Whether `reviews` also holds the 12 months before the window. */
  hasBaseline: boolean
  /** Whether the last 12 months hold enough reviews with text to spot patterns. */
  enough: boolean
}>

type PopulationReader = Pick<AiReviewSourcePort, 'readTrendPopulation'>

export function windowStart(endLocalDate: string, window: Window): string {
  return addDays(endLocalDate, -(WINDOW_DAYS[window] - 1))
}

function read(
  reader: PopulationReader,
  scope: PopulationScope,
  startLocalDate: string,
): Promise<AiTrendPopulationResult> {
  return reader.readTrendPopulation({
    ...scope,
    startLocalDate,
    detectEvidenceBeforeStart: false,
  })
}

export function textReviewsSince(
  reviews: readonly AiTrendPopulationReview[],
  since: string,
): number {
  return reviews.filter((review) => review.hasText && review.localDate >= since).length
}

/** The shortest window that holds enough reviews with text, from the last 12 months. */
function chooseFrom(reviews: readonly AiTrendPopulationReview[], endLocalDate: string) {
  const since = (window: Window) => windowStart(endLocalDate, window)
  return chooseEvidenceWindow({
    '30d': textReviewsSince(reviews, since('30d')),
    '90d': textReviewsSince(reviews, since('90d')),
    '180d': textReviewsSince(reviews, since('180d')),
    '365d': textReviewsSince(reviews, since('365d')),
  })
}

async function chooseAutomatically(
  reader: PopulationReader,
  scope: PopulationScope,
): Promise<PopulationChoice | null> {
  const end = scope.endLocalDate
  const full = await read(reader, scope, addDays(end, -(2 * BASELINE_DAYS - 1)))
  if (full.status === 'complete') {
    const choice = chooseFrom(full.reviews, end)
    return {
      window: choice.window,
      startLocalDate: windowStart(end, choice.window),
      reviews: full.reviews,
      coveredStartLocalDate: addDays(end, -(2 * BASELINE_DAYS - 1)),
      hasBaseline: true,
      enough: choice.enough,
    }
  }
  if (full.status !== 'limit_exceeded') return null

  // Too many reviews to read two years: read the last twelve months and claim no change.
  const year = await read(reader, scope, windowStart(end, '365d'))
  if (year.status === 'complete') {
    const choice = chooseFrom(year.reviews, end)
    return {
      window: choice.window,
      startLocalDate: windowStart(end, choice.window),
      coveredStartLocalDate: windowStart(end, '365d'),
      reviews: year.reviews,
      hasBaseline: false,
      enough: choice.enough,
    }
  }
  if (year.status !== 'limit_exceeded') return null

  // A year too full to read holds more than enough in any window: the 90 days the page
  // had before the choice was automatic.
  const quarter = await read(reader, scope, windowStart(end, '90d'))
  if (quarter.status !== 'complete') return null
  return {
    window: '90d',
    startLocalDate: windowStart(end, '90d'),
    coveredStartLocalDate: windowStart(end, '90d'),
    reviews: quarter.reviews,
    hasBaseline: false,
    enough: true,
  }
}

async function chooseExplicitly(
  reader: PopulationReader,
  scope: PopulationScope,
  window: Window,
): Promise<PopulationChoice | null> {
  const end = scope.endLocalDate
  const start = windowStart(end, window)
  const full = await read(reader, scope, addDays(start, -BASELINE_DAYS))
  if (full.status === 'complete') {
    return {
      window,
      startLocalDate: start,
      coveredStartLocalDate: addDays(start, -BASELINE_DAYS),
      reviews: full.reviews,
      hasBaseline: true,
      enough: chooseFrom(full.reviews, end).enough,
    }
  }
  if (full.status !== 'limit_exceeded') return null
  const only = await read(reader, scope, start)
  if (only.status !== 'complete') return null
  // Star-only volume cannot prove pattern eligibility. If this bounded window
  // is small, ask the bounded year rather than reporting its count as a year.
  if (textReviewsSince(only.reviews, start) < 10) {
    const year = await read(reader, scope, windowStart(end, '365d'))
    if (year.status !== 'complete') return null
    return {
      window,
      startLocalDate: start,
      coveredStartLocalDate: windowStart(end, '365d'),
      reviews: year.reviews,
      hasBaseline: false,
      enough: chooseFrom(year.reviews, end).enough,
    }
  }
  return {
    window,
    startLocalDate: start,
    coveredStartLocalDate: start,
    reviews: only.reviews,
    hasBaseline: false,
    enough: true,
  }
}

/**
 * The window the page is drawn over and the reviews Review counts in and before it.
 * Null when Review cannot answer (the read is refused, or even the window alone is
 * too full to read): the page is then "preparing", never a zero.
 */
export function choosePopulation(
  reader: PopulationReader,
  scope: PopulationScope,
  range: PopulationRange,
): Promise<PopulationChoice | null> {
  return range === 'auto'
    ? chooseAutomatically(reader, scope)
    : chooseExplicitly(reader, scope, range)
}

/** Inclusive Property-local dates. */
export type PopulationPeriod = Readonly<{ startLocalDate: string; endLocalDate: string }>

/** The interactive selection, drawn from one complete Review snapshot. */
export type SelectedPopulation = Readonly<{
  status: 'selected'
  window: Window
  /** The dates the page counts. */
  selected: PopulationPeriod
  /** The 365 days ending on the selected day, which decide pattern eligibility. */
  eligibilityYear: PopulationPeriod
  /** The 365 days before the selection, only when the snapshot holds all of them. */
  comparison: PopulationPeriod | null
  annual: AnnualEligibility
  /** Every review Review counts from this day to the end, in one read. */
  coveredStartLocalDate: string
  reviews: readonly AiTrendPopulationReview[]
}>

/**
 * Why no selection exists: Review refused a read it needed (`source_unavailable`), or
 * every window this range may fall back to held more than one read can (`too_many_reviews`).
 */
export type PopulationFailure = 'source_unavailable' | 'too_many_reviews'

export type InteractivePopulation =
  SelectedPopulation | Readonly<{ status: 'unavailable'; reason: PopulationFailure }>

type Snapshot = Readonly<{
  coveredStartLocalDate: string
  reviews: readonly AiTrendPopulationReview[]
}>

type SnapshotRead =
  | Readonly<{ status: 'complete'; snapshot: Snapshot }>
  | Readonly<{ status: 'limit_exceeded' | 'policy_unavailable' }>

async function readSnapshot(
  reader: PopulationReader,
  scope: PopulationScope,
  startLocalDate: string,
): Promise<SnapshotRead> {
  const result = await read(reader, scope, startLocalDate)
  if (result.status !== 'complete') return { status: result.status }
  return {
    status: 'complete',
    snapshot: { coveredStartLocalDate: startLocalDate, reviews: result.reviews },
  }
}

function failure(status: 'limit_exceeded' | 'policy_unavailable'): InteractivePopulation {
  return {
    status: 'unavailable',
    reason: status === 'limit_exceeded' ? 'too_many_reviews' : 'source_unavailable',
  }
}

/** The three windows of a selection, each claimed only as far as the snapshot holds it. */
function selectFrom(
  snapshot: Snapshot,
  window: Window,
  endLocalDate: string,
): SelectedPopulation {
  const startLocalDate = windowStart(endLocalDate, window)
  const yearStart = windowStart(endLocalDate, '365d')
  const comparisonStart = addDays(startLocalDate, -BASELINE_DAYS)
  const coversYear = snapshot.coveredStartLocalDate <= yearStart
  return {
    status: 'selected',
    window,
    selected: { startLocalDate, endLocalDate },
    eligibilityYear: { startLocalDate: yearStart, endLocalDate },
    comparison:
      snapshot.coveredStartLocalDate <= comparisonStart
        ? { startLocalDate: comparisonStart, endLocalDate: addDays(startLocalDate, -1) }
        : null,
    annual: annualEligibility({
      commentsRead: textReviewsSince(
        snapshot.reviews,
        coversYear ? yearStart : snapshot.coveredStartLocalDate,
      ),
      coversYear,
    }),
    coveredStartLocalDate: snapshot.coveredStartLocalDate,
    reviews: snapshot.reviews,
  }
}

/** Two years, then the eligibility year, then 90 days; each only when the last overflowed. */
async function selectAutomatically(
  reader: PopulationReader,
  scope: PopulationScope,
): Promise<InteractivePopulation> {
  const end = scope.endLocalDate
  for (const start of [
    addDays(end, -(2 * BASELINE_DAYS - 1)),
    windowStart(end, '365d'),
  ]) {
    const result = await readSnapshot(reader, scope, start)
    if (result.status === 'complete') {
      const { window } = chooseFrom(result.snapshot.reviews, end)
      return selectFrom(result.snapshot, window, end)
    }
    if (result.status !== 'limit_exceeded') return failure(result.status)
  }
  const quarter = await readSnapshot(reader, scope, windowStart(end, '90d'))
  return quarter.status === 'complete'
    ? selectFrom(quarter.snapshot, '90d', end)
    : failure(quarter.status)
}

/**
 * The selection with its comparison year, then the exact selection. A selection that
 * proves fewer than ten comments asks the bounded year; if that year cannot be read,
 * the selection stands and eligibility stays unknown rather than counted.
 */
async function selectExplicitly(
  reader: PopulationReader,
  scope: PopulationScope,
  window: Window,
): Promise<InteractivePopulation> {
  const end = scope.endLocalDate
  const start = windowStart(end, window)
  const full = await readSnapshot(reader, scope, addDays(start, -BASELINE_DAYS))
  if (full.status === 'complete') return selectFrom(full.snapshot, window, end)
  if (full.status !== 'limit_exceeded') return failure(full.status)
  const only = await readSnapshot(reader, scope, start)
  if (only.status !== 'complete') return failure(only.status)
  const selection = selectFrom(only.snapshot, window, end)
  if (selection.annual.status !== 'unknown') return selection
  const year = await readSnapshot(reader, scope, windowStart(end, '365d'))
  return year.status === 'complete' ? selectFrom(year.snapshot, window, end) : selection
}

/**
 * The interactive selection: one complete snapshot that covers the selected dates,
 * never two spliced together, or why none could be read. An explicit range stays
 * explicit; `auto` still seeks 60 comments. Star-only reviews fill the row limit but
 * never qualify a pattern.
 */
export function selectInteractivePopulation(
  reader: PopulationReader,
  scope: PopulationScope,
  range: PopulationRange,
): Promise<InteractivePopulation> {
  return range === 'auto'
    ? selectAutomatically(reader, scope)
    : selectExplicitly(reader, scope, range)
}
