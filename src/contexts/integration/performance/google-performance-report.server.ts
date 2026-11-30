import {
  GOOGLE_PERFORMANCE_CATALOG_VERSION,
  type GoogleDailyMetric,
  type GooglePerformanceSourceReport,
} from '../provider/contracts'
import {
  CORE_IMPRESSION_METRICS,
  GooglePerformanceReportError,
  googlePerformanceSourceHealth,
  indexGooglePerformanceSource,
  pointsForDerivedMetric,
  pointsForMetric,
  type MetricPointIndex,
} from './google-performance-comparison.server'
import type {
  PerformanceAvailability,
  PerformanceMetricValue,
  PerformanceSeries,
  PropertyGooglePerformanceReportV1,
  PropertyPerformancePreset,
} from '#/shared/google-contracts/google-performance-report-contract'
import type { ProviderContentLeaseDto } from '#/shared/domain/provider-content-lease'
import { addLocalDays, localDateOf } from '#/shared/domain/local-days'

export { GooglePerformanceReportError }

const PRESET_DAYS: Readonly<Record<PropertyPerformancePreset, number>> = Object.freeze({
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '180d': 180,
})

const IMPRESSION_DESKTOP_MAPS = 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS'
const IMPRESSION_DESKTOP_SEARCH = 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH'
const IMPRESSION_MOBILE_MAPS = 'BUSINESS_IMPRESSIONS_MOBILE_MAPS'
const IMPRESSION_MOBILE_SEARCH = 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH'
const WEBSITE_CLICKS = 'WEBSITE_CLICKS'
const CALL_CLICKS = 'CALL_CLICKS'
const DIRECTION_REQUESTS = 'BUSINESS_DIRECTION_REQUESTS'
const CONVERSATIONS = 'BUSINESS_CONVERSATIONS'
const BOOKINGS = 'BUSINESS_BOOKINGS'
const MENU_CLICKS = 'BUSINESS_FOOD_MENU_CLICKS'

const SEARCH_METRICS: readonly GoogleDailyMetric[] = Object.freeze([
  IMPRESSION_DESKTOP_SEARCH,
  IMPRESSION_MOBILE_SEARCH,
])
const MAPS_METRICS: readonly GoogleDailyMetric[] = Object.freeze([
  IMPRESSION_DESKTOP_MAPS,
  IMPRESSION_MOBILE_MAPS,
])

type PropertyPerformancePeriod = PropertyGooglePerformanceReportV1['period']

type DerivedMetric = Readonly<{
  metric: PerformanceMetricValue
  current: ReadonlyMap<string, number>
}>

function listLocalDates(start: string, count: number): readonly string[] {
  return Object.freeze(
    Array.from({ length: count }, (_, index) => addLocalDays(start, index)),
  )
}

export function buildPropertyPerformancePeriod(
  input: Readonly<{
    preset: PropertyPerformancePreset
    timezone: string
    now: Date
  }>,
): PropertyPerformancePeriod {
  const dayCount = PRESET_DAYS[input.preset]
  const localToday = localDateOf(input.now, input.timezone)
  const currentEndLocalDate = addLocalDays(localToday, -1)
  const currentStartLocalDate = addLocalDays(currentEndLocalDate, -(dayCount - 1))
  const priorEndLocalDate = addLocalDays(currentStartLocalDate, -1)
  const priorStartLocalDate = addLocalDays(priorEndLocalDate, -(dayCount - 1))
  return Object.freeze({
    preset: input.preset,
    timezone: input.timezone,
    currentStartLocalDate,
    currentEndLocalDate,
    priorStartLocalDate,
    priorEndLocalDate,
  })
}

function availability(
  completeDayCount: number,
  requestedDayCount: number,
  hasAnyConstituent: boolean,
): PerformanceAvailability {
  if (completeDayCount === requestedDayCount) return 'ready'
  if (completeDayCount > 0) return 'partial'
  return hasAnyConstituent ? 'no_complete_days' : 'not_applicable_or_not_returned'
}

function sumMap(points: ReadonlyMap<string, number>): number | null {
  if (points.size === 0) return null
  let total = 0
  for (const value of points.values()) total += value
  return total
}

function deltaPercent(
  current: number | null,
  prior: number | null,
  currentDays: number,
  priorDays: number,
  requestedDays: number,
): number | null {
  if (
    current === null ||
    prior === null ||
    prior === 0 ||
    currentDays !== requestedDays ||
    priorDays !== requestedDays
  ) {
    return null
  }
  return ((current - prior) / prior) * 100
}

function metricValue(
  input: Readonly<{
    label: string
    current: ReadonlyMap<string, number>
    prior: ReadonlyMap<string, number>
    requestedDays: number
    hasAnyConstituent: boolean
  }>,
): PerformanceMetricValue {
  const value = sumMap(input.current)
  const priorValue = sumMap(input.prior)
  return Object.freeze({
    label: input.label,
    value,
    priorValue,
    deltaPercent: deltaPercent(
      value,
      priorValue,
      input.current.size,
      input.prior.size,
      input.requestedDays,
    ),
    availability: availability(
      input.current.size,
      input.requestedDays,
      input.hasAnyConstituent,
    ),
    completeDayCount: input.current.size,
    priorCompleteDayCount: input.prior.size,
  })
}

