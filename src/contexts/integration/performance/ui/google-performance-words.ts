// Every sentence the three bands on a Property's Google page say, as pure
// functions of one V2 report. The server has already worked every change out
// (`google-performance-change.ts`); this file only words them.
//
// Rules the sentences keep:
// - The change is always shown, as a count and then a percent. Whether it is
//   news is a separate matter: only a move past ordinary ups and downs
//   (`change.noise` false) leads a headline, and a noise-level move keeps its
//   number in neutral ink.
// - Views are never "people": one person can count once a day on Search and
//   once on Maps.
// - Dates and numbers come from `#/shared/format`.
import type {
  GooglePerformanceChangeV2,
  GooglePerformanceMetricKey,
  GooglePerformanceWindow,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import {
  formatLocalDate,
  formatMonthName,
  formatMonthYear,
  formatNumber,
  formatSignedPercent,
} from '#/shared/format/format'
import { lengthRule, type LengthRule } from '#/shared/domain/period/period-length-rule'
import {
  sectionTotalTest,
  type SectionTotalTest,
} from '#/shared/domain/period/section-total-test'
import { googlePerformanceWindowDates, planGooglePerformancePeriod } from '../contracts'

const DASH = ' – '
const SEASONAL_DROP_PERCENT = -10
const SHARE_MOVE = 0.03
const MAPS_LEAN = 0.55
const PHONE_LEAN = 0.6
const SHORT_PERIOD_DAYS = 14
const TOP_WEEKDAY_TIE = 0.95
const FLAT_WEEKDAY = 1.08
const DAYS_IN_WEEK = 7

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const
/** Monday first, the order a week reads in. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

const PRESET_LABEL: Readonly<Record<string, string>> = {
  '7d': '7 days',
  '28d': '28 days',
  '91d': '3 months',
  '175d': '6 months',
}

const number = (value: number): string => formatNumber(Math.round(value))
const perDayNumber = (value: number): string =>
  formatNumber(value, { maximumFractionDigits: value < 100 ? 1 : 0 })

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0)

function listWords(items: readonly string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

const sentenceCase = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1)

// ── dates ─────────────────────────────────────────────────────────────────────

function dayWords(localDate: string, withYear: boolean): string {
  return formatLocalDate(localDate, { year: withYear }) ?? localDate
}

/** "Nov 2 – 29", "Oct 5 – Nov 1", or each end with its year when the years differ. */
export function googlePerformanceRangeWords(
  startLocalDate: string,
  endLocalDate: string,
  withYear = false,
): string {
  if (startLocalDate === endLocalDate) return dayWords(startLocalDate, withYear)
  const startYear = startLocalDate.slice(0, 4)
  if (startYear !== endLocalDate.slice(0, 4))
    return `${dayWords(startLocalDate, true)}${DASH}${dayWords(endLocalDate, true)}`
  const tail = withYear ? `, ${startYear}` : ''
  if (startLocalDate.slice(0, 7) === endLocalDate.slice(0, 7))
    return `${dayWords(startLocalDate, false)}${DASH}${Number(endLocalDate.slice(8))}${tail}`
  return `${dayWords(startLocalDate, false)}${DASH}${dayWords(endLocalDate, false)}${tail}`
}

const windowWords = (window: GooglePerformanceWindow, withYear = false): string =>
  googlePerformanceRangeWords(window.startLocalDate, window.endLocalDate, withYear)

function monthWords(localDate: string, withYear: boolean): string {
  const instant = `${localDate.slice(0, 7)}-01T00:00:00.000Z`
  return (
    (withYear ? formatMonthYear(instant, 'UTC') : formatMonthName(instant, 'UTC')) ??
    localDate
  )
}

// ── what a report holds ───────────────────────────────────────────────────────

export type GooglePerformanceFigures = Readonly<{
  /** The figure compared: the matching days when the windows do not line up. */
  current: number | null
  comparison: number | null
  change: GooglePerformanceChangeV2 | null
  /** Days Google returned for the current window. */
  days: number
  returned: boolean
}>

export function googlePerformanceFigures(
  report: PropertyGooglePerformanceReportV2,
  key: GooglePerformanceMetricKey,
): GooglePerformanceFigures {
  const metric = report.metrics.find((candidate) => candidate.key === key)
  if (!metric)
    return { current: null, comparison: null, change: null, days: 0, returned: false }
  const { change } = metric
  return {
    current: change ? change.current : metric.current.total,
    comparison: change ? change.comparison : null,
    change,
    days: metric.current.days,
    returned: metric.returned,
  }
}

function dailyOf(
  report: PropertyGooglePerformanceReportV2,
  key: GooglePerformanceMetricKey,
) {
  return report.daily.find((candidate) => candidate.key === key)
}

/** The page has a comparison to word: Google returned earlier days that line up. */
export function googlePerformanceComparisonReady(
  report: PropertyGooglePerformanceReportV2,
): boolean {
  return (
    report.comparison.status === 'ready' &&
    googlePerformanceFigures(report, 'views').change !== null
  )
}

/** The dates of the earlier window; none while comparing is off. */
function earlierDatesOf(report: PropertyGooglePerformanceReportV2): readonly string[] {
  return report.period.comparison
    ? googlePerformanceWindowDates(report.period.comparison)
    : []
}

export type GooglePerformanceUsedDays = Readonly<{
  current: readonly string[]
  comparison: readonly string[]
}>

/** The dates each side's figures rest on (views are the reference series). */
export function googlePerformanceUsedDays(
  report: PropertyGooglePerformanceReportV2,
): GooglePerformanceUsedDays {
  const daily = dailyOf(report, 'views')
  const currentDates = googlePerformanceWindowDates(report.period.current)
  const comparisonDates = earlierDatesOf(report)
  const comparisonDaily = googlePerformanceComparisonReady(report)
    ? (daily?.comparison ?? null)
    : null
  const matching = report.metrics.find((m) => m.key === 'views')?.change?.basis
  if (matching !== 'matching_days') {
    // Each side keeps every day it has: a longer compared month is named whole.
    return {
      current: currentDates.filter((_, offset) => daily?.current[offset] != null),
      comparison: comparisonDaily
        ? comparisonDates.filter((_, offset) => comparisonDaily[offset] != null)
        : [],
    }
  }
  const offsets = currentDates
    .map((_, offset) => offset)
    .filter(
      (offset) => daily?.current[offset] != null && comparisonDaily?.[offset] != null,
    )
  return {
    current: offsets.flatMap((offset) => currentDates[offset] ?? []),
    comparison: comparisonDaily
      ? offsets.flatMap((offset) => comparisonDates[offset] ?? [])
      : [],
  }
}

const firstAndLast = (dates: readonly string[]) =>
  [dates[0], dates[dates.length - 1]] as const

/** "Nov 2 – 29", the days a side's figures rest on. */
export function googlePerformanceUsedRange(
  dates: readonly string[],
  withYear = false,
): string {
  const [first, last] = firstAndLast(dates)
  return first && last ? googlePerformanceRangeWords(first, last, withYear) : ''
}

const crossesYear = (a: readonly string[], b: readonly string[]): boolean =>
  (a[0] ?? '').slice(0, 4) !== (b[0] ?? '').slice(0, 4)

/** Whether the comparison range names its year: another year than the current days. */
export function googlePerformanceComparisonYearShown(
  used: GooglePerformanceUsedDays,
): boolean {
  return crossesYear(used.current, used.comparison)
}

// ── the baseline, in words ────────────────────────────────────────────────────

function periodLabel(report: PropertyGooglePerformanceReportV2): string {
  const { period } = report
  if (period.kind === 'preset')
    return PRESET_LABEL[period.key] ?? `${period.current.dayCount} days`
  const name = monthWords(period.current.startLocalDate, false)
  return period.monthInProgress ? `${name} so far` : name
}

function comparisonMonthShown(report: PropertyGooglePerformanceReportV2): boolean {
  const earlier = report.period.comparison
  return (
    report.comparison.kind === 'last_year' ||
    (earlier !== null &&
      earlier.startLocalDate.slice(0, 4) !==
        report.period.current.startLocalDate.slice(0, 4))
  )
}

/** "in October", "the same weekdays last year", "the 28 days before". */
function googlePerformanceBeforeWords(report: PropertyGooglePerformanceReportV2): string {
  const earlier = report.period.comparison
  if (earlier === null) return ''
  if (report.period.kind === 'month')
    return `in ${monthWords(earlier.startLocalDate, comparisonMonthShown(report))}`
  return report.comparison.kind === 'last_year'
    ? 'the same weekdays last year'
    : `the ${periodLabel(report)} before`
}

/** The baseline as a noun: "October", "last year", "the 28 days before". */
export function googlePerformanceBaselineNoun(
  report: PropertyGooglePerformanceReportV2,
): string {
  const earlier = report.period.comparison
  if (earlier === null) return ''
  if (report.period.kind === 'month')
    return monthWords(earlier.startLocalDate, comparisonMonthShown(report))
  return report.comparison.kind === 'last_year'
    ? 'last year'
    : `the ${periodLabel(report)} before`
}

/** The one wording for a comparison that failed: "Last year didn't load". */
export function googlePerformanceDidNotLoad(
  report: PropertyGooglePerformanceReportV2,
): string {
  const noun = googlePerformanceBaselineNoun(report)
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} didn’t load`
}

const earlierRange = (report: PropertyGooglePerformanceReportV2): string => {
  const earlier = report.period.comparison
  return earlier === null
    ? ''
    : windowWords(
        earlier,
        earlier.startLocalDate.slice(0, 4) !==
          report.period.confirmedThroughLocalDate.slice(0, 4),
      )
}

/** Whether the two windows have different lengths and their totals are compared whole. */
export function googlePerformanceLengthsDiffer(
  report: PropertyGooglePerformanceReportV2,
  change: GooglePerformanceChangeV2 | null,
): boolean {
  return (
    change?.basis === 'all_days' &&
    report.period.comparison !== null &&
    report.period.current.dayCount !== report.period.comparison.dayCount
  )
}

// ── a change ──────────────────────────────────────────────────────────────────

const googlePerformancePercentWords = formatSignedPercent

function changeTail(change: GooglePerformanceChangeV2, comparedName: string): string {
  if (change.diff === 0) return ', no change'
  return change.percent === null
    ? `, none in ${comparedName}`
    : `, ${googlePerformancePercentWords(change.percent)}`
}

// ── "Is your profile being seen more?" ────────────────────────────────────────

export type GooglePerformanceAnswer = Readonly<{
  answer: string
  tone: 'positive' | 'negative' | 'neutral'
}>

/** The length rule for two windows of different lengths, or null when they match. */
function googlePerformanceLengthRule(
  report: PropertyGooglePerformanceReportV2,
  change: GooglePerformanceChangeV2,
): LengthRule | null {
  const earlier = report.period.comparison
  if (earlier === null || !googlePerformanceLengthsDiffer(report, change)) return null
  return lengthRule(
    { total: change.current, days: report.period.current.dayCount },
    { total: change.comparison, days: earlier.dayCount },
  )
}

export function googlePerformanceViewsAnswer(
  report: PropertyGooglePerformanceReportV2,
): GooglePerformanceAnswer {
  const { current, change, days } = googlePerformanceFigures(report, 'views')
  if (days === 0 || current === null)
    return { answer: 'Google sent nothing', tone: 'neutral' }
  if (!change || report.comparison.status !== 'ready')
    return { answer: `${number(current)} profile views`, tone: 'neutral' }
  const noun = googlePerformanceBaselineNoun(report)
  if (change.diff === 0) return { answer: `No change from ${noun}`, tone: 'neutral' }
  const rule = googlePerformanceLengthRule(report, change)
  if (rule?.far && rule.perDayPercent !== null) {
    if (!rule.matters)
      return { answer: `Much like ${noun}, day for day`, tone: 'neutral' }
    const rate = Math.round(Math.abs(rule.perDayPercent))
    return {
      answer: `About ${rate}% ${rule.perDayPercent > 0 ? 'more' : 'fewer'} profile views a day than ${googlePerformanceBeforeWords(report)}`,
      tone: rule.perDayPercent > 0 ? 'positive' : 'negative',
    }
  }
  if (change.noise) return { answer: `Much like ${noun}`, tone: 'neutral' }
  return {
    answer: `${number(Math.abs(change.diff))} ${change.diff > 0 ? 'more' : 'fewer'} profile views`,
    tone: change.diff > 0 ? 'positive' : 'negative',
  }
}

/** The baseline a fixed-28-day tile names beside its change; says the days when only some line up. */
export function googlePerformanceTileBaseline(
  report: PropertyGooglePerformanceReportV2,
  change: GooglePerformanceChangeV2 | null,
): string {
  if (!change || report.comparison.status !== 'ready') return 'vs the 28 days before'
  return change.basis === 'matching_days'
    ? `vs the ${change.matchingDays} days Google has for both`
    : 'vs the 28 days before'
}

/** What a tile says when it has no change to show, naming the dates Google had nothing for. */
export function googlePerformanceTileNoChange(
  report: PropertyGooglePerformanceReportV2,
): string {
  if (report.comparison.status === 'failed') return googlePerformanceDidNotLoad(report)
  return `Google has no figures for ${earlierRange(report)}`
}

function noComparisonHint(
  report: PropertyGooglePerformanceReportV2,
  current: number,
  days: number,
): string {
  const perDay = `${number(current)} views, about ${number(current / Math.max(1, days))} a day.`
  if (report.comparison.status === 'off') return perDay
  if (report.comparison.status === 'failed')
    return `${perDay} ${googlePerformanceDidNotLoad(report)}, so there is nothing to compare with.`
  return `${perDay} Google has no figures for ${earlierRange(report)}, so there is nothing to compare with.`
}

export function googlePerformanceViewsHint(
  report: PropertyGooglePerformanceReportV2,
): string {
  const { current, comparison, change, days } = googlePerformanceFigures(report, 'views')
  if (days === 0 || current === null) return 'Google has no figures for this period yet.'
  if (
    !change ||
    comparison === null ||
    report.period.comparison === null ||
    report.comparison.status !== 'ready'
  )
    return noComparisonHint(report, current, days)
  const tail = changeTail(change, googlePerformanceBaselineNoun(report))
  if (googlePerformanceLengthsDiffer(report, change)) {
    const now = report.period.current.dayCount
    const before = report.period.comparison.dayCount
    const rule = googlePerformanceLengthRule(report, change)
    const perDay =
      rule?.far && rule.perDayPercent !== null
        ? ` A day: ${number(rule.shownPerDay)} against ${number(rule.comparedPerDay)}, ${googlePerformancePercentWords(rule.perDayPercent)} a day.`
        : ''
    return `${number(current)} in ${monthWords(report.period.current.startLocalDate, false)}’s ${now} days against ${number(comparison)} in ${googlePerformanceBaselineNoun(report)}’s ${before} days${tail}.${perDay}`
  }
  if (change.basis === 'matching_days')
    return `${number(current)} against ${number(comparison)} on the ${change.matchingDays} days Google has for both${tail}.`
  return `${number(current)} against ${number(comparison)} ${googlePerformanceBeforeWords(report)}${tail}.`
}

/**
 * Hotels swing with the seasons: a real drop of 10% or more against the period
 * before offers last year, where that year is inside what Google serves.
 */
export function googlePerformanceSeasonalNudge(
  report: PropertyGooglePerformanceReportV2,
): boolean {
  const { change } = googlePerformanceFigures(report, 'views')
  if (!change || change.noise || change.diff >= 0) return false
  if (change.percent === null || change.percent > SEASONAL_DROP_PERCENT) return false
  if (report.comparison.kind === 'last_year' || report.comparison.kind === 'month')
    return false
  if (report.comparison.status !== 'ready') return false
  const lastYear = planGooglePerformancePeriod({
    period: report.period.key,
    compare: 'last_year',
    confirmedThroughLocalDate: report.period.confirmedThroughLocalDate,
  })
  return lastYear.status === 'planned' && lastYear.plan.comparisonKind !== 'none'
}

export const GOOGLE_PERFORMANCE_SEASONAL_NUDGE = 'Hotels swing with the seasons.'
export const GOOGLE_PERFORMANCE_SEASONAL_ACTION = 'Compare with last year'

// ── busiest weekday ───────────────────────────────────────────────────────────

export type GooglePerformanceWeekdayColumn = Readonly<{
  weekday: number
  name: string
  short: string
  current: number | null
  comparison: number | null
}>

export type GooglePerformanceWeekdays = Readonly<{
  columns: readonly GooglePerformanceWeekdayColumn[]
  /** Weekdays that stand out, as `getUTCDay` numbers. */
  top: readonly number[]
  line: string
  /** Fewer than two weeks: the panel shows each day, not an average. */
  short: boolean
}>

const weekdayOf = (localDate: string): number =>
  new Date(`${localDate}T00:00:00Z`).getUTCDay()

function weekdayAverages(
  dates: readonly string[],
  values: readonly (number | null)[],
  keep: (offset: number) => boolean,
): ReadonlyMap<number, number> {
  const buckets = new Map<number, number[]>()
  dates.forEach((date, offset) => {
    const value = values[offset]
    if (value == null || !keep(offset)) return
    const day = weekdayOf(date)
    buckets.set(day, [...(buckets.get(day) ?? []), value])
  })
  return new Map([...buckets].map(([day, list]) => [day, sum(list) / list.length]))
}

export function googlePerformanceWeekdays(
  report: PropertyGooglePerformanceReportV2,
): GooglePerformanceWeekdays {
  const daily = dailyOf(report, 'views')
  const ready = googlePerformanceComparisonReady(report)
  const comparisonValues = ready ? (daily?.comparison ?? null) : null
  const matching =
    googlePerformanceFigures(report, 'views').change?.basis === 'matching_days'
  const currentValues = daily?.current ?? []
  const currentMean = weekdayAverages(
    googlePerformanceWindowDates(report.period.current),
    currentValues,
    (offset) => !matching || comparisonValues?.[offset] != null,
  )
  const comparisonMean = comparisonValues
    ? weekdayAverages(
        earlierDatesOf(report),
        comparisonValues,
        (offset) => !matching || currentValues[offset] != null,
      )
    : new Map<number, number>()
  const columns = WEEK_ORDER.map((weekday) => ({
    weekday,
    name: WEEKDAY_LONG[weekday] ?? '',
    short: WEEKDAY_SHORT[weekday] ?? '',
    current: currentMean.get(weekday) ?? null,
    comparison: comparisonMean.get(weekday) ?? null,
  }))
  const ranked = columns
    .filter((column) => column.current !== null)
    .sort((a, b) => (b.current ?? 0) - (a.current ?? 0))
  const used = googlePerformanceUsedDays(report).current.length
  const short = used < SHORT_PERIOD_DAYS
  const leader = ranked[0]?.current ?? 0
  const second = ranked[1]?.current ?? 0
  const topColumns =
    ranked.length > 1 && second >= leader * TOP_WEEKDAY_TIE
      ? ranked.slice(0, 2)
      : ranked.slice(0, 1)
  const mean = ranked.length
    ? sum(ranked.map((column) => column.current ?? 0)) / ranked.length
    : 0
  const flat = ranked.length > 1 && leader < mean * FLAT_WEEKDAY
  let line: string
  if (ranked.length < DAYS_IN_WEEK) line = 'Too few days for a weekday pattern'
  else if (flat) line = 'No weekday stands out'
  else if (short)
    line = `${listWords(topColumns.map((column) => column.name))} ${topColumns.length > 1 ? 'were' : 'was'} busiest`
  else line = `${listWords(topColumns.map((column) => `${column.name}s`))} are busiest`
  return {
    columns,
    top:
      flat || ranked.length < DAYS_IN_WEEK
        ? []
        : topColumns.map((column) => column.weekday),
    line,
    short,
  }
}

// ── "What did they do?" ───────────────────────────────────────────────────────

export type GooglePerformanceActionKey =
  'website' | 'calls' | 'directions' | 'messages' | 'bookings'

type ActionWords = Readonly<{
  key: GooglePerformanceActionKey
  name: string
  noun: string
  note: string
  short: string
}>

export const GOOGLE_PERFORMANCE_ACTIONS: readonly ActionWords[] = [
  {
    key: 'website',
    name: 'Website visits',
    noun: 'website visits',
    note: 'Taps on your website link',
    short: 'taps on your link',
  },
  {
    key: 'calls',
    name: 'Calls',
    noun: 'call taps',
    note: 'Taps on Call, not answered calls',
    short: 'taps on Call',
  },
  {
    key: 'directions',
    name: 'Directions',
    noun: 'directions',
    note: 'Asked Google for the way to you',
    short: 'asked the way',
  },
  {
    key: 'messages',
    name: 'Taps on Message',
    noun: 'taps on Message',
    note: 'Opened a message to you from your profile',
    short: 'taps on Message',
  },
  {
    key: 'bookings',
    name: 'Bookings',
    noun: 'bookings',
    note: 'Booked through Google',
    short: 'booked on Google',
  },
]

export type GooglePerformanceActionRow = ActionWords &
  Readonly<{
    current: number
    comparison: number | null
    change: GooglePerformanceChangeV2 | null
    /** Spoken: "12, 3 more (+33%) than 9 the 28 days before". */
    said: string
  }>

function saidOf(
  report: PropertyGooglePerformanceReportV2,
  current: number,
  comparison: number | null,
  change: GooglePerformanceChangeV2 | null,
): string {
  if (!change || comparison === null) return number(current)
  const how =
    change.diff === 0
      ? 'no change from'
      : `${number(Math.abs(change.diff))} ${change.diff > 0 ? 'more' : 'fewer'}${change.percent === null ? ` (none in ${googlePerformanceBaselineNoun(report)})` : ` (${googlePerformancePercentWords(change.percent)})`} than`
  return `${number(current)}, ${how} ${number(comparison)} ${googlePerformanceBeforeWords(report)}`
}

/** A row for each action Google returned that had any taps in either period. */
export function googlePerformanceActionRows(
  report: PropertyGooglePerformanceReportV2,
): readonly GooglePerformanceActionRow[] {
  return GOOGLE_PERFORMANCE_ACTIONS.flatMap((action) => {
    const figures = googlePerformanceFigures(report, action.key)
    if (!figures.returned || figures.current === null) return []
    if (figures.current === 0 && !figures.comparison) return []
    return [
      {
        ...action,
        current: figures.current,
        comparison: figures.comparison,
        change: figures.change,
        said: saidOf(report, figures.current, figures.comparison, figures.change),
      },
    ]
  })
}

/** The length rule for the actions section total, or null when the windows match in length. */
function googlePerformanceActionsLengthRule(
  report: PropertyGooglePerformanceReportV2,
  section: SectionTotalTest | null,
): LengthRule | null {
  const earlier = report.period.comparison
  if (section === null || earlier === null) return null
  if (
    !googlePerformanceLengthsDiffer(
      report,
      googlePerformanceFigures(report, 'views').change,
    )
  )
    return null
  return lengthRule(
    { total: section.total.current, days: report.period.current.dayCount },
    { total: section.total.comparison, days: earlier.dayCount },
  )
}

export function googlePerformanceActionsAnswer(
  report: PropertyGooglePerformanceReportV2,
  rows: readonly GooglePerformanceActionRow[],
): string {
  if (rows.length === 0) return 'No actions yet'
  if (!googlePerformanceComparisonReady(report))
    return listWords(
      [...rows]
        .sort((a, b) => b.current - a.current)
        .slice(0, 2)
        .map((row) => `${number(row.current)} ${row.noun}`),
    )
  const section = googlePerformanceSectionTest(rows)
  const rule = googlePerformanceActionsLengthRule(report, section)
  if (rule?.far && rule.perDayPercent !== null) {
    if (!rule.matters)
      return `Much like ${googlePerformanceBaselineNoun(report)}, day for day`
    const rate = Math.round(Math.abs(rule.perDayPercent))
    return `About ${rate}% ${rule.perDayPercent > 0 ? 'more' : 'fewer'} actions a day than ${googlePerformanceBeforeWords(report)}`
  }
  if (
    section !== null &&
    section.verdict !== 'rows_matter' &&
    section.verdict !== 'ordinary'
  )
    return googlePerformanceSectionAnswer(section)
  // Only moves past ordinary ups and downs lead, the biggest gap in people
  // first (not the biggest percent: 3 to 6 is not news).
  const movers = rows
    .filter((row) => row.change !== null && !row.change.noise && row.change.diff !== 0)
    .sort((a, b) => Math.abs(b.change?.diff ?? 0) - Math.abs(a.change?.diff ?? 0))
  const noun = googlePerformanceBaselineNoun(report)
  if (movers.length === 0)
    return rows.every((row) => row.change?.diff === 0)
      ? `No change from ${noun}`
      : `Much like ${noun}`
  const downs = movers.filter((row) => (row.change?.diff ?? 0) < 0).map((row) => row.noun)
  const ups = movers.filter((row) => (row.change?.diff ?? 0) > 0).map((row) => row.noun)
  const groups = [
    { items: downs, word: 'Fewer' },
    { items: ups, word: 'More' },
  ].filter((group) => group.items.length > 0)
  if ((movers[0]?.change?.diff ?? 0) > 0) groups.reverse()
  return groups
    .map(
      (group, index) =>
        `${index ? group.word.toLowerCase() : group.word} ${listWords(group.items)}`,
    )
    .join('; ')
}

/**
 * The tint of the actions headline: green or red only when the section total or
 * a row moved past ordinary ups and downs (decision 6), else none.
 */
export function googlePerformanceActionsTone(
  report: PropertyGooglePerformanceReportV2,
  rows: readonly GooglePerformanceActionRow[],
): GooglePerformanceAnswer['tone'] {
  if (rows.length === 0 || !googlePerformanceComparisonReady(report)) return 'neutral'
  const section = googlePerformanceSectionTest(rows)
  const rule = googlePerformanceActionsLengthRule(report, section)
  if (rule?.far && rule.perDayPercent !== null) {
    if (!rule.matters) return 'neutral'
    return rule.perDayPercent > 0 ? 'positive' : 'negative'
  }
  if (
    section !== null &&
    section.verdict !== 'rows_matter' &&
    section.verdict !== 'ordinary'
  )
    return section.total.diff > 0
      ? 'positive'
      : section.total.diff < 0
        ? 'negative'
        : 'neutral'
  const lead = [...rows]
    .filter((row) => row.change !== null && !row.change.noise && row.change.diff !== 0)
    .sort((a, b) => Math.abs(b.change?.diff ?? 0) - Math.abs(a.change?.diff ?? 0))[0]
  if (lead?.change == null) return 'neutral'
  return lead.change.diff > 0 ? 'positive' : 'negative'
}

/** The band's total tested beside each row (owner decision 6); null without two rows to add up. */
function googlePerformanceSectionTest(
  rows: readonly GooglePerformanceActionRow[],
): SectionTotalTest | null {
  const pairs = rows.flatMap((row) =>
    row.comparison === null ? [] : [{ current: row.current, comparison: row.comparison }],
  )
  return pairs.length < 2 ? null : sectionTotalTest(pairs)
}

function googlePerformanceSectionAnswer(section: SectionTotalTest): string {
  const { total, commonDirection, verdict } = section
  const lead =
    verdict === 'together'
      ? `A little ${commonDirection === 'up' ? 'more' : 'less'} of everything`
      : `${total.diff > 0 ? 'More' : 'Fewer'} actions overall`
  const percent =
    total.percent === null ? '' : ` (${googlePerformancePercentWords(total.percent)})`
  const diff = `${total.diff > 0 ? '+' : '−'}${number(Math.abs(total.diff))}`
  return `${lead} · ${number(total.current)} actions, ${diff}${percent}`
}

export function googlePerformanceActionsHint(
  report: PropertyGooglePerformanceReportV2,
  rows: readonly GooglePerformanceActionRow[] = [],
): string {
  const section = googlePerformanceComparisonReady(report)
    ? googlePerformanceSectionTest(rows)
    : null
  const together =
    section?.verdict === 'together'
      ? `Each alone is an ordinary move; together they are ${section.commonDirection === 'up' ? 'up' : 'down'}. `
      : ''
  const rule = googlePerformanceActionsLengthRule(report, section)
  const lengths =
    report.period.comparison === null || !googlePerformanceComparisonReady(report)
      ? ''
      : rule?.far
        ? `Actions a day: ${perDayNumber(rule.shownPerDay)} against ${perDayNumber(rule.comparedPerDay)}. `
        : googlePerformanceLengthsDiffer(
              report,
              googlePerformanceFigures(report, 'views').change,
            )
          ? `${report.period.current.dayCount} days against ${report.period.comparison.dayCount}: totals, not daily averages. `
          : ''
  return `${together}${lengths}Tap a row to see its days.`
}

// ── "How do they find you?" ───────────────────────────────────────────────────

export type GooglePerformanceShare = Readonly<{
  /** The first side's share of both, 0 to 1. */
  share: number
  /** The same share in the comparison, or null without one. */
  before: number | null
  first: number
  second: number
}>

export type GooglePerformanceDiscovery = Readonly<{
  maps: GooglePerformanceShare
  device: GooglePerformanceShare
  answer: string
  hint: string
}>

const shareOf = (first: number, second: number): number =>
  first + second > 0 ? first / (first + second) : 0

export const googlePerformancePercentOf = (share: number): string =>
  `${Math.round(share * 100)}%`

function shareFor(
  report: PropertyGooglePerformanceReportV2,
  firstKey: GooglePerformanceMetricKey,
  secondKey: GooglePerformanceMetricKey,
  ready: boolean,
): GooglePerformanceShare {
  const first = googlePerformanceFigures(report, firstKey)
  const second = googlePerformanceFigures(report, secondKey)
  const hasBefore = ready && first.comparison !== null && second.comparison !== null
  return {
    first: first.current ?? 0,
    second: second.current ?? 0,
    share: shareOf(first.current ?? 0, second.current ?? 0),
    before: hasBefore ? shareOf(first.comparison ?? 0, second.comparison ?? 0) : null,
  }
}

export function googlePerformanceDiscovery(
  report: PropertyGooglePerformanceReportV2,
): GooglePerformanceDiscovery {
  const ready = googlePerformanceComparisonReady(report)
  const maps = shareFor(report, 'views_maps', 'views_search', ready)
  const device = shareFor(report, 'views_phone', 'views_computer', ready)
  const where =
    maps.share >= MAPS_LEAN
      ? 'Mostly on Maps'
      : maps.share <= 1 - MAPS_LEAN
        ? 'Mostly on Search'
        : 'On Search and Maps alike'
  const from =
    device.share >= PHONE_LEAN
      ? ', from phones'
      : device.share <= 1 - PHONE_LEAN
        ? ', from computers'
        : ''
  return {
    maps,
    device,
    answer: `${where}${from}`,
    hint: discoveryHint(report, maps, device),
  }
}

function discoveryHint(
  report: PropertyGooglePerformanceReportV2,
  maps: GooglePerformanceShare,
  device: GooglePerformanceShare,
): string {
  if (maps.before === null || device.before === null)
    return `${number(maps.first)} views on Maps and ${number(maps.second)} on Search.`
  const moves: string[] = []
  if (Math.abs(maps.share - maps.before) >= SHARE_MOVE)
    moves.push(
      `Maps ${maps.share > maps.before ? 'up' : 'down'} from ${googlePerformancePercentOf(maps.before)}`,
    )
  if (Math.abs(device.share - device.before) >= SHARE_MOVE)
    moves.push(
      `phones ${device.share > device.before ? 'up' : 'down'} from ${googlePerformancePercentOf(device.before)}`,
    )
  if (moves.length > 0) return `${sentenceCase(moves.join('; '))}.`
  const pct = googlePerformancePercentOf
  if (pct(maps.share) === pct(maps.before) && pct(device.share) === pct(device.before))
    return `The same split as ${googlePerformanceBeforeWords(report)}.`
  return `Almost the same as ${googlePerformanceBeforeWords(report)}: Maps ${pct(maps.share)} against ${pct(maps.before)}, phones ${pct(device.share)} against ${pct(device.before)}.`
}
