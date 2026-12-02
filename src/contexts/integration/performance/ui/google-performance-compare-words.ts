// The key under a Google chart or band: the shown window first, the compared one second,
// each by its dates. The dates are the days the figures rest on, so when Google is late
// both chips carry the matched dates, never the whole window.
import {
  compareKeyWords,
  type CompareKeyWords,
  type WindowDates,
} from '#/shared/domain/period/compare-window-words'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { googlePerformanceUsedDays } from './google-performance-words'

const windowOf = (dates: readonly string[]): WindowDates | null => {
  const start = dates[0]
  const end = dates[dates.length - 1]
  return start === undefined || end === undefined
    ? null
    : { startLocalDate: start, endLocalDate: end }
}

/** The page's own year, from the last day Google is confirmed for. */
const googlePerformanceThisYear = (report: PropertyGooglePerformanceReportV2): number =>
  Number(report.period.confirmedThroughLocalDate.slice(0, 4))

/** The two chips of the key; null while comparing is off or there is nothing to compare with. */
export function googlePerformanceKeyWords(
  report: PropertyGooglePerformanceReportV2,
): CompareKeyWords | null {
  if (report.comparison.status !== 'ready') return null
  const used = googlePerformanceUsedDays(report)
  const shown = windowOf(used.current)
  const compared = windowOf(used.comparison)
  if (shown === null || compared === null) return null
  return compareKeyWords(shown, compared, googlePerformanceThisYear(report))
}
