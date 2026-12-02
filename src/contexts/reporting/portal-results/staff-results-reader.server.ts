import {
  asOfCorrectionTipJoin,
  effectiveReadingValue,
} from '../readings/effective-readings.server'
import {
  createStaffGoalsReader,
  type StaffResultsScope,
} from './staff-goals-reader.server'
import type {
  GovernedGoalMetricQuery,
  GovernedGoalMetricResult,
} from '../readings/query-goal-metric.server'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  priorStaffWindow,
  staffComparedSeries,
  staffResultsSeries,
  staffResultsWindow,
  type StaffPeriod,
  type StaffResultsSeries,
  type StaffWindow,
} from '../domain/staff-results-window'
import { localDateOf } from '#/shared/domain/local-days'
import { localDayRange } from '../domain/portal-results-series'
import { PORTAL_AVERAGE_MIN_SAMPLE } from '../domain/portal-results-thresholds'
import { METRIC_VERSION_IDS, findMetricVersionById } from '../readings/contracts'

/** Only the two approved numeric measures are selectable by this reader. */
function metricPolicy(versionId: string) {
  const governed = findMetricVersionById(versionId)
  if (!governed?.version.permittedConsumers.includes('staff_self'))
    throw new Error('Staff metric consumer is not approved')
  return sql`readings.definition_version_id = ${versionId} AND readings.source_policy IN (${sql.join(
    governed.version.sourcePolicyAllowlist.map((value) => sql`${value}`),
    sql`, `,
  )}) AND readings.data_quality = 'exact' AND readings.attribution_quality <> 'unresolved'`
}

/** Correction and projection cutoff fixes a day's rating figure, including late arrivals. */
function readingsSql(
  scope: Readonly<{ organizationId: string; propertyId: string }>,
  portalIds: readonly string[],
  version: string,
  start: Date,
  end: Date,
  cutoff: Date | null,
) {
  return sql`SELECT readings.portal_id, readings.event_at, ${effectiveReadingValue} AS value
    FROM metric_readings AS readings
    ${asOfCorrectionTipJoin(cutoff)}
    WHERE readings.organization_id = ${scope.organizationId} AND readings.property_id = ${scope.propertyId}::uuid AND readings.portal_id IN (${sql.join(
      portalIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
      AND ${metricPolicy(version)} AND readings.event_at >= ${start} AND readings.event_at < ${end} AND (${cutoff}::timestamptz IS NULL OR readings.recorded_at < ${cutoff}::timestamptz)`
}

/** How many ratings gave 1, 2, 3, 4 and 5 stars. */
export type StaffStarMix = readonly [number, number, number, number, number]

/**
 * What the period is set against when the Compare switch is on: the same
 * elapsed days of the one before (priorStaffWindow), with the Property-local
 * days of both so the words never work a day out from an instant.
 */
export type StaffResultsComparison = Readonly<{
  scans: number
  /** The compared window's bars, cut like the period's own; null for Today. */
  series?: StaffResultsSeries | null
  days: Readonly<{ start: string; end: string; compareStart: string; compareEnd: string }>
  /** Both star mixes, so the change in the average knows its own noise. Not for Today. */
  ratingMix?: StaffStarMix
  priorRatingMix?: StaffStarMix
}>

function averageOf(mix: StaffStarMix): number {
  const count = mix.reduce((total, stars) => total + stars, 0)
  return mix.reduce((total, stars, index) => total + stars * (index + 1), 0) / count
}

export type StaffResultsReader = Readonly<{
  results(
    scope: StaffResultsScope,
    period: StaffPeriod,
    compare?: boolean,
  ): Promise<
    Readonly<{
      scans: number
      series: StaffResultsSeries | null
      ratingCount?: number
      averageRating?: number
      ratingsCutoff?: string
      comparison?: StaffResultsComparison
    }>
  >
  scans(
    scope: StaffResultsScope,
    portalIds: readonly string[],
    period: StaffPeriod,
    /** The instant the period is measured at; `results` passes its own so its columns add up. */
    now?: Date,
  ): Promise<ReadonlyMap<string, number>>
  goals(
    scope: StaffResultsScope,
  ): Promise<
    readonly Readonly<{ id: string; name: string; target: number; scans: number }>[]
  >
}>

