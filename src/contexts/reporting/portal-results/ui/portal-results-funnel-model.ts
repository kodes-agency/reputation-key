// Portal results — how guests moved through the page, row by row: scans, those
// who rated, those who went on to Google, private notes, link taps. With the
// Compare switch on, the compared period stands beside each row, in grey and the change
// is given as a number (grey inside ordinary ups and downs). A share of the step
// before ("29% of scans") has its own change in percentage points, from 5
// guests in each period; below that the counts stand alone.
//
// When counting began part-way into the earlier period the rows read the days
// both periods have and say how many. Pure: the page draws it, tests pin it.

import { addLocalDays } from '#/shared/domain/local-days'
import { formatNumber } from '#/shared/format/format'
import {
  MIN_EVENTS,
  shareChange,
  type CountChange,
  type ShareChange,
} from '#/shared/domain/period/period-change'
import type {
  PortalAnalyticsData,
  PortalCountKPIValue,
} from '#/contexts/reporting/portal-results/contracts'
import { changeBasis, comparisonLabel, countDelta } from './portal-results-change'
import { formatDayRange } from './portal-results-window'

export type FunnelRowKey = 'scans' | 'ratings' | 'googleOpens' | 'notes' | 'taps'

export type FunnelRow = Readonly<{
  key: FunnelRowKey
  label: string
  /** The count, or null while it is not ready to be counted. */
  value: number | null
  /** "29% of scans": the share of the step before, in the period shown. */
  share: string | null
  /** The earlier period's count; null while comparing is off or it has none. */
  compared: number | null
  comparedShare: string | null
  change: CountChange | null
  shareChange: ShareChange | null
}>

export type Funnel = Readonly<{
  rows: readonly FunnelRow[]
  /** True while the Compare switch is on and an earlier period is read. */
  comparing: boolean
  /** "vs 1–30 Sep", or the days both periods have; null while not comparing. */
  label: string | null
  /** The days both periods have, when counting began part-way. */
  matchedDays: number | null
  /** "Grey bars: Aug 6 – Sep 2."; null while not comparing. */
  comparedSentence: string | null
  /** The compared days by name, "Aug 6 – Sep 2"; null while not comparing. */
  comparedName: string | null
}>

type Counts = Readonly<{
  scans: PortalCountKPIValue
  ratings: PortalCountKPIValue
  googleOpens: PortalCountKPIValue
  feedback: PortalCountKPIValue
}>

/**
 * "29% of scans", or "2 of 3 scans" while the step before has fewer than 5
 * guests, where a percentage would read as more than it is. Null when there
 * is nothing to take a share of.
 */
function shareText(part: number | null, total: number | null, of: string): string | null {
  if (part === null || total === null || total === 0 || part > total) return null
  return total < MIN_EVENTS
    ? `${part} of ${total} ${of}`
    : `${Math.round((part / total) * 100)}% of ${of}`
}

type Side = 'value' | 'priorValue'

function shareOf(
  counts: Counts,
  side: Side,
  step: 'ratings' | 'googleOpens',
): string | null {
  const part = counts[step][side]
  return step === 'ratings'
    ? shareText(part, counts.scans[side], 'scans')
    : shareText(part, counts.ratings[side], 'those who rated')
}

function shareChangeOf(counts: Counts, step: 'ratings' | 'googleOpens') {
  const whole = step === 'ratings' ? counts.scans : counts.ratings
  const part = counts[step]
  if (
    part.value === null ||
    part.priorValue === null ||
    whole.value === null ||
    whole.priorValue === null ||
    part.value > whole.value ||
    part.priorValue > whole.priorValue
  ) {
    return null
  }
  const change = shareChange(
    { count: part.value, total: whole.value },
    { count: part.priorValue, total: whole.priorValue },
  )
  return change.status === 'change' ? change : null
}

function row(
  key: Exclude<FunnelRowKey, 'taps'>,
  label: string,
  counts: Counts,
  comparing: boolean,
): FunnelRow {
  const kpi = key === 'notes' ? counts.feedback : counts[key]
  const step = key === 'ratings' || key === 'googleOpens' ? key : null
  return {
    key,
    label,
    value: kpi.value,
    share: step && shareOf(counts, 'value', step),
    compared: comparing ? kpi.priorValue : null,
    comparedShare: comparing && step ? shareOf(counts, 'priorValue', step) : null,
    change: comparing ? countDelta(kpi) : null,
    shareChange: comparing && step ? shareChangeOf(counts, step) : null,
  }
}

/** The days the grey bars hold: the ones both periods have, or the compared period. */
function comparedName(data: PortalAnalyticsData, matchedDays: number | null) {
  const { earlierDates, dataStartLocalDate } = data.periodView
  if (matchedDays !== null && dataStartLocalDate !== null) {
    const range = formatDayRange(
      dataStartLocalDate,
      addLocalDays(dataStartLocalDate, matchedDays - 1),
    )
    return `the same ${matchedDays} days, ${range}`
  }
  return earlierDates === null
    ? 'the period before'
    : formatDayRange(earlierDates.start, earlierDates.end)
}

export function funnelOf(data: PortalAnalyticsData): Funnel {
  const basis = changeBasis(data)
  const comparing = basis !== null
  const counts: Counts = basis?.kpis ?? data.kpis
  const taps = data.linkTaps
  const name = comparing ? comparedName(data, basis?.matchedDays ?? null) : null
  return {
    rows: [
      row('scans', 'Scans', counts, comparing),
      row('ratings', 'Rated', counts, comparing),
      row('googleOpens', 'Went to Google', counts, comparing),
      row('notes', 'Private notes', counts, comparing),
      ...(taps === null
        ? []
        : [
            {
              key: 'taps' as const,
              label: 'Link taps',
              value: taps.total,
              share: null,
              compared: null,
              comparedShare: null,
              change: null,
              shareChange: null,
            },
          ]),
    ],
    comparing,
    label: comparing ? comparisonLabel(data) : null,
    matchedDays: basis?.matchedDays ?? null,
    comparedSentence: name === null ? null : `Grey bars: ${name}.`,
    comparedName: name,
  }
}

/** A count as the table prints it: a dash while it is not ready. */
export const funnelCount = (value: number | null): string =>
  value === null ? '—' : formatNumber(value)
