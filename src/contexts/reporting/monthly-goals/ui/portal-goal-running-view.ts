import { staffPortalCounts } from './portal-goal-staff-counts'
// The read owns pace, quiet days, reconciliation and each month's own measure, not the
// goal's latest measure. Keep pace wording in the shared pill.
import type { PortalGoalMeasure } from '#/contexts/reporting/monthly-goals/contracts'
import type {
  PortalGoalLastMonth,
  PortalGoalOfCard,
  PortalGoalRows,
  PortalGoalRunningMonth,
} from '#/contexts/reporting/monthly-goals/contracts'
import { formatNumber } from '#/shared/format/format'
import { countChange, type CountChange } from '#/shared/domain/period/period-change'
import { daysLeftWords } from './goal-live-view'
import {
  dayWords,
  monthName,
  monthNumberWords,
  portalGoalUnit,
} from './portal-goal-words'

/** What the card and the page lead with: what is left, or that the number is passed. */
export type PortalGoalHeadlineWords =
  | Readonly<{
      kind: 'left'
      /** "17" */
      count: string
      /** "more private ratings to reach" */
      words: string
      /** "40" */
      target: string
    }>
  | Readonly<{ kind: 'passed'; text: string }>

export type PortalGoalRunningWords =
  | Readonly<{
      kind: 'figure'
      /** "23 of 40" */
      figure: string
      /** "17 to go · 9 days left", or "Goal passed · 4 days left". The detail page's first tile reads it. */
      line: string
      passed: boolean
      /** U-C2, U-C3: "17 more private ratings to reach 40", or "Goal passed: 43 private ratings". */
      headline: PortalGoalHeadlineWords
      /** U-C4: "9 days left in November. About 2 a day gets you there.", or "Last day of November". */
      daysLine: string
    }>
  | Readonly<{
      kind: 'unreadable'
      /** "November · 45 private ratings": the month and its number, with no figure. */
      heading: string
      line: string
    }>

/** A month whose figure cannot be read, never a zero. */
export const MONTH_FIGURE_UNREADABLE = 'This month’s figure can’t be read right now.'

/**
 * U-C4: how long the month has to run, in its own name. "last day" is what
 * `daysLeftWords` calls the day with nothing after it.
 */
function daysLine(month: PortalGoalRunningMonth, left: number): string {
  const name = monthName(month.key)
  if (month.daysAfterToday < 1) return `Last day of ${name}`
  const days = `${daysLeftWords(month.daysAfterToday)} in ${name}`
  return left <= 0 ? days : `${days}. ${aDayWords(left, month.daysAfterToday + 1)}`
}

/**
 * "About 3 a day gets you there.": what is left over the days left, today included,
 * rounded up: rounded down, it would not get them there.
 */
function aDayWords(left: number, daysLeft: number): string {
  const perDay = left / Math.max(1, daysLeft)
  return perDay < 1
    ? 'Under 1 a day gets you there.'
    : `About ${formatNumber(Math.ceil(perDay))} a day gets you there.`
}

/**
 * U-C2 and U-C3: what is left to the number, in the unit of what is left
 * ("1 more private rating to reach 40"), or that the number is passed ("Goal passed: 43
 * private ratings").
 */
function headlineWords(
  measure: PortalGoalMeasure,
  value: number,
  target: number,
): PortalGoalHeadlineWords {
  if (value >= target) {
    return {
      kind: 'passed',
      text: `Goal passed: ${formatNumber(value)} ${portalGoalUnit(measure, value)}`,
    }
  }
  const left = target - value
  return {
    kind: 'left',
    count: formatNumber(left),
    words: `more ${portalGoalUnit(measure, left)} to reach`,
    target: formatNumber(target),
  }
}

/**
 * The month so far, in the measure it counts. A figure that cannot be
 * read says so and is never a zero.
 */
export function runningWords(month: PortalGoalRunningMonth): PortalGoalRunningWords {
  const { value, target, measure } = month
  if (value === null) {
    return {
      kind: 'unreadable',
      heading: monthNumberWords(measure, month.key, target),
      line: MONTH_FIGURE_UNREADABLE,
    }
  }
  const figure = `${formatNumber(value)} of ${formatNumber(target)}`
  const left = daysLeftWords(month.daysAfterToday)
  const passed = value >= target
  return {
    kind: 'figure',
    figure,
    line: passed
      ? `Goal passed · ${left}`
      : `${formatNumber(target - value)} to go · ${left}`,
    passed,
    headline: headlineWords(measure, value, target),
    daysLine: daysLine(month, target - value),
  }
}