export function createStaffResultsReader(
  db: Database,
  clock: () => Date,
  queryGoal: (input: GovernedGoalMetricQuery) => Promise<GovernedGoalMetricResult>,
  targetsEnabled = false,
): StaffResultsReader {
  const readStarMix = async (
    scope: StaffResultsScope,
    start: Date,
    end: Date,
    cutoff: Date,
  ): Promise<StaffStarMix> => {
    const rows = await db.execute(
      sql`SELECT value::int AS stars, count(*)::int AS count FROM (${readingsSql(scope, [scope.portalId], METRIC_VERSION_IDS.portalRatingAnalytics, start, end, cutoff)}) counted WHERE value BETWEEN 1 AND 5 AND value = trunc(value) GROUP BY 1`,
    )
    const countOf = (stars: number) =>
      Number(rows.rows.find((row) => Number(row.stars) === stars)?.count ?? 0)
    return [countOf(1), countOf(2), countOf(3), countOf(4), countOf(5)]
  }
  /** A window's qualified scans for each Property day. */
  const dayScans = async (scope: StaffResultsScope, start: Date, end: Date) => {
    const days = await db.execute(
      sql`SELECT to_char(event_at AT TIME ZONE ${scope.timezone}::text, 'YYYY-MM-DD') AS day, COALESCE(sum(value), 0)::int AS scans FROM (${readingsSql(scope, [scope.portalId], METRIC_VERSION_IDS.qualifiedScanGoal, start, end, null)}) counted GROUP BY 1`,
    )
    return new Map(days.rows.map((row) => [String(row.day), Number(row.scans)]))
  }
  /** The same elapsed days of the period before, read as the period itself is. */
  const readComparison = async (
    scope: StaffResultsScope,
    period: StaffPeriod,
    window: StaffWindow,
    current: StaffResultsSeries | null,
    lastDay: string,
  ) => {
    const prior = priorStaffWindow(period, window, scope.timezone)
    const scansByDay = await dayScans(scope, prior.startAt, prior.endAt)
    const priorScans = [...scansByDay.values()].reduce((sum, scans) => sum + scans, 0)
    const series = staffComparedSeries(
      current,
      lastDay,
      prior,
      scope.timezone,
      scansByDay,
    )
    const local = (range: Readonly<{ startAt: Date; endAt: Date }>) =>
      localDayRange(range.startAt, range.endAt, scope.timezone)
    const { start, end } = local(window)
    const compared = local(prior)
    const days = {
      start,
      end,
      compareStart: compared.start,
      compareEnd: compared.end,
    }
    if (period === 'today') return { comparison: { scans: priorScans, days, series } }
    const priorEnd = period === 'last_month' ? prior.endAt : prior.ratingsCutoff
    return {
      comparison: {
        scans: priorScans,
        days,
        series,
        priorRatingMix: await readStarMix(
          scope,
          prior.startAt,
          priorEnd,
          prior.ratingsCutoff,
        ),
      },
    }
  }
  const reader: StaffResultsReader = {
    scans: async (scope, portalIds, period, now = clock()) => {
      if (portalIds.length === 0) return new Map()
      const window = staffResultsWindow(now, scope.timezone, scope.countryCode, period)
      const result = await db.execute(
        sql`SELECT portal_id, COALESCE(sum(value), 0)::int AS scans FROM (${readingsSql(scope, portalIds, METRIC_VERSION_IDS.qualifiedScanGoal, window.startAt, window.endAt, null)}) counted GROUP BY portal_id`,
      )
      const values = new Map(
        result.rows.map((row) => [String(row.portal_id), Number(row.scans)]),
      )
      return new Map(portalIds.map((id) => [id, values.get(id) ?? 0]))
    },
    results: async (scope, period, compare = false) => {
      const now = clock()
      const window = staffResultsWindow(now, scope.timezone, scope.countryCode, period)
      const scans =
        (await reader.scans(scope, [scope.portalId], period, now)).get(scope.portalId) ??
        0
      const days =
        period === 'today'
          ? new Map<string, number>()
          : await dayScans(scope, window.startAt, window.endAt)
      const series = staffResultsSeries(
        now,
        scope.timezone,
        scope.countryCode,
        period,
        days,
      )
      const lastAt = period === 'last_month' ? new Date(window.endAt.getTime() - 1) : now
      const before = compare
        ? await readComparison(
            scope,
            period,
            window,
            series,
            localDateOf(lastAt, scope.timezone),
          )
        : undefined
      if (period === 'today') return { scans, series: null, ...before }
      const ratingsEnd = period === 'last_month' ? window.endAt : window.ratingsCutoff
      const mix = await readStarMix(
        scope,
        window.startAt,
        ratingsEnd,
        window.ratingsCutoff,
      )
      const count = mix.reduce((total, stars) => total + stars, 0)
      return {
        scans,
        series,
        ratingCount: count,
        ...(count >= PORTAL_AVERAGE_MIN_SAMPLE ? { averageRating: averageOf(mix) } : {}),
        ratingsCutoff: window.ratingsCutoff.toISOString(),
        ...(before ? { comparison: { ...before.comparison, ratingMix: mix } } : {}),
      }
    },
    goals: async (scope) =>
      targetsEnabled ? createStaffGoalsReader(db, clock, queryGoal)(scope) : [],
  }
  return reader
}
