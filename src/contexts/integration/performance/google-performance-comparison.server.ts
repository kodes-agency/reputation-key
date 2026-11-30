// The V2 Google page report (ADR 0050 §10, amended 2026-12-01): the chosen
// period beside what it is compared with, composed in request memory from one
// Google read (the period before, the month before) or two (last year). The
// windows come from `domain/google-performance-period.ts` and every change from
// `domain/google-performance-change.ts`; nothing here is stored, logged or
// cached (ADR 0050 §3).
import {
  GOOGLE_PERFORMANCE_CATALOG_VERSION,
  type GoogleDailyMetric,
  type GooglePerformanceSourceReport,
} from '../provider/contracts'
import {
  GOOGLE_PERFORMANCE_METRIC_KEYS,
  type GooglePerformanceComparisonV2,
  type GooglePerformanceDailyV2,
  type GooglePerformanceErrorFields,
  type GooglePerformanceMetricKey,
  type GooglePerformanceSourceHealth,
  type PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import type {
  GooglePerformanceCompare,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type { ProviderContentLeaseDto } from '#/shared/domain/provider-content-lease'
import { daysBetween } from '#/shared/domain/local-days'
import {
  confirmedLocalYesterday,
  googlePerformanceWindowDates,
  planGooglePerformancePeriod,
  type GooglePerformancePeriodPlan,
  type LocalDateWindow,
} from '../domain/google-performance-period'
import {
  googlePerformanceComparisonStatus,
  googlePerformanceMetricFigures,
  googlePerformanceReturnedDays,
  type GooglePerformanceDailyValues,
} from '../domain/google-performance-change'

export type MetricPointIndex = ReadonlyMap<GoogleDailyMetric, ReadonlyMap<string, number>>

/** The four impression counters; a day is complete when Google sent all four. */
// fallow-ignore-next-line unused-export
export const CORE_IMPRESSION_METRICS: readonly GoogleDailyMetric[] = Object.freeze([
  'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
  'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
  'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
])

/**
 * The Google counters behind each page metric; a derived day is the sum of a
 * day on which every one of them was returned. `messages` is the
 * catalogue's message counter, `MESSAGING_CLICKS` (ADR 0050 §7), shown as
 * "Taps on Message".
 */
const METRIC_SOURCES = Object.freeze({
  views: CORE_IMPRESSION_METRICS,
  views_search: [
    'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
    'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
  ],
  views_maps: ['BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS'],
  views_phone: ['BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS'],
  views_computer: [
    'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
    'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
  ],
  search_phone: ['BUSINESS_IMPRESSIONS_MOBILE_SEARCH'],
  search_computer: ['BUSINESS_IMPRESSIONS_DESKTOP_SEARCH'],
  maps_phone: ['BUSINESS_IMPRESSIONS_MOBILE_MAPS'],
  maps_computer: ['BUSINESS_IMPRESSIONS_DESKTOP_MAPS'],
  website: ['WEBSITE_CLICKS'],
  calls: ['CALL_CLICKS'],
  directions: ['BUSINESS_DIRECTION_REQUESTS'],
  messages: ['MESSAGING_CLICKS'],
  bookings: ['BUSINESS_BOOKINGS'],
  menu: ['BUSINESS_FOOD_MENU_CLICKS'],
} as const satisfies Record<GooglePerformanceMetricKey, readonly GoogleDailyMetric[]>)

/**
 * A read whose dates are not the planned ones: the period moved (a local
 * midnight passed during the read) or the source answered other dates.
 */
export class GooglePerformanceReportError extends Error {
  readonly code = 'stale_source' as const

  constructor() {
    super('Google Performance source range no longer matches the requested period')
    this.name = 'GooglePerformanceReportError'
  }
}

/** What the second (last year) read brought back. */
export type GooglePerformanceComparisonRead =
  | Readonly<{ outcome: 'returned'; source: GooglePerformanceSourceReport }>
  | Readonly<{ outcome: 'failed'; failure: GooglePerformanceErrorFields }>

// fallow-ignore-next-line unused-export
export function indexGooglePerformanceSource(
  source: GooglePerformanceSourceReport,
): MetricPointIndex {
  return new Map(
    source.series.map((series) => [
      series.metric,
      new Map(series.points.map((point) => [point.localDate, point.value])),
    ]),
  )
}

// fallow-ignore-next-line unused-export
export function pointsForMetric(
  index: MetricPointIndex,
  metric: GoogleDailyMetric,
  dates: readonly string[],
): ReadonlyMap<string, number> {
  const source = index.get(metric)
  if (!source) return new Map()
  const points = new Map<string, number>()
  for (const date of dates) {
    const value = source.get(date)
    if (value !== undefined) points.set(date, value)
  }
  return points
}

/** Days on which every metric was returned, summed; none when a metric's series is missing. */
// fallow-ignore-next-line unused-export
export function pointsForDerivedMetric(
  index: MetricPointIndex,
  metrics: readonly GoogleDailyMetric[],
  dates: readonly string[],
): ReadonlyMap<string, number> {
  const sources = metrics.map((metric) => index.get(metric))
  if (sources.some((source) => !source)) return new Map()
  const points = new Map<string, number>()
  for (const date of dates) {
    let total = 0
    let complete = true
    for (const source of sources) {
      const value = source!.get(date)
      if (value === undefined) {
        complete = false
        break
      }
      total += value
    }
    if (complete) points.set(date, total)
  }
  return points
}

function latestDate(dates: Iterable<string>): string | null {
  let latest: string | null = null
  for (const date of dates) {
    if (latest === null || date > latest) latest = date
  }
  return latest
}

function sameCoverage(
  index: MetricPointIndex,
  metrics: readonly GoogleDailyMetric[],
  dates: readonly string[],
): boolean {
  const expected = metrics[0] ? pointsForMetric(index, metrics[0], dates) : new Map()
  for (const metric of metrics.slice(1)) {
    const candidate = pointsForMetric(index, metric, dates)
    if (candidate.size !== expected.size) return false
    for (const date of expected.keys()) {
      if (!candidate.has(date)) return false
    }
  }
  return metrics.every((metric) => index.has(metric))
}

/** How current Google's figures for the current window are. */
// fallow-ignore-next-line unused-export
export function googlePerformanceSourceHealth(
  index: MetricPointIndex,
  currentDates: readonly string[],
  completeCore: ReadonlyMap<string, number>,
): GooglePerformanceSourceHealth {
  const requestedDates = new Set(currentDates)
  const returnedDates = new Set<string>()
  for (const points of index.values()) {
    for (const date of points.keys()) {
      if (requestedDates.has(date)) returnedDates.add(date)
    }
  }
  const latestReturnedDataLocalDate = latestDate(returnedDates)
  const latestCompleteCoreLocalDate = latestDate(completeCore.keys())
  const currentEnd = currentDates.at(-1)!
  if (latestReturnedDataLocalDate === null) {
    return Object.freeze({
      state: 'no_data',
      providerCheckedThroughLocalDate: currentEnd,
      latestReturnedDataLocalDate: null,
      latestCompleteCoreLocalDate: null,
      dataLagDays: null,
    })
  }
  if (latestCompleteCoreLocalDate === null) {
    return Object.freeze({
      state: 'partial',
      providerCheckedThroughLocalDate: currentEnd,
      latestReturnedDataLocalDate,
      latestCompleteCoreLocalDate: null,
      dataLagDays: null,
    })
  }
  const completeDates = [...completeCore.keys()].sort()
  const contiguousPrefix = completeDates.every(
    (date, index) => date === currentDates[index],
  )
  const consistentCoverage = sameCoverage(index, CORE_IMPRESSION_METRICS, currentDates)
  const dataLagDays = daysBetween(latestCompleteCoreLocalDate, currentEnd)
  const state =
    !consistentCoverage || !contiguousPrefix
      ? 'partial'
      : dataLagDays <= 3
        ? 'ready'
        : dataLagDays <= 7
          ? 'delayed'
          : 'stale'
  return Object.freeze({
    state,
    providerCheckedThroughLocalDate: currentEnd,
    latestReturnedDataLocalDate,
    latestCompleteCoreLocalDate,
    dataLagDays,
  })
}

function dailyValues(
  index: MetricPointIndex,
  key: GooglePerformanceMetricKey,
  dates: readonly string[],
): GooglePerformanceDailyValues {
  const points = pointsForDerivedMetric(index, METRIC_SOURCES[key], dates)
  return Object.freeze(dates.map((date) => points.get(date) ?? null))
}

/**
 * Google answers dates older than its history (about 18 months) and before a
 * young profile's first day with every value zero, so they read as real zeros.
 * A leading run of days on which every metric Google sent is zero is therefore
 * a gap, not a figure (history probe, 2026-11-30): a window's figures start at
 * its first day with any figure, and a window of nothing but zeros has none.
 */
function windowFigures(
  source: GooglePerformanceSourceReport,
  dates: readonly string[],
): MetricPointIndex {
  const index = indexGooglePerformanceSource(source)
  const first = dates.findIndex((date) =>
    [...index.values()].some((points) => (points.get(date) ?? 0) !== 0),
  )
  const kept = first === -1 ? [] : dates.slice(first)
  return new Map(
    [...index.keys()].map((metric) => [metric, pointsForMetric(index, metric, kept)]),
  )
}

function sameRange(
  requested: GooglePerformanceSourceReport['requestedRange'],
  window: LocalDateWindow,
): boolean {
  return (
    requested.startLocalDate === window.startLocalDate &&
    requested.endLocalDate === window.endLocalDate
  )
}

/**
 * The plan at the time of return, and the read that holds the earlier window
 * (none when it was not requested or failed). The reads must be exactly the
 * requests the plan makes.
 */
function planForReads(input: ComposeInput): Readonly<{
  plan: GooglePerformancePeriodPlan
  comparisonSource: GooglePerformanceSourceReport | null
}> {
  const outcome = planGooglePerformancePeriod({
    period: input.period,
    compare: input.compare,
    confirmedThroughLocalDate: confirmedLocalYesterday(input.retrievedAt, input.timezone),
  })
  if (outcome.status !== 'planned') throw new GooglePerformanceReportError()
  const { plan } = outcome
  const { secondary } = plan.requests
  if (!sameRange(input.primary.requestedRange, plan.requests.primary)) {
    throw new GooglePerformanceReportError()
  }
  if ((secondary === null) !== (input.secondary === null)) {
    throw new GooglePerformanceReportError()
  }
  if (secondary === null || input.secondary === null) {
    return {
      plan,
      comparisonSource: plan.comparisonKind === 'none' ? null : input.primary,
    }
  }
  if (input.secondary.outcome === 'failed') return { plan, comparisonSource: null }
  if (!sameRange(input.secondary.source.requestedRange, secondary)) {
    throw new GooglePerformanceReportError()
  }
  return { plan, comparisonSource: input.secondary.source }
}

function comparisonOf(
  plan: GooglePerformancePeriodPlan,
  secondary: GooglePerformanceComparisonRead | null,
  returnedDays: number,
): GooglePerformanceComparisonV2 {
  const failure = secondary?.outcome === 'failed' ? secondary.failure : null
  const status = googlePerformanceComparisonStatus(
    plan.comparisonKind === 'none'
      ? { outcome: 'not_requested' }
      : failure
        ? { outcome: 'failed' }
        : { outcome: 'returned', returnedDays },
  )
  return Object.freeze({
    kind: plan.comparisonKind,
    status,
    returnedDays: status === 'ready' ? returnedDays : 0,
    failure: status === 'failed' ? failure : null,
  })
}

type ComposeInput = Readonly<{
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompare
  timezone: string
  retrievedAt: Date
  contentExpiresAt: Date
  authorizationLease: ProviderContentLeaseDto
  /** The read holding the current window (and the earlier one, unless last year). */
  primary: GooglePerformanceSourceReport
  /** The last-year read; null when the plan makes one request. */
  secondary: GooglePerformanceComparisonRead | null
}>

export function composePropertyGooglePerformanceReportV2(
  input: ComposeInput,
): PropertyGooglePerformanceReportV2 {
  const { plan, comparisonSource } = planForReads(input)
  const currentDates = googlePerformanceWindowDates(plan.current)
  const comparisonDates = googlePerformanceWindowDates(plan.comparison)
  const currentIndex = windowFigures(input.primary, currentDates)
  const comparisonIndex =
    comparisonSource && windowFigures(comparisonSource, comparisonDates)
  const series = GOOGLE_PERFORMANCE_METRIC_KEYS.map((key) => ({
    key,
    current: dailyValues(currentIndex, key, currentDates),
    comparison: comparisonIndex && dailyValues(comparisonIndex, key, comparisonDates),
  }))
  const comparison = comparisonOf(
    plan,
    input.secondary,
    googlePerformanceReturnedDays(
      series.flatMap((entry) => (entry.comparison ? [entry.comparison] : [])),
    ),
  )
  const ready = comparison.status === 'ready'
  const daily: readonly GooglePerformanceDailyV2[] = series.map((entry) =>
    Object.freeze({
      key: entry.key,
      current: entry.current,
      comparison: ready ? entry.comparison : null,
    }),
  )
  const ttlSeconds = Math.max(
    1,
    Math.ceil((input.contentExpiresAt.getTime() - input.retrievedAt.getTime()) / 1_000),
  )
  return Object.freeze({
    contractVersion: 2,
    catalogVersion: GOOGLE_PERFORMANCE_CATALOG_VERSION,
    sourceLabel: 'Google Business Profile',
    retrievedAt: input.retrievedAt.toISOString(),
    contentExpiresAt: input.contentExpiresAt.toISOString(),
    contentTtlSeconds: ttlSeconds,
    authorizationLease: input.authorizationLease,
    period: Object.freeze({
      key: plan.key,
      kind: plan.kind,
      compare: plan.compare,
      monthInProgress: plan.monthInProgress,
      timezone: input.timezone,
      confirmedThroughLocalDate: plan.confirmedThroughLocalDate,
      lookBackStartLocalDate: plan.lookBackStartLocalDate,
      current: plan.current,
      comparison: plan.comparison,
    }),
    comparison,
    sourceHealth: googlePerformanceSourceHealth(
      currentIndex,
      currentDates,
      pointsForDerivedMetric(currentIndex, CORE_IMPRESSION_METRICS, currentDates),
    ),
    metrics: Object.freeze(
      daily.map((entry) =>
        Object.freeze({
          key: entry.key,
          returned: METRIC_SOURCES[entry.key].every((metric) => currentIndex.has(metric)),
          ...googlePerformanceMetricFigures(entry.current, entry.comparison),
        }),
      ),
    ),
    daily: Object.freeze(daily),
  })
}
