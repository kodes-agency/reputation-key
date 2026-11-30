import { GOOGLE_PERFORMANCE_CATALOG_VERSION } from '#/shared/google-provider-control/contracts'
import type { ProviderContentLeaseDto } from '#/shared/domain/provider-content-lease'
import type {
  GooglePerformanceCompare,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'

export { GOOGLE_PERFORMANCE_CATALOG_VERSION }
export type { GooglePerformanceCompare, GooglePerformancePeriod }

export const PROPERTY_PERFORMANCE_PRESETS = ['7d', '30d', '90d', '180d'] as const
export type PropertyPerformancePreset = (typeof PROPERTY_PERFORMANCE_PRESETS)[number]

export const GOOGLE_PERFORMANCE_ERROR_CODES = [
  'rate_limited',
  'provider_timeout',
  'provider_rejected',
  'authorization_stale',
  'temporarily_unavailable',
  'malformed_provider_response',
  'stale_source',
] as const
export type GooglePerformanceErrorCode = (typeof GOOGLE_PERFORMANCE_ERROR_CODES)[number]

export type PerformanceAvailability =
  'ready' | 'partial' | 'not_applicable_or_not_returned' | 'no_complete_days'

export type PerformanceMetricValue = Readonly<{
  label: string
  value: number | null
  priorValue: number | null
  deltaPercent: number | null
  availability: PerformanceAvailability
  completeDayCount: number
  priorCompleteDayCount: number
}>

export type PerformanceSeries = Readonly<{
  id: string
  label: string
  points: readonly Readonly<{
    localDate: string
    value: number | null
    availability: 'returned' | 'unavailable'
  }>[]
}>

/** How current Google's figures for the current window are (V1 and V2 alike). */
export type GooglePerformanceSourceHealth = Readonly<{
  state: 'ready' | 'partial' | 'no_data' | 'delayed' | 'stale'
  providerCheckedThroughLocalDate: string
  latestReturnedDataLocalDate: string | null
  latestCompleteCoreLocalDate: string | null
  dataLagDays: number | null
}>

export type GooglePerformanceUnavailable = Readonly<{
  status: 'unavailable'
  reason:
    | 'policy_disabled'
    | 'timezone_required'
    | 'disconnected'
    | 'reauthentication_required'
    | 'integration_unavailable'
  action: 'set_timezone' | 'reauthenticate' | 'open_integrations' | null
}>

export type PropertyGooglePerformanceReportV1 = Readonly<{
  contractVersion: 1
  catalogVersion: typeof GOOGLE_PERFORMANCE_CATALOG_VERSION
  sourceLabel: 'Google Business Profile'
  retrievedAt: string
  contentExpiresAt: string
  contentTtlSeconds: number
  authorizationLease: ProviderContentLeaseDto
  period: Readonly<{
    preset: PropertyPerformancePreset
    timezone: string
    currentStartLocalDate: string
    currentEndLocalDate: string
    priorStartLocalDate: string
    priorEndLocalDate: string
  }>
  sourceHealth: GooglePerformanceSourceHealth
  headlines: Readonly<{
    totalProfileImpressions: PerformanceMetricValue
    websiteClicks: PerformanceMetricValue
    callClicks: PerformanceMetricValue
    directionRequests: PerformanceMetricValue
  }>
  discoverySeries: readonly PerformanceSeries[]
  actionSeries: readonly PerformanceSeries[]
  additionalInteractions: readonly PerformanceMetricValue[]
}>

export type PropertyGooglePerformanceResultV1 =
  | Readonly<{ status: 'ready'; data: PropertyGooglePerformanceReportV1 }>
  | GooglePerformanceUnavailable
  | Readonly<{
      status: 'error'
      errorCode: GooglePerformanceErrorCode
      retryable: boolean
      retryAfterSeconds: number | null
    }>

// ── V2: periods, months and comparisons (ADR 0050 §10, amended 2026-12-01) ──
//
// The server computes every change in request memory under one rule
// (`integration/domain/google-performance-change.ts`); the browser draws and
// words what arrives. V1 above stays until the page moves to V2.

export const GOOGLE_PERFORMANCE_ERROR_CODES_V2 = [
  ...GOOGLE_PERFORMANCE_ERROR_CODES,
  /** A month that has not started or lies before the look-back Google serves. */
  'period_out_of_range',
] as const
export type GooglePerformanceErrorCodeV2 =
  (typeof GOOGLE_PERFORMANCE_ERROR_CODES_V2)[number]

/**
 * Every metric the page shows, in this order. Derived values (request memory
 * only): `views` = the four impression counters; `views_search` and `views_maps`
 * = phone + computer of each; `views_phone` = phone Search + Maps;
 * `views_computer` = computer Search + Maps. A derived day needs every
 * constituent. `messages` is Google's message taps.
 */
export const GOOGLE_PERFORMANCE_METRIC_KEYS = [
  'views',
  'views_search',
  'views_maps',
  'views_phone',
  'views_computer',
  'search_phone',
  'search_computer',
  'maps_phone',
  'maps_computer',
  'website',
  'calls',
  'directions',
  'messages',
  'bookings',
  'menu',
] as const
export type GooglePerformanceMetricKey = (typeof GOOGLE_PERFORMANCE_METRIC_KEYS)[number]

/** Property-local dates, both ends included. */
export type GooglePerformanceWindow = Readonly<{
  startLocalDate: string
  endLocalDate: string
  dayCount: number
}>

/** One metric's change; see the rule's module for how it is worked out. */
export type GooglePerformanceChangeV2 = Readonly<{
  /** `all_days`: both windows complete, totals compared (lengths may differ). */
  basis: 'all_days' | 'matching_days'
  /** Day positions with figures in both windows ("on the same 26 days"). */
  matchingDays: number
  /** The totals compared: whole windows for `all_days`, the matching positions otherwise. */
  current: number
  comparison: number
  diff: number
  /** Null when the earlier total is zero ("+5, none before"). */
  percent: number | null
  /** Smaller than 2·√(current + comparison): neutral ink, never leads a headline. */
  noise: boolean
}>

export type GooglePerformanceTotalV2 = Readonly<{
  /** Null when Google returned no day of the window. */
  total: number | null
  /** Days Google returned. */
  days: number
}>

export type GooglePerformanceMetricV2 = Readonly<{
  key: GooglePerformanceMetricKey
  /** Whether Google returned the series at all (bookings and menu often are not). */
  returned: boolean
  current: GooglePerformanceTotalV2
  /** Null unless the comparison is `ready`. */
  comparison: GooglePerformanceTotalV2 | null
  /** Null when there is no comparison or no day position has figures in both windows. */
  change: GooglePerformanceChangeV2 | null
}>

/** One per metric, in `GOOGLE_PERFORMANCE_METRIC_KEYS` order. Index = day offset; null = not returned. */
export type GooglePerformanceDailyV2 = Readonly<{
  key: GooglePerformanceMetricKey
  /** `period.current.dayCount` entries. */
  current: readonly (number | null)[]
  /** `period.comparison.dayCount` entries; null unless the comparison is `ready`. */
  comparison: readonly (number | null)[] | null
}>

export type GooglePerformancePeriodV2 = Readonly<{
  key: GooglePerformancePeriod
  kind: 'preset' | 'month'
  /** The comparison asked for; `comparison.kind` says what was read. */
  compare: GooglePerformanceCompare
  /** A month that holds confirmed local yesterday runs through it ("November so far"). */
  monthInProgress: boolean
  timezone: string
  confirmedThroughLocalDate: string
  /** The earliest date the page asks Google for (the month picker's first month). */
  lookBackStartLocalDate: string
  current: GooglePerformanceWindow
  /** Always given, so the page can name the dates even when Google has no figures. */
  comparison: GooglePerformanceWindow
}>

export type GooglePerformanceErrorFields = Readonly<{
  errorCode: GooglePerformanceErrorCode
  retryable: boolean
  retryAfterSeconds: number | null
}>

export type GooglePerformanceComparisonV2 = Readonly<{
  /** `none`: the comparison starts before the look-back, so it was not requested. */
  kind: GooglePerformanceCompare | 'none'
  /**
   * `ready`: Google returned figures for some earlier day. `no_figures`: none,
   * or not requested; the page says "Google has no figures for {dates}".
   * `failed`: the last-year read failed or timed out; the current period still
   * shows and nothing is estimated.
   */
  status: 'ready' | 'no_figures' | 'failed'
  /** Comparison day positions Google returned any figure for. */
  returnedDays: number
  /** Set only when `status` is `failed`. */
  failure: GooglePerformanceErrorFields | null
}>

export type PropertyGooglePerformanceReportV2 = Readonly<{
  contractVersion: 2
  catalogVersion: typeof GOOGLE_PERFORMANCE_CATALOG_VERSION
  sourceLabel: 'Google Business Profile'
  retrievedAt: string
  contentExpiresAt: string
  contentTtlSeconds: number
  authorizationLease: ProviderContentLeaseDto
  period: GooglePerformancePeriodV2
  comparison: GooglePerformanceComparisonV2
  /** About the current window. */
  sourceHealth: GooglePerformanceSourceHealth
  metrics: readonly GooglePerformanceMetricV2[]
  daily: readonly GooglePerformanceDailyV2[]
}>

export type PropertyGooglePerformanceResultV2 =
  | Readonly<{ status: 'ready'; data: PropertyGooglePerformanceReportV2 }>
  | GooglePerformanceUnavailable
  | Readonly<{
      status: 'error'
      errorCode: GooglePerformanceErrorCodeV2
      retryable: boolean
      retryAfterSeconds: number | null
    }>
