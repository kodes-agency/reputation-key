// Portal results — how a window is named on the page.
//
// The server cuts every window into Property-local calendar days and hands them
// over as `YYYY-MM-DD` (`localDays`), so nothing here works out a day from an
// instant and a zone. Month names are spelled from a fixed list: `Intl` prints
// "Sept" in some locales and the boards say "Sep".

import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
import type { PortalResultsTimeRange } from '#/contexts/reporting/portal-results/contracts'
import { RANGE_PRESET_LABELS } from '#/shared/dashboard/dashboard-range'
import { legacyRangeToPeriod } from '#/shared/domain/period/legacy-range'
import { PERIOD_PRESETS } from '#/shared/domain/period/period-vocabulary'
import { MIN_EVENTS } from '#/shared/domain/period/period-change'
import { describeTimezone } from '#/shared/format/timezone-display'

type LocalDays = NonNullable<PortalAnalyticsData['localDays']>

/**
 * The presets the Portals overview offers: the four of the shared period
 * control, worded from the shared table so they read as they do on the Results
 * page. Its own remembered choice, not the page's address (the overview has no
 * period in it).
 */
export const PORTAL_OVERVIEW_RANGES: ReadonlyArray<{
  value: PortalResultsTimeRange
  label: string
}> = PERIOD_PRESETS.map((value) => ({ value, label: RANGE_PRESET_LABELS[value] }))

/** Where the overview's range is remembered, in the browser. */
export const PORTAL_RESULTS_RANGE_STORAGE_KEY = 'portal-analytics-time-range'

const DEFAULT_OVERVIEW_RANGE = '28d' satisfies PortalResultsTimeRange

/**
 * A remembered range as the overview reads it. Choices kept before the shared
 * control (30, 60 and 90 days, All time) map to the nearest preset, and
 * anything unreadable opens on the default.
 */
export function storedOverviewRange(stored: string | null): PortalResultsTimeRange {
  return legacyRangeToPeriod(stored) ?? DEFAULT_OVERVIEW_RANGE
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

type Day = Readonly<{ year: number; month: number; day: number }>

function parseDay(localDate: string): Day {
  const [year = 0, month = 1, day = 1] = localDate.split('-').map(Number)
  return { year, month, day }
}

function monthName(month: number): string {
  return MONTHS[month - 1] ?? ''
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** "Mon": the same fixed spelling on every reader's device. */
export function weekdayName(localDate: string): string {
  return WEEKDAYS[new Date(utcDay(parseDay(localDate))).getUTCDay()] ?? ''
}

/** "1–30 Sep", "28 Aug – 3 Sep", or with years when the range crosses one. */
export function formatDayRange(startLocalDate: string, endLocalDate: string): string {
  const start = parseDay(startLocalDate)
  const end = parseDay(endLocalDate)
  if (startLocalDate === endLocalDate) return `${end.day} ${monthName(end.month)}`
  if (start.year !== end.year) {
    return `${start.day} ${monthName(start.month)} ${start.year} – ${end.day} ${monthName(end.month)} ${end.year}`
  }
  if (start.month !== end.month) {
    return `${start.day} ${monthName(start.month)} – ${end.day} ${monthName(end.month)}`
  }
  return `${start.day}–${end.day} ${monthName(end.month)}`
}

const MS_PER_DAY = 86_400_000

function utcDay({ year, month, day }: Day): number {
  return Date.UTC(year, month - 1, day)
}

/** Days in an inclusive range of local dates. */
export function dayCount(startLocalDate: string, endLocalDate: string): number {
  return (
    Math.round(
      (utcDay(parseDay(endLocalDate)) - utcDay(parseDay(startLocalDate))) / MS_PER_DAY,
    ) + 1
  )
}

/**
 * The zone as people say it: "Sofia time" for `Europe/Sofia`, the guest page's
 * words, never the machine id. A fixed-offset zone (`Etc/GMT-3`) has no place
 * name, so it is written as its offset.
 */
export function zoneTimeLabel(timezone: string): string {
  const { city, offset } = describeTimezone(timezone)
  const isFixedOffset = timezone.startsWith('Etc/GMT') && timezone !== 'Etc/GMT'
  return `${isFixedOffset && offset ? offset : city} time`
}

/** The window's own name: "1–30 Sep, Sofia time". */
export function windowCaption(days: LocalDays, timezone: string): string {
  return `${formatDayRange(days.start, days.end)}, ${zoneTimeLabel(timezone)}`
}

/** The current period as the legend names it: "Last 30 days", from the days the figures cover. */
export function currentPeriodLabel(days: LocalDays): string {
  return `Last ${dayCount(days.start, days.end)} days`
}

/** The footer line: both periods, the zone, and the floor an average's change needs. */
export function windowFooter(days: LocalDays, timezone: string): string {
  const zone = zoneTimeLabel(timezone)
  const current = formatDayRange(days.start, days.end)
  if (days.compareStart === null || days.compareEnd === null) {
    return `${current}, ${zone}`
  }
  const prior = formatDayRange(days.compareStart, days.compareEnd)
  return `${current} against ${prior}, ${zone} · A change in an average shows from ${MIN_EVENTS} ratings in each period.`
}
