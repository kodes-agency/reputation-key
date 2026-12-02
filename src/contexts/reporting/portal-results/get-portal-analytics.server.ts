import { portalLinkTaps } from '../domain/portal-link-taps'
import { portalScanPatterns } from '../domain/portal-scan-patterns'
import type { PortalScanPatternsReader } from '#/contexts/guest/public-api'
// Authorizes the reader for the Property, then orchestrates portal-scoped
// queries into a single PortalAnalyticsData response for one period.
//
// A period ends on the last whole day (yesterday); today's events come back as
// their own line. The earlier period it is compared with is read only while the
// Compare switch is on, and when counting began part-way into it the change is
// read over the days both periods have (`periodView.matched`).

import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId, PortalId } from '#/shared/domain/ids'
import type {
  PortalAnalyticsData,
  PortalKPIs,
  PortalRatingLanguages,
  PortalResultsPeriodView,
} from './contracts'
import type {
  MetricPortalMetricEvidenceSet,
  PortalAnalyticsRepository,
  PortalMetricSumRow,
  PortalRatingBucket,
} from './portal-analytics.repository.port.server'
import {
  requireDashboardPropertyAccess,
  type DashboardPropertyAccess,
} from '../property-overview/dashboard-property-access.server'
import { portalPeriodKpis, type PortalPeriodReading } from './portal-period-kpis.server'
import { qualifiedScansSince } from './qualified-scans-since.server'
import type { PortalResponseIntegritySummary } from '#/contexts/guest/public-api'
import type { PortalPublicApi } from '#/contexts/portal/public-api'
import { PORTAL_RESULTS_THRESHOLDS } from '../domain/portal-results-thresholds'
import { addLocalDays, localDateOf, localMidnight } from '#/shared/domain/local-days'
import { periodThroughLocalDate } from '#/shared/domain/period/period-plan'
import type {
  Period,
  PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'
import { PERIOD_COMPARE_OFF } from '#/shared/domain/period/period-vocabulary'
import {
  PORTAL_RESULTS_PROFILE,
  instantsOf,
  resolveResultsWindows,
  type ResultsWindows,
} from '../domain/portal-results-windows'
import {
  buildPortalResultsSeries,
  portalSeriesBucketDays,
  windowLocalDays,
  placeVersionMarker,
  type PortalVersionMarker,
} from '../domain/portal-results-series'

/** Below this many scans a weekly pattern is too thin to read, so the days are named. */
const THIN_SCANS = 10

export type GetPortalAnalyticsInput = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  portalId: PortalId
  period: Period
  compare: PeriodCompareChoice
  /** The clock: the period ends on the last whole day before it. */
  now: Date
  propertyTimezone: string
}>

type PortalScopedPeriod = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  portalId: PortalId
  startAt: Date
  endAt: Date
}>

export type GetPortalAnalyticsDeps = Readonly<{
  portalMetrics: PortalAnalyticsRepository
  /** Guest-owned reads over its responses, through its public API. */
  responseIntegrity: Readonly<{
    getPortalScanPatterns: PortalScanPatternsReader
    getPortalResponseIntegritySummary(
      input: PortalScopedPeriod,
    ): Promise<PortalResponseIntegritySummary>
    getPortalRatingLanguages(input: PortalScopedPeriod): Promise<PortalRatingLanguages>
  }>
  /** Portal-owned: the versions that went live in a window. */
  portalVersions: Pick<
    PortalPublicApi,
    'listPublicationActivationsBetween' | 'listResultsLinks'
  >
  propertyAccess: DashboardPropertyAccess
}>
export type GetPortalAnalytics = ReturnType<typeof getPortalAnalytics>

type Instants = Readonly<{ startAt: Date; endAt: Date }>
type Scope = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  portalId: PortalId
}>

/** One window's governed sums, the evidence behind them and its star mix. */
type WindowFacts = Readonly<{
  sums: readonly PortalMetricSumRow[]
  evidence: MetricPortalMetricEvidenceSet
  distribution: readonly PortalRatingBucket[]
}>