export type PortalGoalPaceWords = Readonly<{
  /** "12 private ratings by Dec 9". */
  now: string
  /** "vs Nov 1–9": what the figure is set against. */
  label: string
  /** The change as a count and a percent; grey inside ordinary ups and downs. */
  change: CountChange
}>

/**
 * This month so far set against the same days of the month before (owner
 * decision 2026-12-01): "12 private ratings by Dec 9", "+3 · +33% vs Nov 1–9".
 * Nothing when the month before cannot be set against (the goal did not track
 * it, its measure differs, its figure cannot be read) or this month's figure
 * cannot be read, or when both are zero, which compares nothing.
 */
export function paceWords(month: PortalGoalRunningMonth): PortalGoalPaceWords | null {
  const same = month.sameDaysLastMonth
  if (!same || month.value === null) return null
  if (month.value === 0 && same.value === 0) return null
  const through = Number(same.lastDay.slice(8, 10))
  return {
    now: `${formatNumber(month.value)} ${portalGoalUnit(month.measure, month.value)} by ${dayWords(same.thisDay)}`,
    label: `vs ${monthName(same.lastDay.slice(0, 7)).slice(0, 3)} ${through === 1 ? 1 : `1–${through}`}`,
    change: countChange(month.value, same.value),
  }
}

export type PortalGoalCountRow = Readonly<{ key: string; name: string; count: string }>

export type PortalGoalCountsWords =
  | Readonly<{
      kind: 'rows'
      heading: string
      /** Each published Portal in the read's name order, then "Other portals". */
      rows: readonly PortalGoalCountRow[]
    }>
  | Readonly<{
      kind: 'sentence'
      text: string
      /** "See each", to every Portal's count on the goal's page; null when all are named. */
      seeEach: string | null
    }>

/**
 * What each Portal brought in, plain counts in the read's name
 * order, never sorted and with no bars; "Other portals" only when
 * something came from them. One Portal that brought in all of it is named, and
 * from 5 Portals the card says how many, with "See each" to the goal's page.
 */
export function portalCountsWords(rows: PortalGoalRows): PortalGoalCountsWords {
  if (rows.kind === 'one') {
    return { kind: 'sentence', text: `All from ${rows.name}.`, seeEach: null }
  }
  if (rows.kind === 'many') {
    return {
      kind: 'sentence',
      text: `From ${formatNumber(rows.count)} portals`,
      seeEach: 'See each',
    }
  }
  const listed: PortalGoalCountRow[] = staffPortalCounts(rows.portals).map(
    ({ portalId, name, count }) => ({
      key: portalId,
      name,
      count: formatNumber(count),
    }),
  )
  return {
    kind: 'rows',
    heading: 'From your portals',
    rows:
      rows.elsewhere > 0
        ? [
            ...listed,
            {
              key: 'elsewhere',
              name: 'Other portals',
              count: formatNumber(rows.elsewhere),
            },
          ]
        : listed,
  }
}

/** A stopped goal still counts to the end of its month. */
export function stoppedWords(
  stopped: NonNullable<PortalGoalOfCard['stopped']>,
  monthKey: string,
): string {
  const when = stopped.on === null ? 'Stopped.' : `Stopped on ${dayWords(stopped.on)}.`
  return `${when} ${monthName(monthKey)} still counts to ${dayWords(stopped.monthEnd)}.`
}

/** What the last readings are called while a month is read: "ratings", "scans". */
const LAST_READINGS: Readonly<Record<PortalGoalMeasure, string>> = {
  portal_rating_count: 'ratings',
  qualified_scans: 'scans',
}

/**
 * The month before, in what it counted, while its last readings
 * are counted (with the day its final figure is due, until that day has gone),
 * then met (with a check) or not met (neutral, never red). A month with no
 * usable result says nothing here.
 */
export function lastMonthWords(
  lastMonth: PortalGoalLastMonth,
): Readonly<{ text: string; met: boolean }> | null {
  const name = monthName(lastMonth.key)
  if (lastMonth.outcome === 'updating') {
    const counting = `${name}: counting the last ${LAST_READINGS[lastMonth.measure]}.`
    return {
      text:
        lastMonth.finalOn === null
          ? counting
          : `${counting} Final figure on ${dayWords(lastMonth.finalOn)}.`,
      met: false,
    }
  }
  if (lastMonth.outcome === 'unavailable' || lastMonth.value === null) return null
  const result = `${formatNumber(lastMonth.value)} of ${formatNumber(lastMonth.target)}`
  return lastMonth.outcome === 'met'
    ? { text: `${name} met: ${result}`, met: true }
    : { text: `${name}: ${result} · not met`, met: false }
}
