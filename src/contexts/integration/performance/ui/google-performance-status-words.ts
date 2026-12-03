// What the Google page says around its report: which dates are on screen, what
// is loading, the earlier dates a comparison reads, and what each refusal
// means. Dates come from the report's own windows, so the words and the figures
// cannot disagree. Pure.
import type {
  GooglePerformanceErrorCodeV2,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { isGooglePerformancePreset } from '#/shared/dashboard/google-performance-search'
import { isPeriodMonth } from '#/shared/domain/period/period-vocabulary'
import { monthKeyLabel, monthKeyName } from '#/shared/format/month-names'
import { planGooglePerformancePeriod } from '../contracts'
import {
  formatGooglePerformanceRange,
  googlePerformancePeriodLabel,
  type GooglePerformanceSelection,
} from './google-performance-period-words'

const yearOf = (localDate: string): number => Number(localDate.slice(0, 4))

/** "Nov 2 – Nov 29": the window on screen. */
export function googlePerformanceShownDates(
  report: PropertyGooglePerformanceReportV2,
): string {
  return formatGooglePerformanceRange(
    report.period.current,
    yearOf(report.period.confirmedThroughLocalDate),
  )
}

/** "Oct 5 – Nov 1": the window the comparison reads, with years when not this year's. */
export function googlePerformanceEarlierDates(
  report: PropertyGooglePerformanceReportV2,
): string {
  return report.period.comparison
    ? formatGooglePerformanceRange(
        report.period.comparison,
        yearOf(report.period.confirmedThroughLocalDate),
      )
    : ''
}

/** What is loading, as the start of "… loads": "October loads", "the last 28 days loads". */
function loadingClause(
  pending: GooglePerformanceSelection,
  shown: PropertyGooglePerformanceReportV2,
): string {
  const { confirmedThroughLocalDate } = shown.period
  const outcome = planGooglePerformancePeriod({
    period: pending.period,
    compare: pending.compare,
    confirmedThroughLocalDate,
  })
  if (pending.period !== shown.period.key) {
    const inProgress = outcome.status === 'planned' && outcome.plan.monthInProgress
    if (isGooglePerformancePreset(pending.period)) {
      return `the last ${googlePerformancePeriodLabel(pending.period, false)} loads`
    }
    if (inProgress) return `${googlePerformancePeriodLabel(pending.period, true)} loads`
    return `${pending.period.slice(0, 4) === String(yearOf(confirmedThroughLocalDate)) ? monthKeyName(pending.period) : monthKeyLabel(pending.period)} loads`
  }
  if (pending.compare === shown.period.compare) return 'fresh figures load'
  if (pending.compare === 'off') return 'this period on its own loads'
  if (isPeriodMonth(pending.compare)) return `${monthKeyLabel(pending.compare)} loads`
  if (pending.compare === 'last_year') {
    if (isGooglePerformancePreset(pending.period)) {
      return 'the same weekdays last year loads'
    }
    const [year = 0, month = 1] = pending.period.split('-').map(Number)
    return `${monthKeyLabel(`${year - 1}-${String(month).padStart(2, '0')}`)} loads`
  }
  // The comparison is named by its dates, never by its place in time.
  const dates =
    outcome.status === 'planned' && outcome.plan.comparison
      ? formatGooglePerformanceRange(
          outcome.plan.comparison,
          yearOf(confirmedThroughLocalDate),
        )
      : null
  return dates ? `${dates} loads` : 'the comparison loads'
}

/** The status line while the next period loads: "Still showing Nov 2 – 29 while October loads". */
export function googlePerformanceLoadingWords(
  pending: GooglePerformanceSelection,
  shown: PropertyGooglePerformanceReportV2,
): string {
  return `Still showing ${googlePerformanceShownDates(shown)} while ${loadingClause(pending, shown)}`
}

/** What a refusal means to the person reading, kept to the figures they still have. */
export function googlePerformanceErrorWords(code: GooglePerformanceErrorCodeV2): string {
  switch (code) {
    case 'rate_limited':
      return 'Google asked us to slow down.'
    case 'provider_timeout':
      return 'Google took too long to answer. The rest of your Dashboard is still current.'
    case 'provider_rejected':
      return 'Google could not authorize this report. Check the property connection.'
    case 'malformed_provider_response':
      return 'Google returned data that could not be safely displayed.'
    case 'stale_source':
      return 'The property connection changed while this report was loading.'
    case 'authorization_stale':
      return 'This live report needs a fresh authorization. Try again to request it.'
    case 'temporarily_unavailable':
      return 'Google Business Profile performance is temporarily unavailable.'
    case 'period_out_of_range':
      return 'Google does not keep figures for that period.'
    default:
      return 'This performance report could not be loaded. Try again.'
  }
}
