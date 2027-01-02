// Read live progress through the same authorized `progressOf` as each goal's page;
// never store it as a result or replace an unreadable figure with zero.
// Only active goals have a line. Single subjects get a figure and count pace;
// several count subjects get a below-pace count, while averages or oversized
// subject sets get only the subject count.
// Batch governed snapshots, including outbox completeness, for all live figures.

import type { GoalListProgress } from './contracts'
export type { GoalListProgress } from './contracts'

import { calendarPeriodRange } from '#/shared/domain/period-range'
import type { GoalSubject } from '../domain/goal-program'
import { goalMonthDays, goalPace } from '../domain/goal-pace'
import type {
  GovernedGoalMetricQuery,
  GovernedGoalMetricResult,
} from '../readings/query-goal-metric.server'
import type { GoalProgramBundle } from '../application/ports/goal-program.repository'
import {
  MAX_GOAL_PROGRAM_PROGRESS_SUBJECTS,
  progressPlanOf,
  subjectMonthQuery,
  readingOf,
  subjectsInForce,
  type GoalProgress,
  type GoalProgressDeps,
  type GoalProgressReading,
} from './goal-progress.server'
import type { GoalActor } from '../application/use-cases/goal-program-shared'

/** The governed batch read the list's figures come from. */
export type GoalListProgressMetrics = Readonly<{
  queryGoalMetrics: (
    queries: readonly GovernedGoalMetricQuery[],
  ) => Promise<readonly GovernedGoalMetricResult[]>
}>

/** The most figures one Goals page reads; past it a goal carries no live line. */
export const MAX_GOAL_LIST_PROGRESS_READS = 60

type CountingReading = Exclude<GoalProgressReading, Readonly<{ kind: 'not_started' }>>

export type GoalListProgressInput = Readonly<{ propertyId: string }>

export type GoalListProgressReader = (
  input: GoalListProgressInput,
  actor: GoalActor,
) => Promise<readonly GoalListProgress[]>

type Planned = Readonly<{
  bundle: GoalProgramBundle
  subjects: readonly GoalSubject[]
  /** The subjects to read a figure for; none for a goal that needs only their number. */
  reads: readonly GoalSubject[]
}>

function subjectsToRead(
  bundle: GoalProgramBundle,
  subjects: readonly GoalSubject[],
): readonly GoalSubject[] {
  if (subjects.length === 1) return subjects
  if (bundle.version.metric === 'portal_rating_average') return []
  return subjects.length <= MAX_GOAL_PROGRAM_PROGRESS_SUBJECTS ? subjects : []
}

/** The active goals that count a month, in list order, while the page can read them. */
function planPage(programs: readonly GoalProgramBundle[], now: Date): readonly Planned[] {
  const planned: Planned[] = []
  let used = 0
  for (const bundle of programs) {
    if (bundle.program.status !== 'active') continue
    const subjects = subjectsInForce(bundle, now)
    if (subjects.length === 0) continue
    const reads = subjectsToRead(bundle, subjects)
    if (used + reads.length > MAX_GOAL_LIST_PROGRESS_READS) continue
    used += reads.length
    planned.push({ bundle, subjects, reads })
  }
  return planned
}

/** `run` over `items` with at most `limit` in flight, results in the order of `items`. */
export async function inParallel<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<readonly R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await run(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

function isCounting(reading: GoalProgressReading): reading is CountingReading {
  return reading.kind !== 'not_started'
}

/** How many of a goal's subjects are below pace; null when none could be judged. */
function belowPaceOf(read: readonly GoalProgress[], now: Date): number | null {
  const states = read.flatMap((progress) =>
    progress.reading.kind === 'live'
      ? [
          goalPace({
            metric: progress.metric,
            value: progress.reading.value,
            target: progress.targetValue,
            period: progress.period,
            now,
            timezone: progress.timezone,
          }).state,
        ]
      : [],
  )
  const judged = states.filter((state) => state === 'behind' || state === 'on_pace')
  return judged.length === 0 ? null : judged.filter((state) => state === 'behind').length
}

function entryOf(
  plan: Planned,
  read: readonly GoalProgress[],
  now: Date,
): GoalListProgress | null {
  const { bundle, subjects } = plan
  const first = read[0]
  const period = first
    ? first.period
    : calendarPeriodRange(now, bundle.version.propertyTimezone, 'monthly')
  const timezone = first ? first.timezone : bundle.version.propertyTimezone
  const days = goalMonthDays(period, now, timezone)
  const base = {
    programId: bundle.program.id,
    metric: first ? first.metric : bundle.version.metric,
    subjectCount: subjects.length,
    daysLeft: days.daysLeft,
  }
  if (subjects.length > 1) {
    return { ...base, month: null, belowPace: belowPaceOf(read, now) }
  }
  if (!first || !isCounting(first.reading)) return null
  return {
    ...base,
    month: {
      reading: first.reading,
      targetValue: first.targetValue,
      steadyShare: days.elapsedDays / days.totalDays,
    },
    belowPace: belowPaceOf(read, now),
  }
}

/**
 * The month so far of each of `programs` that is active, in their order: the
 * Goals list's, or the other Portal goals on the Monthly portal goal's page.
 */
export async function listProgressOf(
  deps: Readonly<{ metrics: GoalListProgressMetrics }>,
  programs: readonly GoalProgramBundle[],
  now: Date,
  actor: GoalActor,
): Promise<readonly GoalListProgress[]> {
  const plans = planPage(programs, now)
  const requests = plans.flatMap((plan) =>
    plan.reads.map((subject) => ({ plan, subject })),
  )
  const plannedFigures = requests.flatMap(({ plan, subject }) => {
    const figure = progressPlanOf(plan.bundle, subject, 'active', now)
    return figure ? [{ plan, subject, figure }] : []
  })
  const queries = plannedFigures.map(({ subject, figure }) =>
    subjectMonthQuery(figure.version, subject, figure.progress.period, actor),
  )
  const readings = await deps.metrics.queryGoalMetrics(queries)
  const figures = plannedFigures.map(({ plan, subject, figure }, index) => {
    const result = readings[index]
    if (!result) throw new Error('Goal metric batch returned incomplete figures')
    return {
      plan,
      subject,
      version: figure.version.version,
      progress: { ...figure.progress, reading: readingOf(figure.version, result) },
    }
  })
  return plans.flatMap((plan) => {
    const owned = figures.filter(({ plan: owner }) => owner === plan)
    const entry = entryOf(
      plan,
      owned.map(({ progress }) => progress),
      now,
    )
    if (!entry) return []
    // Keep each subject separate in the results matrix. The same bounded
    // governed read supplies the pace and this month's provisional figures.
    const readings = owned.flatMap(({ subject, version, progress }) => {
      const { reading, period, targetValue } = progress
      if (!isCounting(reading)) return []
      const days = goalMonthDays(period, now, progress.timezone)
      return [
        {
          subject,
          version,
          period,
          targetValue,
          reading,
          belowPace: belowPaceOf([progress], now),
          steadyShare: days.elapsedDays / days.totalDays,
        },
      ]
    })
    return readings.length === 0 ? [entry] : [{ ...entry, readings }]
  })
}

/** The month so far of each active goal of a Property, for the Goals list. */
export function createGoalListProgressReader(
  deps: Pick<GoalProgressDeps, 'reads' | 'now'> &
    Readonly<{ metrics: GoalListProgressMetrics }>,
): GoalListProgressReader {
  return async (input, actor) => {
    const programs = await deps.reads.list(input.propertyId, actor)
    return listProgressOf(deps, programs, deps.now(), actor)
  }
}