/** One connection and one snapshot per window, so the sums, evidence and star mix agree. */
const readWindow = async (
  metrics: PortalAnalyticsRepository,
  scope: Scope,
  { startAt, endAt }: Instants,
): Promise<WindowFacts> => {
  const { sums, evidence, ratingDistribution } = await metrics.getPortalTotals(
    scope.organizationId,
    scope.propertyId,
    scope.portalId,
    startAt,
    endAt,
  )
  return { sums, evidence, distribution: ratingDistribution }
}

const readingOf = (window: Instants, facts: WindowFacts): PortalPeriodReading => ({
  startDate: window.startAt,
  sums: facts.sums,
  evidence: facts.evidence,
})

function weeklyReadings(
  metrics: PortalAnalyticsRepository,
  scope: Scope,
  timezone: string,
  { startAt, endAt }: Instants,
  bucketDays?: 1 | 7,
) {
  return metrics.getPortalWeeklyReadings(
    scope.organizationId,
    scope.propertyId,
    scope.portalId,
    startAt,
    endAt,
    localDateOf(startAt, timezone),
    bucketDays ?? portalSeriesBucketDays(windowLocalDays(startAt, endAt, timezone)),
  )
}

/** The distribution is kept back with the average, so it cannot give one guest's rating away. */
const shownDistribution = (
  kpis: PortalKPIs,
  side: 'now' | 'before',
  distribution: readonly PortalRatingBucket[],
) => {
  const average = kpis.avgRating
  return (side === 'now' ? average.value : average.priorValue) === null
    ? []
    : distribution
}

function matchedView(
  windows: ResultsWindows,
  facts: Readonly<{ current: WindowFacts; earlier: WindowFacts }>,
  instants: Readonly<{ current: Instants; earlier: Instants }>,
  since: Date,
): PortalResultsPeriodView['matched'] {
  if (windows.matched === null) return null
  const { kpis } = portalPeriodKpis(
    readingOf(instants.current, facts.current),
    readingOf(instants.earlier, facts.earlier),
    since,
  )
  return {
    days: windows.matched.days,
    shown: {
      start: windows.matched.current.startLocalDate,
      end: windows.matched.current.endLocalDate,
    },
    compared: {
      start: windows.matched.earlier.startLocalDate,
      end: windows.matched.earlier.endLocalDate,
    },
    kpis,
    ratingDistribution: shownDistribution(kpis, 'now', facts.current.distribution),
    priorRatingDistribution: shownDistribution(
      kpis,
      'before',
      facts.earlier.distribution,
    ),
  }
}

const sumOf = (sums: readonly PortalMetricSumRow[], key: string): number =>
  sums.find((row) => row.metricKey === key)?.total ?? 0

/** Today's events so far: the period ends yesterday, so they show on their own line. */
async function readTodaySoFar(
  metrics: PortalAnalyticsRepository,
  scope: Scope,
  now: Date,
  timezone: string,
): Promise<PortalResultsPeriodView['todaySoFar']> {
  const today = localDateOf(now, timezone)
  const [year = 0, month = 1, day = 1] = today.split('-').map(Number)
  const startAt = localMidnight(year, month, day, timezone)
  if (now <= startAt) return null
  const sums = await metrics.getPortalKpiSums(
    scope.organizationId,
    scope.propertyId,
    scope.portalId,
    startAt,
    now,
  )
  const ratings = sums.find((row) => row.metricKey === 'portal.rating')?.count ?? 0
  return {
    scans: sumOf(sums, 'portal.qualified_scan'),
    ratings,
    googleOpens: sumOf(sums, 'portal.review_link_click'),
    notes: sumOf(sums, 'portal.feedback'),
  }
}

/**
 * The days a handful of scans fell on, in place of weekly bars too thin to read;
 * null when there are enough to draw, or when the period is short enough (up to
 * seven days) to draw each day.
 */
async function readScanDays(
  metrics: PortalAnalyticsRepository,
  scope: Scope,
  timezone: string,
  window: Instants,
  scans: number | null,
): Promise<readonly string[] | null> {
  if (scans === null || scans === 0 || scans >= THIN_SCANS) return null
  if (
    portalSeriesBucketDays(windowLocalDays(window.startAt, window.endAt, timezone)) === 1
  ) {
    return null
  }
  const daily = await weeklyReadings(metrics, scope, timezone, window, 1)
  const first = localDateOf(window.startAt, timezone)
  return daily
    .filter((row) => row.metricKey === 'portal.qualified_scan' && row.total > 0)
    .map((row) => addLocalDays(first, row.bucket))
}

