import { z } from 'zod/v4'
import { periodCompareChoiceSchema, periodSchema } from '#/shared/dashboard/period-search'
import {
  PERIOD_COMPARE_OFF,
  type Period,
  type PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'
import type { EarlierState } from '../domain/portal-results-windows'
export {
  PORTAL_RESULTS_PROFILE,
  comparisonDataStart,
} from '../domain/portal-results-windows'
import type {
  MetricAvailabilityState,
  RatingDistribution,
} from '../domain/dashboard-types'
import type { PortalLinkTaps } from '../domain/portal-link-taps'
import type { PortalScanPatterns } from '../domain/portal-scan-patterns'
import type {
  PortalResultsSeries,
  PortalVersionMarker,
} from '../domain/portal-results-series'

export type { PortalLinkTaps } from '../domain/portal-link-taps'
export { PORTAL_LINK_TAPS_COUNTED_SINCE } from '../domain/portal-link-taps'
export type {
  PortalResultsSeries,
  PortalVersionMarker,
  PortalSeriesBucket,
} from '../domain/portal-results-series'

export const timeRangePreset = z.enum(['7d', '30d', '60d', '90d', '180d', 'all'])
export type TimeRangePreset = z.infer<typeof timeRangePreset>

/**
 * A window preset the overview can read. The four whole-week presets of the
 * shared period control end on yesterday; the older day counts and the
 * calendar words are read today-so-far, as the Staff screens read them.
 */
export type PortalResultsTimeRange =
  | Exclude<TimeRangePreset, 'all'>
  | '28d'
  | '91d'
  | '175d'
  | 'today'
  | 'week'
  | 'month'
  | 'last-month'

// Organization scope comes from the authenticated session. The period and the
// Compare switch are the shared period control's: `compare` is `off` unless a
// comparison is asked for.
export const getPortalAnalyticsDto = z.object({
  propertyId: z.uuid(),
  portalId: z.uuid(),
  period: periodSchema.default('28d'),
  compare: periodCompareChoiceSchema.default(PERIOD_COMPARE_OFF),
})

// ─── Portal Analytics ───

/**
 * The Portal results measures, each named for what it counts.
 *
 * - `scans` are QUALIFIED scans (server-verified, deduplicated per session),
 *   counted from the day qualified scans began, not raw page opens.
 * - `ratings` is the number of eligible private ratings.
 * - `avgRating` is withheld (value null, evidence `insufficient_data`) below
 *   the average sample floor; `sampleCount` is always the true n.
 * - `googleOpens` counts guests who opened the Google review link. Secondary
 *   links are not Google opens.
 * - `feedback` is private notes.
 * Every count carries `priorValue`, the absolute figure for the prior window.
 */
export type PortalKPIs = Readonly<{
  scans: PortalCountKPIValue
  ratings: PortalCountKPIValue
  avgRating: RatingKPIValue
  feedback: PortalCountKPIValue
  googleOpens: PortalCountKPIValue
}>

/** Qualified scans -> private ratings -> Google opens. */
export type PortalEngagementFunnel = Readonly<{
  qualifiedScans: number
  ratings: number
  googleOpens: number
}>

export type PortalMetricEvidence = Readonly<{
  definitionVersionId: string | null
  state: MetricAvailabilityState
  verifiedThrough: Date | null
  latestActivity: Date | null
  computedAt: Date
  completeness: number
  availabilityReason: string | null
  correctionHead: Date | null
  sampleCount: number
}>

/** Why a count has no prior figure although the measure has a prior window. */
export type PortalPriorUnavailableReason = 'measure_not_yet_counted'

export type PortalCountKPIValue = Readonly<{
  /** Null while the governed projection is not safe to serve. */
  value: number | null
  priorValue: number | null
  /**
   * Set when the prior window opens before the measure was counted at all
   * (qualified scans), so a prior figure would be a false zero.
   */
  priorUnavailableReason?: PortalPriorUnavailableReason
  trend: number | null
  evidence: PortalMetricEvidence
}>

/** Why a rating comparison is not shown, so the client never guesses. */
export type RatingComparisonWithheld = 'sample_too_small' | 'evidence_not_ready'

/** How many ratings gave 1, 2, 3, 4 and 5 stars. */
export type RatingMix = readonly [number, number, number, number, number]

export type RatingKPIValue = Readonly<{
  /** Eligible rating average. Null means there is no eligible sample. */
  value: number | null
  priorValue: number | null
  /** Absolute star difference; shown only when both bounded periods clear the comparison floor. */
  comparison: number | null
  /**
   * Set on Portal period reads when `comparison` is null: the sample floor and
   * an evidence that is not ready are different situations and read differently.
   */
  comparisonWithheld?: RatingComparisonWithheld | null
  sampleCount: number
  priorSampleCount: number
  /**
   * The star mix of each period, on reads that carry it (the Portals overview):
   * what a change in the average needs to know its own noise. Null when the
   * mix was not read or does not add up to the ratings counted.
   */
  ratingMix?: RatingMix | null
  priorRatingMix?: RatingMix | null
  evidence: PortalMetricEvidence
}>

export type PortalResponseIntegritySummary = Readonly<{
  accepted: number
  filteredAutomatically: number
  underReview: number
  total: number
}>

/**
 * Private ratings by the language of the page the guest saw. `total` counts
 * every rating read, those with no recorded language (`unrecorded`) included.
 */
export type PortalRatingLanguages = Readonly<{
  total: number
  languages: ReadonlyArray<Readonly<{ locale: string; count: number }>>
  unrecorded: number
}>

/** The sample floors the server applied, so a client never keeps a copy. */
export type PortalResultsThresholds = Readonly<{
  busiestMinScans: number
  /** Private ratings a period needs before its average is shown. */
  averageMinSample: number
  /** Private ratings each period needs before two averages are compared. */
  comparisonMinSample: number
}>

/**
 * What is true of the period on screen beyond its figures: the days it covers
 * and what, if anything, it is compared with.
 */
export type PortalResultsPeriodView = Readonly<{
  /** The period shown: the one asked for, or the default when that was out of reach. */
  period: Period
  /** The comparison shown, `off` while the Compare switch is off. */
  compare: PeriodCompareChoice
  /** The last whole day the figures cover (Property-local). */
  throughLocalDate: string
  /**
   * The day of the first counted scan or rating, read from just before the
   * earliest window shown: a date at or before that is any day the records
   * reach back to, not the first. Null when there is none in reach.
   */
  dataStartLocalDate: string | null
  /** Whether the earlier period is read whole, in part, not yet, or cannot be. */
  earlierState: EarlierState
  /** Where the earlier period falls, even when it has no records. Null while off. */
  earlierDates: Readonly<{ start: string; end: string; dayCount: number }> | null
  /**
   * Counting began part-way into the earlier period: the change is read over
   * the days both periods have, and says so. The headline stays the whole period.
   */
  matched: Readonly<{
    days: number
    /** The shown days both periods have, by date (lined up by day number). */
    shown: Readonly<{ start: string; end: string }>
    /** The compared days both periods have, by date. */
    compared: Readonly<{ start: string; end: string }>
    kpis: PortalKPIs
    ratingDistribution: RatingDistribution
    priorRatingDistribution: RatingDistribution
  }> | null
  /**
   * Today's events so far, which the period (ending yesterday) does not hold.
   * Null while scans are not ready to be counted.
   */
  todaySoFar: Readonly<{
    scans: number
    ratings: number
    googleOpens: number
    notes: number
  }> | null
  /**
   * With a handful of scans, the days they fell on, in place of a weekly
   * pattern too thin to read. Null when there are enough to draw.
   */
  scanDays: readonly string[] | null
}>

export type PortalAnalyticsData = Readonly<{
  period: Readonly<{ startAt: Date; endAt: Date; timezone: string }>
  /** The window compared with, whole; null while comparing is off or there is none. */
  comparePeriod: Readonly<{ startAt: Date; endAt: Date }> | null
  /**
   * The window and its comparison as Property-local calendar days (`YYYY-MM-DD`,
   * both ends inclusive), for labels like "1-30 Sep" that a client must not
   * work out from instants and a zone. The comparison dates are those of the
   * window read, null when none is.
   */
  localDays: Readonly<{
    start: string
    end: string
    compareStart: string | null
    compareEnd: string | null
  }>
  periodView: PortalResultsPeriodView
  /** The first day qualified scans were counted, from the metric registry. */
  qualifiedScansSince: Date
  kpis: PortalKPIs
  engagementFunnel: PortalEngagementFunnel | null
  ratingDistribution: RatingDistribution
  /** The star mix of the comparison window, kept back like the current one below the floor. */
  priorRatingDistribution: RatingDistribution
  /** Weekly qualified scans and average, anchored to the window start. */
  series: PortalResultsSeries
  /** Versions that went live inside the window. */
  versionMarkers: readonly PortalVersionMarker[]
  linkTaps: PortalLinkTaps | null
  scanPatterns: PortalScanPatterns | null
  ratingLanguages: PortalRatingLanguages
  thresholds: PortalResultsThresholds
  responseIntegrity: PortalResponseIntegritySummary
}>
