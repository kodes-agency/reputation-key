// Portal results — what the page says about its period beyond the figures: how
// far the figures are counted, today so far, which days a handful of scans fell
// on, and why there is no earlier period to compare with. Plain words for a
// manager; every date is spelled from the fixed month list (`formatDayRange`).
//
// Pure, so the wording is pinned by tests.

import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
import { daysBetween } from '#/shared/domain/local-days'
import { formatNumber } from '#/shared/format/format'
import { formatDayRange } from './portal-results-window'

type PeriodView = PortalAnalyticsData['periodView']

const noun = (count: number, one: string, many: string): string =>
  `${formatNumber(count)} ${count === 1 ? one : many}`

/** "Counted through 31 Oct": the periods end on the last whole day. */
export function throughLine(view: PeriodView): string {
  return `Counted through ${formatDayRange(view.throughLocalDate, view.throughLocalDate)}`
}

/**
 * "Today so far: 3 scans · 1 rating · counted from tomorrow". Null when nothing
 * happened yet today, so a quiet morning does not add a line of zeros.
 */
export function todaySoFarLine(today: PeriodView['todaySoFar']): string | null {
  if (today === null) return null
  const parts = [
    today.scans > 0 ? noun(today.scans, 'scan', 'scans') : null,
    today.ratings > 0 ? noun(today.ratings, 'rating', 'ratings') : null,
    today.googleOpens > 0 ? `${formatNumber(today.googleOpens)} to Google` : null,
    today.notes > 0 ? noun(today.notes, 'private note', 'private notes') : null,
  ].filter((part): part is string => part !== null)
  return parts.length === 0
    ? null
    : `Today so far: ${parts.join(' · ')} · counted from tomorrow`
}

/** "3 Oct and 9 Oct": the days listed in order, the last one after "and". */
function dayList(days: readonly string[]): string {
  const names = days.map((day) => formatDayRange(day, day))
  const last = names.at(-1) ?? ''
  return names.length <= 1 ? last : `${names.slice(0, -1).join(', ')} and ${last}`
}

/** With a handful of scans, the days they fell on in place of a weekly pattern. */
export function scanDaysLine(days: readonly string[]): string {
  return days.length === 0
    ? 'Too few scans for a weekly pattern.'
    : `Scanned on ${dayList(days)}: too few for a weekly pattern.`
}

/** The first counted scan or rating, which is not necessarily the day the Portal went live. */
function countingBegan(view: PeriodView): string | null {
  return view.dataStartLocalDate === null
    ? null
    : formatDayRange(view.dataStartLocalDate, view.dataStartLocalDate)
}

/**
 * What to say about the earlier period when it is not read whole: counting
 * began part-way, or after it, or the comparison cannot be had. Null while it
 * is off or read whole.
 */
export function earlierNote(view: PeriodView): string | null {
  const began = countingBegan(view)
  if (view.earlierState === 'none_yet') {
    return began === null
      ? 'Nothing has been counted yet, so there are no counted days to compare with.'
      : `First scan or rating on ${began}: no counted days to compare with yet.`
  }
  if (view.earlierState === 'matched' && view.matched !== null && began !== null) {
    return `First scan or rating on ${began}, so the change is read over the same ${view.matched.days} days in both periods.`
  }
  if (view.earlierState === 'unavailable') {
    return view.compare === 'last_year'
      ? `Last year needs a year of records${began === null ? '' : `: first scan or rating on ${began}`}.`
      : 'That comparison reaches back further than the 24 months of readings kept.'
  }
  return null
}

/**
 * While Compare is off: when counting began inside the period, the figures
 * cover only part of it, and the page says how much. Null when the whole
 * period is counted, or when the earlier-period notes already say so.
 */
export function currentCoverageNote(
  view: PeriodView,
  currentStartLocalDate: string,
): string | null {
  const began = view.dataStartLocalDate
  if (view.earlierState !== 'off' || began === null) return null
  if (began <= currentStartLocalDate) return null
  const counted = daysBetween(began, view.throughLocalDate) + 1
  const days = daysBetween(currentStartLocalDate, view.throughLocalDate) + 1
  return counted < 1
    ? null
    : `First scan or rating on ${formatDayRange(began, began)}: ${counted} of these ${days} days are counted.`
}