/**
 * The windows asked for, or the default period when the one asked for lies
 * beyond what is kept (a hand-edited month): the page names the one it shows.
 */
function windowsFor(input: GetPortalAnalyticsInput, dataStart: string | null) {
  const throughLocalDate = periodThroughLocalDate(
    input.now,
    input.propertyTimezone,
    PORTAL_RESULTS_PROFILE,
  )
  const wanted = resolveResultsWindows({
    period: input.period,
    compare: input.compare,
    throughLocalDate,
    dataStartLocalDate: dataStart,
  })
  return (
    wanted ??
    resolveResultsWindows({
      period: PORTAL_RESULTS_PROFILE.defaultPeriod,
      compare: PERIOD_COMPARE_OFF,
      throughLocalDate,
      dataStartLocalDate: dataStart,
    })
  )
}

/** Slack either side of a local midnight, so a daylight-saving shift cannot hide a reading. */
const DATA_START_SLACK_MS = 2 * 86_400_000

/**
 * Where counting began is read only from just before the earliest window the
 * page needs: a reading older than that settles it, so a long-running Portal
 * never scans its history.
 */
function dataStartBounds(windows: ResultsWindows, timezone: string) {
  const current = instantsOf(windows.current, timezone)
  const other = windows.earlierDates
    ? instantsOf(windows.earlierDates, timezone)
    : current
  return {
    from: new Date(
      Math.min(current.startAt.getTime(), other.startAt.getTime()) - DATA_START_SLACK_MS,
    ),
    // The compared month may be a later one, so counting is looked for up to the end of both.
    before: new Date(Math.max(current.endAt.getTime(), other.endAt.getTime())),
  }
}

/**
 * The windows of the period asked for, and where counting began. The windows do
 * not depend on that while Compare is off, so the read then joins the others
 * (`readLater`); with Compare on it comes first.
 */
async function planWindows(
  metrics: PortalAnalyticsRepository,
  scope: Scope,
  input: GetPortalAnalyticsInput,
) {
  const unbounded = windowsFor(input, null)
  if (unbounded === null) throw new Error('The default period is always in range')
  const bounds = dataStartBounds(unbounded, input.propertyTimezone)
  const readDataStart = () =>
    metrics.getPortalFirstReadingLocalDate(
      scope.organizationId,
      scope.propertyId,
      scope.portalId,
      bounds,
    )
  if (unbounded.earlierState === 'off') {
    return { windows: unbounded, readLater: readDataStart }
  }
  const dataStart = await readDataStart()
  const windows = windowsFor(input, dataStart)
  if (windows === null) throw new Error('The default period is always in range')
  return { windows, readLater: () => Promise.resolve(dataStart) }
}

/** The change over the days both periods have, read only when counting began part-way. */
async function readMatched(
  metrics: PortalAnalyticsRepository,
  scope: Scope,
  windows: ResultsWindows,
  timezone: string,
  since: Date,
): Promise<PortalResultsPeriodView['matched']> {
  if (windows.matched === null) return null
  const instants = {
    current: instantsOf(windows.matched.current, timezone),
    earlier: instantsOf(windows.matched.earlier, timezone),
  }
  const [current, earlier] = await Promise.all([
    readWindow(metrics, scope, instants.current),
    readWindow(metrics, scope, instants.earlier),
  ])
  return matchedView(windows, { current, earlier }, instants, since)
}

