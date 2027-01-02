// The baseline of a Google comparison in words: what the earlier window is called,
// what a tile or headline says beside its change, and the seasonal nudge.
import type {
  GooglePerformanceChangeV2,
  GooglePerformanceWindow,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { formatSignedPercent, plural } from '#/shared/format/format'
import { lengthRule, type LengthRule } from '#/shared/domain/period/period-length-rule'
import { planGooglePerformancePeriod } from '../contracts'
import {
  googlePerformanceFigures,
  googlePerformanceRangeWords,
  googlePerformanceRateWords,
  monthWords,
  number,
} from './google-performance-words'

// ── the baseline, in words ────────────────────────────────────────────────────

const windowWords = (window: GooglePerformanceWindow, withYear = false): string =>
  googlePerformanceRangeWords(window.startLocalDate, window.endLocalDate, withYear)

const SEASONAL_DROP_PERCENT = -10

function comparisonMonthShown(report: PropertyGooglePerformanceReportV2): boolean {
  const earlier = report.period.comparison
  return (
    report.comparison.kind === 'last_year' ||
    (earlier !== null &&
      earlier.startLocalDate.slice(0, 4) !==
        report.period.current.startLocalDate.slice(0, 4))
  )
}

/**
 * The default 28 days keep "the 28 days before": the default comparison is
 * before, so its words stay (VISUAL-SYSTEM.md line 131: "A headline says 'than
 * in November' or 'than the 28 days before'"). Any other length names its dates.
 */
const DEFAULT_PREVIOUS_WORDS = 'the 28 days before'

function previousPeriodNoun(
  report: PropertyGooglePerformanceReportV2,
  earlier: GooglePerformanceWindow,
): string {
  return report.period.key === '28d'
    ? DEFAULT_PREVIOUS_WORDS
    : windowWords(earlier, comparisonMonthShown(report))
}

/** "in October", "the same weekdays last year", "the 28 days before", "in Oct 28 – Nov 3". */
export function googlePerformanceBeforeWords(
  report: PropertyGooglePerformanceReportV2,
): string {
  const earlier = report.period.comparison
  if (earlier === null) return ''
  if (report.period.kind === 'month')
    return `in ${monthWords(earlier.startLocalDate, comparisonMonthShown(report))}`
  return report.comparison.kind === 'last_year'
    ? 'the same weekdays last year'
    : report.period.key === '28d'
      ? DEFAULT_PREVIOUS_WORDS
      : `in ${windowWords(earlier, comparisonMonthShown(report))}`
}

/** The baseline as a noun: "October", "last year", "the 28 days before", "Oct 28 – Nov 3". */
export function googlePerformanceBaselineNoun(
  report: PropertyGooglePerformanceReportV2,
): string {
  const earlier = report.period.comparison
  if (earlier === null) return ''
  if (report.period.kind === 'month')
    return monthWords(earlier.startLocalDate, comparisonMonthShown(report))
  return report.comparison.kind === 'last_year'
    ? 'last year'
    : previousPeriodNoun(report, earlier)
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

export const googlePerformancePercentWords = formatSignedPercent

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
    ? `vs the same ${plural(change.matchingDays, 'day')} before`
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
  const rate = googlePerformanceRateWords(current, days)
  const said = rate === null ? [] : [`${rate.charAt(0).toUpperCase()}${rate.slice(1)}.`]
  if (report.comparison.status === 'failed')
    said.push(
      `${googlePerformanceDidNotLoad(report)}, so there is nothing to compare with.`,
    )
  else if (report.comparison.status !== 'off')
    said.push(
      `Google has no figures for ${earlierRange(report)}, so there is nothing to compare with.`,
    )
  return said.join(' ')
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
    return `${number(current)} against ${number(comparison)} on the ${plural(change.matchingDays, 'day')} Google has for both${tail}.`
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