function rawMetric(
  index: MetricPointIndex,
  metric: GoogleDailyMetric,
  label: string,
  currentDates: readonly string[],
  priorDates: readonly string[],
): DerivedMetric {
  const current = pointsForMetric(index, metric, currentDates)
  const prior = pointsForMetric(index, metric, priorDates)
  return {
    current,
    metric: metricValue({
      label,
      current,
      prior,
      requestedDays: currentDates.length,
      hasAnyConstituent: index.has(metric),
    }),
  }
}

function derivedMetric(
  index: MetricPointIndex,
  metrics: readonly GoogleDailyMetric[],
  label: string,
  currentDates: readonly string[],
  priorDates: readonly string[],
): DerivedMetric {
  const current = pointsForDerivedMetric(index, metrics, currentDates)
  const prior = pointsForDerivedMetric(index, metrics, priorDates)
  return {
    current,
    metric: metricValue({
      label,
      current,
      prior,
      requestedDays: currentDates.length,
      hasAnyConstituent: metrics.some((metric) => index.has(metric)),
    }),
  }
}

function series(
  id: string,
  label: string,
  dates: readonly string[],
  values: ReadonlyMap<string, number>,
): PerformanceSeries {
  return Object.freeze({
    id,
    label,
    points: Object.freeze(
      dates.map((localDate) => {
        const value = values.get(localDate)
        return Object.freeze(
          value === undefined
            ? { localDate, value: null, availability: 'unavailable' as const }
            : { localDate, value, availability: 'returned' as const },
        )
      }),
    ),
  })
}

export function composePropertyGooglePerformanceReport(
  input: Readonly<{
    source: GooglePerformanceSourceReport
    preset: PropertyPerformancePreset
    timezone: string
    retrievedAt: Date
    contentExpiresAt: Date
    authorizationLease: ProviderContentLeaseDto
  }>,
): PropertyGooglePerformanceReportV1 {
  const period = buildPropertyPerformancePeriod({
    preset: input.preset,
    timezone: input.timezone,
    now: input.retrievedAt,
  })
  if (
    input.source.requestedRange.startLocalDate !== period.priorStartLocalDate ||
    input.source.requestedRange.endLocalDate !== period.currentEndLocalDate
  ) {
    throw new GooglePerformanceReportError()
  }
  const dayCount = PRESET_DAYS[input.preset]
  const currentDates = listLocalDates(period.currentStartLocalDate, dayCount)
  const priorDates = listLocalDates(period.priorStartLocalDate, dayCount)
  const index = indexGooglePerformanceSource(input.source)

  const totalImpressions = derivedMetric(
    index,
    CORE_IMPRESSION_METRICS,
    'Total profile impressions',
    currentDates,
    priorDates,
  )
  const search = derivedMetric(
    index,
    SEARCH_METRICS,
    'Search impressions',
    currentDates,
    priorDates,
  )
  const maps = derivedMetric(
    index,
    MAPS_METRICS,
    'Maps impressions',
    currentDates,
    priorDates,
  )
  const website = rawMetric(
    index,
    WEBSITE_CLICKS,
    'Website clicks',
    currentDates,
    priorDates,
  )
  const calls = rawMetric(index, CALL_CLICKS, 'Call clicks', currentDates, priorDates)
  const directions = rawMetric(
    index,
    DIRECTION_REQUESTS,
    'Direction requests',
    currentDates,
    priorDates,
  )
  const additional = (
    [
      {
        metric: CONVERSATIONS,
        value: rawMetric(index, CONVERSATIONS, 'Conversations', currentDates, priorDates),
      },
      {
        metric: BOOKINGS,
        value: rawMetric(index, BOOKINGS, 'Bookings', currentDates, priorDates),
      },
      {
        metric: MENU_CLICKS,
        value: rawMetric(index, MENU_CLICKS, 'Menu clicks', currentDates, priorDates),
      },
    ] as const
  ).flatMap(({ metric, value }) => (index.has(metric) ? [value.metric] : []))

  const ttlSeconds = Math.max(
    1,
    Math.ceil((input.contentExpiresAt.getTime() - input.retrievedAt.getTime()) / 1_000),
  )
  return Object.freeze({
    contractVersion: 1,
    catalogVersion: GOOGLE_PERFORMANCE_CATALOG_VERSION,
    sourceLabel: 'Google Business Profile',
    retrievedAt: input.retrievedAt.toISOString(),
    contentExpiresAt: input.contentExpiresAt.toISOString(),
    contentTtlSeconds: ttlSeconds,
    authorizationLease: input.authorizationLease,
    period,
    sourceHealth: googlePerformanceSourceHealth(
      index,
      currentDates,
      totalImpressions.current,
    ),
    headlines: Object.freeze({
      totalProfileImpressions: totalImpressions.metric,
      websiteClicks: website.metric,
      callClicks: calls.metric,
      directionRequests: directions.metric,
    }),
    discoverySeries: Object.freeze([
      series('search', 'Search impressions', currentDates, search.current),
      series('maps', 'Maps impressions', currentDates, maps.current),
    ]),
    actionSeries: Object.freeze([
      series('website_clicks', 'Website clicks', currentDates, website.current),
      series('call_clicks', 'Call clicks', currentDates, calls.current),
      series(
        'direction_requests',
        'Direction requests',
        currentDates,
        directions.current,
      ),
    ]),
    additionalInteractions: Object.freeze(additional),
  })
}
