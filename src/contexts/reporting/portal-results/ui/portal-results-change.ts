// Portal results — how a measure changed against the earlier period, worked out
// from the figures the server read (owner decisions of 2026-11-30 and
// 2026-12-01). The change is always given while the Compare switch is on, as a
// number; it is grey, never news, inside ordinary ups and downs. Counts have no
// floor. An average gives its change from 5 ratings in each period; below that
// the page says the counts only. When counting began part-way into the earlier
// period the change is read over the days both periods have.
//
// Pure: the page, the funnel and the words read it, and tests pin it.

import { windowWords } from '#/shared/domain/period/compare-window-words'
import { addLocalDays } from '#/shared/domain/local-days'
import {
  averageChange,
  countChange,
  type AverageChange,
  type CountChange,
  type StarMix,
} from '#/shared/domain/period/period-change'
import type {
  PortalAnalyticsData,
  PortalCountKPIValue,
  PortalKPIs,
} from '#/contexts/reporting/portal-results/contracts'
import { dayCount, formatDayRange } from './portal-results-window'

type Distribution = PortalAnalyticsData['ratingDistribution']

/** The figures a change is read from: the whole periods, or the days both have. */
export type ChangeBasis = Readonly<{
  kpis: PortalKPIs
  ratingDistribution: Distribution
  priorRatingDistribution: Distribution
  /** The days both periods have, when counting began part-way; else null. */
  matchedDays: number | null
}>

/** Null while the Compare switch is off or there is no earlier period to read. */
export function changeBasis(data: PortalAnalyticsData): ChangeBasis | null {
  const { earlierState, matched } = data.periodView
  if (earlierState === 'matched' && matched !== null) {
    return {
      kpis: matched.kpis,
      ratingDistribution: matched.ratingDistribution,
      priorRatingDistribution: matched.priorRatingDistribution,
      matchedDays: matched.days,
    }
  }
  if (earlierState !== 'full') return null
  return {
    kpis: data.kpis,
    ratingDistribution: data.ratingDistribution,
    priorRatingDistribution: data.priorRatingDistribution,
    matchedDays: null,
  }
}

/** How many ratings gave each of 1 to 5 stars. */
export function starMixOf(distribution: Distribution): StarMix {
  const countOf = (stars: number): number =>
    distribution
      .filter((bucket) => bucket.stars === stars)
      .reduce((total, bucket) => total + bucket.count, 0)
  return [countOf(1), countOf(2), countOf(3), countOf(4), countOf(5)]
}

/** The change of a counted figure, or null when either period has no figure. */
export function countDelta(kpi: PortalCountKPIValue): CountChange | null {
  if (kpi.value === null || kpi.priorValue === null) return null
  return countChange(kpi.value, kpi.priorValue)
}

export type StarsChange =
  | Readonly<{ status: 'change'; change: AverageChange }>
  /** Below 5 ratings in a period: the counts, no average, no change. */
  | Readonly<{ status: 'counts_only'; now: number; before: number }>

export function starsChange(basis: ChangeBasis): StarsChange {
  const { avgRating } = basis.kpis
  const countsOnly: StarsChange = {
    status: 'counts_only',
    now: avgRating.sampleCount,
    before: avgRating.priorSampleCount,
  }
  if (avgRating.value === null || avgRating.priorValue === null) return countsOnly
  const change = averageChange(
    starMixOf(basis.ratingDistribution),
    starMixOf(basis.priorRatingDistribution),
  )
  return change.status === 'change' ? { status: 'change', change } : countsOnly
}

/**
 * The two windows a change over matched days compares, by their dates: the
 * shown days that line up ("Sep 17 – 30") against the compared days counting
 * has reached ("Aug 20 – Sep 2"). Null when the whole periods are compared.
 */
export function matchedWindows(
  data: PortalAnalyticsData,
): Readonly<{ shown: string; compared: string }> | null {
  const { earlierDates, dataStartLocalDate, matched } = data.periodView
  if (matched === null || dataStartLocalDate === null || earlierDates === null)
    return null
  const offset = dayCount(earlierDates.start, dataStartLocalDate) - 1
  const comparedEnd = addLocalDays(dataStartLocalDate, matched.days - 1)
  const shownStart = addLocalDays(data.localDays.start, offset)
  return {
    shown: windowWords({ startLocalDate: shownStart, endLocalDate: data.localDays.end }),
    compared: windowWords({
      startLocalDate: dataStartLocalDate,
      endLocalDate: comparedEnd,
    }),
  }
}

/** "vs Aug 6 – Sep 2": the compared days by their dates, never by their place in time. */
export function comparisonLabel(data: PortalAnalyticsData): string {
  const { earlierDates } = data.periodView
  const matched = matchedWindows(data)
  if (matched !== null) return `vs ${matched.compared}`
  if (earlierDates !== null) {
    return `vs ${formatDayRange(earlierDates.start, earlierDates.end)}`
  }
  const { compareStart, compareEnd } = data.localDays
  return compareStart !== null && compareEnd !== null
    ? `vs ${formatDayRange(compareStart, compareEnd)}`
    : 'vs the compared days'
}
