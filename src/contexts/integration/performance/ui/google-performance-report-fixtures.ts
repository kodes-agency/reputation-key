// V2 report data for tests and stories: a Property whose figures follow a weekly
// rhythm and grow a little each year, so weekends are busier and last year is
// lower. It is planned and compared through the server's own windows and change
// rule, so a story never shows a change the server could not send.
import { addLocalDays, daysBetween } from '#/shared/domain/local-days'
import {
  googlePerformanceCompareDefault,
  type GooglePerformanceCompareChoice,
  type GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import {
  GOOGLE_PERFORMANCE_CATALOG_VERSION,
  GOOGLE_PERFORMANCE_METRIC_KEYS,
  type GooglePerformanceComparisonV2,
  type GooglePerformanceDailyV2,
  type GooglePerformanceMetricKey,
  type GooglePerformanceMetricV2,
  type GooglePerformanceSourceHealth,
  type PropertyGooglePerformanceReportV2,
  type PropertyGooglePerformanceResultV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import {
  googlePerformanceComparisonStatus,
  googlePerformanceMetricFigures,
  googlePerformanceReturnedDays,
  googlePerformanceWindowDates,
  planGooglePerformancePeriod,
  type GooglePerformancePeriodPlan,
} from '../contracts'

export type GooglePerformanceReportFixtureOptions = Readonly<{
  period?: GooglePerformancePeriod
  /** Defaults to the period's own default comparison; `off` is the Compare switch off. */
  compare?: GooglePerformanceCompareChoice
  confirmedThroughLocalDate?: string
  /** Trailing current days Google has not sent yet. */
  lateDays?: number
  /** Leading comparison days with no figures (Google's history starts mid-window). */
  comparisonGapDays?: number
  /** What the comparison read brought back. */
  comparison?: 'returned' | 'no_figures' | 'failed'
  /** 1 is a busy hotel; 0.02 a quiet Property with single-figure counts. */
  scale?: number
}>

type RawMetric =
  | 'search_phone'
  | 'search_computer'
  | 'maps_phone'
  | 'maps_computer'
  | 'website'
  | 'calls'
  | 'directions'
  | 'messages'

/** A day's figures for the raw counters; bookings and menu are never returned here. */
const RAW_BASE: Readonly<Record<RawMetric, number>> = {
  search_phone: 120,
  search_computer: 45,
  maps_phone: 160,
  maps_computer: 30,
  website: 9,
  calls: 4,
  directions: 11,
  messages: 1,
}

const DERIVED: Readonly<
  Partial<Record<GooglePerformanceMetricKey, readonly RawMetric[]>>
> = {
  views: ['search_phone', 'search_computer', 'maps_phone', 'maps_computer'],
  views_search: ['search_phone', 'search_computer'],
  views_maps: ['maps_phone', 'maps_computer'],
  views_phone: ['search_phone', 'maps_phone'],
  views_computer: ['search_computer', 'maps_computer'],
}

/** Sunday first, as `getUTCDay`. */
const WEEKDAY_FACTOR = [1.25, 0.85, 0.9, 0.95, 1, 1.2, 1.35] as const

const TIMEZONE = 'America/New_York'

function constituents(key: GooglePerformanceMetricKey): readonly RawMetric[] | null {
  const derived = DERIVED[key]
  if (derived) return derived
  return Object.hasOwn(RAW_BASE, key) ? [key as RawMetric] : null
}

function rawValue(metric: RawMetric, localDate: string, scale: number): number {
  const dayNumber = daysBetween('2025-01-01', localDate)
  const weekday = WEEKDAY_FACTOR[new Date(`${localDate}T00:00:00Z`).getUTCDay()] ?? 1
  const growth = 1 + (0.15 * dayNumber) / 365
  const wobble = 1 + (((dayNumber * 37 + metric.length * 11) % 9) - 4) / 40
  return Math.max(0, Math.round(RAW_BASE[metric] * scale * weekday * growth * wobble))
}

function dailyValues(
  key: GooglePerformanceMetricKey,
  dates: readonly string[],
  sent: (offset: number) => boolean,
  scale: number,
): readonly (number | null)[] {
  const parts = constituents(key)
  return dates.map((localDate, offset) =>
    parts && sent(offset)
      ? parts.reduce((total, part) => total + rawValue(part, localDate, scale), 0)
      : null,
  )
}

function plannedFor(
  options: GooglePerformanceReportFixtureOptions,
): GooglePerformancePeriodPlan {
  const period = options.period ?? '28d'
  const outcome = planGooglePerformancePeriod({
    period,
    compare: options.compare ?? googlePerformanceCompareDefault(period),
    confirmedThroughLocalDate: options.confirmedThroughLocalDate ?? '2026-11-29',
  })
  if (outcome.status !== 'planned')
    throw new Error(`Fixture period ${period} is out of range`)
  return outcome.plan
}

function comparisonOf(
  plan: GooglePerformancePeriodPlan,
  read: GooglePerformanceReportFixtureOptions['comparison'],
  returnedDays: number,
): GooglePerformanceComparisonV2 {
  const status = googlePerformanceComparisonStatus(
    plan.comparisonKind === 'off'
      ? { outcome: 'off' }
      : plan.comparisonKind === 'none'
        ? { outcome: 'not_requested' }
        : read === 'failed'
          ? { outcome: 'failed' }
          : {
              outcome: 'returned',
              returnedDays: read === 'no_figures' ? 0 : returnedDays,
            },
  )
  return {
    kind: plan.comparisonKind,
    status,
    returnedDays: status === 'ready' ? returnedDays : 0,
    failure:
      status === 'failed'
        ? { errorCode: 'provider_timeout', retryable: true, retryAfterSeconds: null }
        : null,
  }
}

function sourceHealthOf(
  plan: GooglePerformancePeriodPlan,
  lateDays: number,
): GooglePerformanceSourceHealth {
  const through = plan.confirmedThroughLocalDate
  const latest =
    lateDays < plan.current.dayCount ? addLocalDays(through, -lateDays) : null
  return {
    state:
      latest === null
        ? 'no_data'
        : lateDays <= 3
          ? 'ready'
          : lateDays <= 7
            ? 'delayed'
            : 'stale',
    providerCheckedThroughLocalDate: through,
    latestReturnedDataLocalDate: latest,
    latestCompleteCoreLocalDate: latest,
    dataLagDays: latest === null ? null : lateDays,
  }
}

export function googlePerformanceReportFixture(
  options: GooglePerformanceReportFixtureOptions = {},
): PropertyGooglePerformanceReportV2 {
  const plan = plannedFor(options)
  const scale = options.scale ?? 1
  const lateDays = options.lateDays ?? 0
  const gapDays = options.comparisonGapDays ?? 0
  const currentDates = googlePerformanceWindowDates(plan.current)
  const comparisonDates = plan.comparison
    ? googlePerformanceWindowDates(plan.comparison)
    : []
  const lastSent = plan.current.dayCount - lateDays
  const series = GOOGLE_PERFORMANCE_METRIC_KEYS.map((key) => ({
    key,
    current: dailyValues(key, currentDates, (offset) => offset < lastSent, scale),
    comparison: dailyValues(key, comparisonDates, (offset) => offset >= gapDays, scale),
  }))
  const comparison = comparisonOf(
    plan,
    options.comparison,
    googlePerformanceReturnedDays(series.map((entry) => entry.comparison)),
  )
  const ready = comparison.status === 'ready'
  const daily: readonly GooglePerformanceDailyV2[] = series.map((entry) => ({
    key: entry.key,
    current: entry.current,
    comparison: ready ? entry.comparison : null,
  }))
  const metrics: readonly GooglePerformanceMetricV2[] = daily.map((entry) => ({
    key: entry.key,
    returned: constituents(entry.key) !== null,
    ...googlePerformanceMetricFigures(entry.current, entry.comparison),
  }))
  const retrievedAt = `${addLocalDays(plan.confirmedThroughLocalDate, 1)}T14:00:00.000Z`
  return {
    contractVersion: 2,
    catalogVersion: GOOGLE_PERFORMANCE_CATALOG_VERSION,
    sourceLabel: 'Google Business Profile',
    retrievedAt,
    contentExpiresAt: `${addLocalDays(plan.confirmedThroughLocalDate, 1)}T14:15:00.000Z`,
    contentTtlSeconds: 900,
    authorizationLease: {
      leaseRef: `v1.performance-${plan.key}-${plan.compare}`,
      expiresAt: '2030-08-12T12:20:30.000Z',
      ttlSeconds: 30,
      renewAfterMs: 10_000,
    },
    period: {
      key: plan.key,
      kind: plan.kind,
      compare: plan.compare,
      compareMonth: plan.compareMonth,
      monthInProgress: plan.monthInProgress,
      timezone: TIMEZONE,
      confirmedThroughLocalDate: plan.confirmedThroughLocalDate,
      lookBackStartLocalDate: plan.lookBackStartLocalDate,
      current: plan.current,
      comparison: plan.comparison,
    },
    comparison,
    sourceHealth: sourceHealthOf(plan, lateDays),
    metrics,
    daily,
  }
}

export function googlePerformanceReadyResultFixture(
  options: GooglePerformanceReportFixtureOptions = {},
): PropertyGooglePerformanceResultV2 {
  return { status: 'ready', data: googlePerformanceReportFixture(options) }
}
