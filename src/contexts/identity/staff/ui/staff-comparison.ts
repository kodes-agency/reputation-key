// Staff results set against the same elapsed days of the one before (owner
// decision 2026-12-01, Compare switch, default off). Pure: the Property-local
// days come from the server, so no day is worked out here from an instant and a
// zone. A count gives its change as a count and a percent (grey inside chance);
// an average gives its change in stars from 5 ratings in each period, and below
// that the counts only. Nothing compares one person with another.
import { formatMonthDay, formatNumber } from '#/shared/format/format'
import { windowDays } from '#/shared/domain/period/compare-window-words'
import { lengthRule } from '#/shared/domain/period/period-length-rule'
import {
  averageChange,
  countChange,
  type AverageChange,
  type CountChange,
  type StarMix,
} from '#/shared/domain/period/period-change'

export type StaffComparePeriod = 'today' | 'week' | 'month' | 'last_month'

/** Property-local days, `YYYY-MM-DD`, of the period and of what it is set against. */
export type StaffCompareDays = Readonly<{
  start: string
  end: string
  compareStart: string
  compareEnd: string
}>

/** The days a window and its comparison cover, or null while there is no comparison. */
export function compareDays(
  days:
    | Readonly<{
        start: string
        end: string
        compareStart: string | null
        compareEnd: string | null
      }>
    | undefined,
): StaffCompareDays | null {
  if (!days || days.compareStart === null || days.compareEnd === null) return null
  return {
    start: days.start,
    end: days.end,
    compareStart: days.compareStart,
    compareEnd: days.compareEnd,
  }
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

const weekdayOf = (localDate: string): string =>
  WEEKDAYS[new Date(`${localDate}T12:00:00Z`).getUTCDay()] ?? ''

const shortWeekday = (localDate: string): string => weekdayOf(localDate).slice(0, 3)

const dayName = (localDate: string): string =>
  formatMonthDay(`${localDate}T12:00:00Z`, 'UTC') ?? localDate

function dayRange(start: string, end: string): string {
  return start === end ? dayName(start) : `${dayName(start)} – ${dayName(end)}`
}

function weekdayRange(start: string, end: string): string {
  return start === end
    ? shortWeekday(start)
    : `${shortWeekday(start)}–${shortWeekday(end)}`
}

/** What the figures are set against, in a sentence a receptionist can read. */
export function staffCompareLine(
  period: StaffComparePeriod,
  days: StaffCompareDays,
): string {
  if (period === 'today') {
    return `Today so far, against the same time last ${weekdayOf(days.compareStart)}`
  }
  if (period === 'week') {
    return `This week so far, ${weekdayRange(days.start, days.end)}, against ${weekdayRange(days.compareStart, days.compareEnd)} last week`
  }
  if (period === 'month') {
    return `This month so far, ${dayRange(days.start, days.end)}, against ${dayRange(days.compareStart, days.compareEnd)}`
  }
  return `Last month, ${dayRange(days.start, days.end)}, against ${dayRange(days.compareStart, days.compareEnd)}`
}

/** The short baseline beside a change: "vs last week". */
export function staffCompareLabel(
  period: StaffComparePeriod,
  days: StaffCompareDays,
): string {
  if (period === 'today') return `vs last ${weekdayOf(days.compareStart)}`
  if (period === 'week') return 'vs last week'
  if (period === 'month') return 'vs last month'
  return 'vs the month before'
}

/** The compared days by name, for "none in Oct 1 – Oct 9": never their place in time. */
export function staffComparedName(
  period: StaffComparePeriod,
  days: StaffCompareDays,
): string {
  if (period === 'today') return `last ${weekdayOf(days.compareStart)}`
  return dayRange(days.compareStart, days.compareEnd)
}

/** The change of a counted figure, and the per-day rate when the two lengths are far apart. */
export type StaffCountChange = CountChange &
  Readonly<{ perDay: Readonly<{ shown: string; compared: string }> | null }>

/** "12", "1.4": a rate keeps a decimal only while it is small. */
const rateText = (rate: number): string =>
  formatNumber(rate, { maximumFractionDigits: rate < 10 ? 1 : 0 })

/**
 * The change of a counted figure (scans, ratings). Where the days differ by more
 * than 10% (this month so far against a shorter month) the per-day rate joins
 * the totals, and the arrow and colour need both to matter (owner decision 4,
 * 2026-12-02). Days are the Property-local days of both windows.
 */
export function staffCountChange(
  current: number,
  before: number,
  days?: StaffCompareDays,
): StaffCountChange {
  const change = countChange(current, before)
  if (days === undefined) return { ...change, perDay: null }
  const rule = lengthRule(
    {
      total: current,
      days: windowDays({ startLocalDate: days.start, endLocalDate: days.end }),
    },
    {
      total: before,
      days: windowDays({
        startLocalDate: days.compareStart,
        endLocalDate: days.compareEnd,
      }),
    },
  )
  return {
    ...change,
    noise: !rule.matters,
    perDay: rule.far
      ? { shown: rateText(rule.shownPerDay), compared: rateText(rule.comparedPerDay) }
      : null,
  }
}

export type StaffAverageChange =
  | Readonly<{ status: 'change'; change: AverageChange }>
  /** Below 5 ratings in a period: the counts ("3 ratings, 2 last week"), no average. */
  | Readonly<{ status: 'counts_only'; text: string }>

/** Why no average shows; said once beside the counts, not in every tile. */
export const STAFF_AVERAGE_NEEDS = 'The average shows from 5 ratings in each.'

/** Where the earlier period's count sits in a sentence: "2 last week". */
function earlierPhrase(period: StaffComparePeriod, days: StaffCompareDays): string {
  if (period === 'today') return `last ${weekdayOf(days.compareStart)}`
  if (period === 'week') return 'last week'
  if (period === 'month') return 'last month'
  return 'in the month before'
}

const counted = (count: number) =>
  `${formatNumber(count)} ${count === 1 ? 'rating' : 'ratings'}`

/** The change in the average, or the counts only below 5 ratings in either period. */
export function staffAverageChange(
  mix: StarMix,
  before: StarMix,
  period: StaffComparePeriod,
  days: StaffCompareDays,
): StaffAverageChange {
  const change = averageChange(mix, before)
  if (change.status === 'change') return { status: 'change', change }
  const now = counted(change.currentEvents)
  const then = formatNumber(change.comparisonEvents)
  return {
    status: 'counts_only',
    text: `${now}, ${then} ${earlierPhrase(period, days)}`,
  }
}
