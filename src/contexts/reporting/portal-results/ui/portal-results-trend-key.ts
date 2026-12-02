// Portal results — which days the trend's key names (VISUAL-SYSTEM §4, §8). Two
// whole windows are named by their dates. When counting began part-way into the
// compared window the key carries the days both sides counted, so no chip names
// days one side never had.
import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
import {
  compareKeyWords,
  type CompareKeyWords,
  type WindowDates,
} from '#/shared/domain/period/compare-window-words'
import type { TrendCompare } from './portal-results-trend-model'

export type TrendComparison = Readonly<{
  key: CompareKeyWords
  compare: TrendCompare
}>

/**
 * The two windows the trend sets side by side, or null while the Compare switch
 * is off or there is no compared window to draw.
 */
export function trendComparison(
  data: PortalAnalyticsData,
  thisYear: number,
): TrendComparison | null {
  const { start, end, compareStart, compareEnd } = data.localDays
  const { earlierState, matched } = data.periodView
  if (compareStart === null || compareEnd === null) return null
  if (earlierState !== 'full' && earlierState !== 'matched') return null
  const compared: WindowDates = { startLocalDate: compareStart, endLocalDate: compareEnd }
  const shown: WindowDates = { startLocalDate: start, endLocalDate: end }
  const compare: TrendCompare = { comparedStart: compareStart }
  if (earlierState === 'full' || matched === null) {
    return { key: compareKeyWords(shown, compared, thisYear), compare }
  }
  // Day k of the compared window sits against day k of the shown one.
  return {
    key: compareKeyWords(
      { startLocalDate: matched.shown.start, endLocalDate: matched.shown.end },
      { startLocalDate: matched.compared.start, endLocalDate: matched.compared.end },
      thisYear,
    ),
    compare,
  }
}