export const getPortalAnalytics =
  (deps: GetPortalAnalyticsDeps) =>
  async (
    input: GetPortalAnalyticsInput,
    ctx: AuthContext,
  ): Promise<PortalAnalyticsData> => {
    const { organizationId, propertyId, portalId, propertyTimezone: tz } = input
    await requireDashboardPropertyAccess(deps.propertyAccess, ctx, {
      organizationId,
      propertyIds: [propertyId],
    })
    const scope = { organizationId, propertyId, portalId }
    const metrics = deps.portalMetrics

    const { windows, readLater } = await planWindows(metrics, scope, input)
    const current = instantsOf(windows.current, tz)
    const earlier = windows.earlier && instantsOf(windows.earlier, tz)
    const since = qualifiedScansSince()

    const [
      links,
      tapCounts,
      currentFacts,
      earlierFacts,
      currentWeekly,
      earlierWeekly,
      scanCounts,
      responseIntegrity,
      ratingLanguages,
      activations,
      todaySoFar,
      dataStart,
    ] = await Promise.all([
      deps.portalVersions.listResultsLinks(organizationId, propertyId, portalId),
      metrics.getPortalLinkTapCounts({ ...scope, ...current }),
      readWindow(metrics, scope, current),
      earlier ? readWindow(metrics, scope, earlier) : Promise.resolve(null),
      weeklyReadings(metrics, scope, tz, current),
      earlier ? weeklyReadings(metrics, scope, tz, earlier) : Promise.resolve(null),
      deps.responseIntegrity.getPortalScanPatterns({
        ...scope,
        ...current,
        timezone: tz,
      }),
      deps.responseIntegrity.getPortalResponseIntegritySummary({ ...scope, ...current }),
      deps.responseIntegrity.getPortalRatingLanguages({ ...scope, ...current }),
      deps.portalVersions.listPublicationActivationsBetween(
        organizationId,
        propertyId,
        portalId,
        current,
      ),
      readTodaySoFar(metrics, scope, input.now, tz),
      readLater(),
    ])
    const matched = await readMatched(metrics, scope, windows, tz, since)

    const { kpis, engagementFunnel, ratingDetailShowable } = portalPeriodKpis(
      readingOf(current, currentFacts),
      earlier && earlierFacts ? readingOf(earlier, earlierFacts) : null,
      since,
    )
    const scanDays = await readScanDays(metrics, scope, tz, current, kpis.scans.value)

    // The weekly count follows the ratings evidence, as the strip's count does,
    // so a window under the floor still says where its few ratings fell. Only
    // the average is held to the floor: each week by its own count, which can
    // never exceed the window's, so a week cannot show what the window withholds.
    const series = buildPortalResultsSeries({
      timezone: tz,
      current: {
        startDate: current.startAt,
        endDate: current.endAt,
        rows: currentWeekly,
      },
      prior:
        earlier && earlierWeekly
          ? { startDate: earlier.startAt, endDate: earlier.endAt, rows: earlierWeekly }
          : null,
      ready: {
        scans: kpis.scans.value !== null,
        ratings: kpis.ratings.value !== null,
        priorScans: kpis.scans.priorValue !== null,
      },
      averageMinSample: PORTAL_RESULTS_THRESHOLDS.averageMinSample,
      priorCountedFrom: windows.earlierState === 'matched' ? dataStart : null,
    })
    const versionMarkers = activations.flatMap((activation): PortalVersionMarker[] => {
      const marker = placeVersionMarker(activation, current.startAt, current.endAt, tz)
      return marker ? [marker] : []
    })

    return {
      period: { ...current, timezone: tz },
      localDays: {
        start: windows.current.startLocalDate,
        end: windows.current.endLocalDate,
        compareStart: windows.earlier?.startLocalDate ?? null,
        compareEnd: windows.earlier?.endLocalDate ?? null,
      },
      comparePeriod: earlier,
      periodView: {
        period: windows.plan.key,
        compare: windows.plan.compare,
        throughLocalDate: windows.plan.throughLocalDate,
        dataStartLocalDate: dataStart,
        earlierState: windows.earlierState,
        earlierDates: windows.earlierDates && {
          start: windows.earlierDates.startLocalDate,
          end: windows.earlierDates.endLocalDate,
          dayCount: windows.earlierDates.dayCount,
        },
        matched,
        todaySoFar: kpis.scans.value === null ? null : todaySoFar,
        scanDays,
      },
      qualifiedScansSince: since,
      kpis,
      engagementFunnel,
      // A distribution would give a withheld average away.
      ratingDistribution: ratingDetailShowable ? currentFacts.distribution : [],
      priorRatingDistribution: earlierFacts
        ? shownDistribution(kpis, 'before', earlierFacts.distribution)
        : [],
      series,
      versionMarkers,
      ratingLanguages,
      linkTaps: portalLinkTaps(links, tapCounts),
      scanPatterns: portalScanPatterns(scanCounts),
      thresholds: PORTAL_RESULTS_THRESHOLDS,
      responseIntegrity,
    }
  }
