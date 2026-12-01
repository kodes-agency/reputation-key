import {
  propertyWallClockAt,
  shiftPropertyLocalDays,
} from '#/shared/domain/property-calendar'
import { localMidnight } from '#/shared/domain/local-days'
import {
  PERIOD_PRESET_DAYS,
  isPeriodPreset,
} from '#/shared/domain/period/period-vocabulary'
import { priorStaffWindow } from '../domain/staff-results-window'
import { localDaysWindow, priorPeriodDates } from './time-range.server'
import type { PortalResultsTimeRange } from './get-portal-results-overview.server'

/**
 * The windows the Portals overview reads. The four presets of the period
 * control (7, 28, 91 and 175 days) end on the last whole day, as the Results
 * page does, so a strip and the page it links to give the same figures. The
 * older day counts and the calendar words read today so far.
 */
export function portalResultsWindow(
  preset: PortalResultsTimeRange,
  now: Date,
  timezone: string,
) {
  const day = propertyWallClockAt(now, timezone)
  if (isPeriodPreset(preset)) {
    return {
      startDate: localMidnight(
        day.year,
        day.month,
        day.day - PERIOD_PRESET_DAYS[preset],
        timezone,
      ),
      endDate: localMidnight(day.year, day.month, day.day, timezone),
    }
  }
  if (
    preset !== 'today' &&
    preset !== 'week' &&
    preset !== 'month' &&
    preset !== 'last-month'
  )
    return localDaysWindow(preset, now, timezone)
  if (preset === 'last-month')
    return {
      startDate: localMidnight(day.year, day.month - 1, 1, timezone),
      endDate: localMidnight(day.year, day.month, 1, timezone),
    }
  const weekday = new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay()
  const date =
    preset === 'month' ? 1 : preset === 'week' ? day.day - ((weekday + 6) % 7) : day.day
  return { startDate: localMidnight(day.year, day.month, date, timezone), endDate: now }
}

export function portalResultsPrior(
  preset: PortalResultsTimeRange,
  start: Date,
  end: Date,
  timezone: string,
) {
  if (isPeriodPreset(preset)) {
    return {
      priorStartDate: shiftPropertyLocalDays(
        start,
        -PERIOD_PRESET_DAYS[preset],
        timezone,
      ),
      priorEndDate: start,
    }
  }
  if (
    preset !== 'today' &&
    preset !== 'week' &&
    preset !== 'month' &&
    preset !== 'last-month'
  )
    return priorPeriodDates(preset, start, end, timezone)
  // The calendar words are set against the same elapsed days of the one before.
  const prior = priorStaffWindow(
    preset === 'last-month' ? 'last_month' : preset,
    { startAt: start, endAt: end, ratingsCutoff: end },
    timezone,
  )
  return { priorStartDate: prior.startAt, priorEndDate: prior.endAt }
}
