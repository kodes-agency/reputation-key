// What the capacity load test reads back from the database to say how fast
// analyses settled. The database is the record: a settlement row is written in
// the transaction that settles the review into its Property's aggregate, so
// counting those rows counts analyses that finished, not calls that were made.

import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { LOAD_ORGANIZATION_PREFIX } from './capacity-seed.test-fixtures'

const MINUTE_MILLIS = 60_000

/** The load test's own rows only, whichever organizations the scenario made. */
const LOAD_PATTERN = `${LOAD_ORGANIZATION_PREFIX}%`

/** Settlement times (epoch millis, ascending) of the given organizations, or of every load organization. */
export async function readSettlementTimes(
  db: Database,
  organizations?: readonly string[],
): Promise<number[]> {
  const result = await db.execute<{ at: string }>(
    organizations === undefined
      ? sql`SELECT (extract(epoch FROM settled_at) * 1000)::bigint::text AS at
            FROM ai_property_aggregate_settlements
            WHERE organization_id LIKE ${LOAD_PATTERN}
            ORDER BY settled_at`
      : sql`SELECT (extract(epoch FROM settled_at) * 1000)::bigint::text AS at
            FROM ai_property_aggregate_settlements
            WHERE organization_id = ANY(${`{${organizations.join(',')}}`}::text[])
            ORDER BY settled_at`,
  )
  return result.rows.map(({ at }) => Number(at))
}

export async function countSettled(
  db: Database,
  organizations?: readonly string[],
): Promise<number> {
  const result = await db.execute<{ count: string }>(
    organizations === undefined
      ? sql`SELECT count(*)::text AS count FROM ai_property_aggregate_settlements
            WHERE organization_id LIKE ${LOAD_PATTERN}`
      : sql`SELECT count(*)::text AS count FROM ai_property_aggregate_settlements
            WHERE organization_id = ANY(${`{${organizations.join(',')}}`}::text[])`,
  )
  return Number(result.rows[0]?.count ?? 0)
}

/** Output rows the analyses stored: one per analysis whose result was accepted. */
export async function countStoredAnalyses(
  db: Database,
  organizations: readonly string[],
): Promise<number> {
  const result = await db.execute<{ count: string }>(sql`
    SELECT count(*)::text AS count FROM ai_review_analyses
    WHERE organization_id = ANY(${`{${organizations.join(',')}}`}::text[])
  `)
  return Number(result.rows[0]?.count ?? 0)
}

export type Sustained = Readonly<{
  /** Settlements per minute across the steady middle of the run. */
  perMinute: number
  /** How long that middle was, in minutes. */
  windowMinutes: number
  /** Settlements in the whole run, ramp and tail included. */
  total: number
}>

/**
 * The rate a run held once it was running: settlements between its 10th and
 * 90th percentile instants over the time between them. The ramp (the first
 * claims, the first enrollment pages) and the tail (the last few entries
 * draining alone) are left out, so the figure is what a long import sustains.
 * Zero when there are too few settlements to say.
 */
export function sustainedPerMinute(times: readonly number[]): Sustained {
  const total = times.length
  if (total < 10) return { perMinute: 0, windowMinutes: 0, total }
  const start = times[Math.floor(total * 0.1)] as number
  const end = times[Math.ceil(total * 0.9) - 1] as number
  const settledBetween = Math.ceil(total * 0.9) - Math.floor(total * 0.1) - 1
  const windowMinutes = (end - start) / MINUTE_MILLIS
  if (windowMinutes <= 0) return { perMinute: 0, windowMinutes: 0, total }
  return { perMinute: settledBetween / windowMinutes, windowMinutes, total }
}

/** The busiest whole minute (settlements in any 60 s window), for the ceiling check. */
export function peakInAMinute(times: readonly number[]): number {
  let peak = 0
  let from = 0
  for (let index = 0; index < times.length; index += 1) {
    while ((times[index] as number) - (times[from] as number) >= MINUTE_MILLIS) from += 1
    peak = Math.max(peak, index - from + 1)
  }
  return peak
}

/**
 * Polls until the predicate holds or the deadline passes; returns whether it
 * held. `onTick` sees every poll, for a scenario that samples while it waits.
 */
export async function waitUntil(
  predicate: () => Promise<boolean>,
  options: Readonly<{
    timeoutMillis: number
    pollMillis: number
    onTick?: () => Promise<void>
  }>,
): Promise<boolean> {
  const deadline = Date.now() + options.timeoutMillis
  for (;;) {
    if (await predicate()) return true
    if (Date.now() >= deadline) return false
    await options.onTick?.()
    await new Promise<void>((resolve) => setTimeout(resolve, options.pollMillis))
  }
}

/**
 * A predicate for `waitUntil`: true once `target` analyses have settled, or once
 * the count has not moved for `stallMillis`, so a run that is stuck ends with
 * its numbers instead of waiting out its whole deadline. `latest()` is the last
 * count read.
 */
export function settledOrStalled(
  read: () => Promise<number>,
  target: number,
  stallMillis: number,
) {
  let latest = 0
  let movedAt = Date.now()
  return {
    latest: () => latest,
    async done(): Promise<boolean> {
      const count = await read()
      if (count !== latest) movedAt = Date.now()
      latest = count
      return count >= target || Date.now() - movedAt >= stallMillis
    },
  }
}

/** Settlements in each whole minute from the first one, as a compact series for the report. */
export function settledPerMinuteSeries(times: readonly number[]): number[] {
  const first = times[0]
  if (first === undefined) return []
  const series: number[] = []
  for (const time of times) {
    const minute = Math.floor((time - first) / MINUTE_MILLIS)
    series[minute] = (series[minute] ?? 0) + 1
  }
  return Array.from(series, (count) => count ?? 0)
}

/**
 * Settlements of the organization's reviews published after `sinceEpochMillis`:
 * the reviews of an age stage, counted the way the hand-out stages them.
 */
export async function countSettledPublishedAfter(
  db: Database,
  organization: string,
  sinceEpochMillis: number,
): Promise<number> {
  const result = await db.execute<{ count: string }>(sql`
    SELECT count(*)::text AS count
    FROM ai_property_aggregate_settlements AS settlement
    JOIN review_source_contents AS content ON content.review_id = settlement.review_id
    WHERE settlement.organization_id = ${organization}
      AND content.reviewed_at > to_timestamp(${sinceEpochMillis}::bigint / 1000.0)
  `)
  return Number(result.rows[0]?.count ?? 0)
}

/** Reviews of the organization published after `sinceEpochMillis`. */
export async function countPublishedAfter(
  db: Database,
  organization: string,
  sinceEpochMillis: number,
): Promise<number> {
  const result = await db.execute<{ count: string }>(sql`
    SELECT count(*)::text AS count FROM review_source_contents
    WHERE organization_id = ${organization}
      AND reviewed_at > to_timestamp(${sinceEpochMillis}::bigint / 1000.0)
  `)
  return Number(result.rows[0]?.count ?? 0)
}
