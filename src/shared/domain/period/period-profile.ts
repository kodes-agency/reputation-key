// What differs between the sources that read one period. A profile is a small
// record, not an if-chain: the planner, the control and the address read it, and
// a source states its differences in one place.
import {
  isPeriodMonth,
  type Period,
  type PeriodCompare,
  type PeriodPreset,
} from './period-vocabulary'

export type PeriodDefaultCompare = Readonly<{
  preset: Extract<PeriodCompare, 'previous' | 'last_year'>
  month: Extract<PeriodCompare, 'month_before' | 'last_year'>
}>

export type PeriodProfile = Readonly<{
  /**
   * Where a window ends. `yesterday`: the Property-local day before today (data
   * that arrives with a lag; Ratings and Portal add "Today so far" as its own
   * line). `today`: the window includes today.
   */
  windowEnd: 'yesterday' | 'today'
  /**
   * How far back the source can be asked: the first day of the month this many
   * months before the month of the window's last day.
   */
  lookBackMonths: number
  /**
   * Whether "last year" can ever be offered. When false it is always disabled.
   * When true it is disabled, with its reason, until a year of history exists.
   */
  lastYear: boolean
  defaultPeriod: PeriodPreset
  /** The comparison each kind of period opens with. */
  defaultCompare: PeriodDefaultCompare
  words: Readonly<{
    /** Why a comparison cannot be had: "More than 18 months back". */
    comparisonUnavailable: string
    /** Why a comparison cannot be had yet: the source's data began too recently. */
    historyTooShort: string
    /** Why an older month cannot be picked: "Google keeps about 18 months". */
    monthsUnavailable: string
    /** Why the month being looked at cannot also be the one compared with. */
    monthIsShown: string
    /** Why a month that has not ended cannot be compared with yet. */
    monthInProgress: string
    /** Starts the reason for a month before the source began counting; the date follows. */
    beforeCounting: string
    /** The line under a month grid; "{first}" is the first month that can be picked. */
    monthGridNote: string
  }>
}>

/** The comparison a period opens with. */
export function defaultCompareOf(
  period: Period,
  defaults: PeriodDefaultCompare,
): PeriodCompare {
  return isPeriodMonth(period) ? defaults.month : defaults.preset
}

/** The Property Google page: confirmed yesterday, 18 months of history (ADR 0050 §10). */
export const GOOGLE_PERIOD_PROFILE: PeriodProfile = Object.freeze({
  windowEnd: 'yesterday',
  lookBackMonths: 18,
  lastYear: true,
  defaultPeriod: '28d',
  defaultCompare: Object.freeze({ preset: 'previous', month: 'month_before' }),
  words: Object.freeze({
    comparisonUnavailable: 'More than 18 months back',
    historyTooShort: 'Not enough history yet',
    monthsUnavailable: 'Google keeps about 18 months',
    monthIsShown: 'This is the month you are looking at',
    monthInProgress: 'Still in progress: pick it once the month ends',
    beforeCounting: 'Not counted before',
    monthGridNote:
      'Months from {first} on. If Google has nothing for one, the page says so.',
  }),
})

/**
 * A source RepKey holds itself (Ratings, Portal Results, Staff): windows end
 * yesterday and the look-back is the source's own, such as the 24 months its
 * readings are kept.
 */
export function firstPartyPeriodProfile(lookBackMonths: number): PeriodProfile {
  return Object.freeze({
    windowEnd: 'yesterday',
    lookBackMonths,
    lastYear: true,
    defaultPeriod: '28d',
    defaultCompare: Object.freeze({ preset: 'previous', month: 'month_before' }),
    words: Object.freeze({
      comparisonUnavailable: `More than ${lookBackMonths} months back`,
      historyTooShort: 'A year of history does not exist yet',
      monthsUnavailable: `Kept for ${lookBackMonths} months`,
      monthIsShown: 'This is the month you are looking at',
      monthInProgress: 'Still in progress: pick it once the month ends',
      beforeCounting: 'Not counted before',
      monthGridNote: 'Months from {first} on.',
    }),
  })
}
