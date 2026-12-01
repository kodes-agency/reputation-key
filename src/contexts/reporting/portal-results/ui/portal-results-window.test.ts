import { describe, expect, it } from 'vitest'
import {
  PORTAL_OVERVIEW_RANGES,
  currentPeriodLabel,
  dayCount,
  formatDayRange,
  storedOverviewRange,
  windowCaption,
  windowFooter,
  zoneTimeLabel,
} from './portal-results-window'

describe('formatDayRange', () => {
  it('writes a range inside one month as "Sep 1 – Sep 30"', () => {
    expect(formatDayRange('2026-09-01', '2026-09-30')).toBe('Sep 1 – Sep 30')
  })

  it('names both months when the range crosses one', () => {
    expect(formatDayRange('2026-08-28', '2026-09-03')).toBe('Aug 28 – Sep 3')
  })

  it('adds the year only when the range crosses a year', () => {
    expect(formatDayRange('2025-12-28', '2026-01-03')).toBe('Dec 28, 2025 – Jan 3, 2026')
  })

  it('writes a single day as one date', () => {
    expect(formatDayRange('2026-09-30', '2026-09-30')).toBe('Sep 30')
  })

  it('does not depend on the reader locale for month names', () => {
    // en-GB prints "Sept"; the boards say "Sep".
    expect(formatDayRange('2026-09-01', '2026-09-07')).toBe('Sep 1 – Sep 7')
  })
})

describe('dayCount', () => {
  it('counts both ends of an inclusive local-day range', () => {
    expect(dayCount('2026-09-01', '2026-09-30')).toBe(30)
    expect(dayCount('2026-08-02', '2026-08-31')).toBe(30)
    expect(dayCount('2026-09-30', '2026-09-30')).toBe(1)
  })
})

describe('the window texts', () => {
  const days = {
    start: '2026-09-01',
    end: '2026-09-30',
    compareStart: '2026-08-02',
    compareEnd: '2026-08-31',
  }

  it('names the window and the Property zone it was cut in, as a place', () => {
    expect(windowCaption(days, 'Europe/Sofia')).toBe('Sep 1 – Sep 30, Sofia time')
    expect(windowCaption(days, 'America/New_York')).toBe('Sep 1 – Sep 30, New York time')
  })

  it('names the current period in the legend from the days the figures cover', () => {
    expect(currentPeriodLabel(days)).toBe('Last 30 days')
    const week = { ...days, start: '2026-09-24' }
    expect(currentPeriodLabel(week)).toBe('Last 7 days')
  })

  it('puts both periods and the floor of an average in the footer', () => {
    expect(windowFooter(days, 'Europe/Sofia')).toBe(
      'Sep 1 – Sep 30 against Aug 2 – Aug 31, Sofia time · A change in an average shows from 5 ratings in each period.',
    )
  })

  it('leaves the comparison out of the footer when it is off', () => {
    expect(
      windowFooter({ ...days, compareStart: null, compareEnd: null }, 'Europe/Sofia'),
    ).toBe('Sep 1 – Sep 30, Sofia time')
  })
})

describe('zoneTimeLabel', () => {
  it('names the place the way the guest page does, not the machine id', () => {
    expect(zoneTimeLabel('Europe/Sofia')).toBe('Sofia time')
    expect(zoneTimeLabel('America/New_York')).toBe('New York time')
    expect(zoneTimeLabel('America/Argentina/Buenos_Aires')).toBe('Buenos Aires time')
  })

  it('writes UTC and a fixed offset without a place name', () => {
    expect(zoneTimeLabel('UTC')).toBe('UTC time')
    expect(zoneTimeLabel('Etc/UTC')).toBe('UTC time')
    // POSIX sign: Etc/GMT-3 is three hours ahead of UTC.
    expect(zoneTimeLabel('Etc/GMT-3')).toBe('UTC+3 time')
  })
})

describe('the ranges the Portals overview offers', () => {
  it('are the four presets of the shared period control, worded as it words them', () => {
    expect(PORTAL_OVERVIEW_RANGES).toEqual([
      { value: '7d', label: '7 days' },
      { value: '28d', label: '28 days' },
      { value: '91d', label: '3 months' },
      { value: '175d', label: '6 months' },
    ])
  })

  it('keeps a remembered preset', () => {
    expect(storedOverviewRange('7d')).toBe('7d')
    expect(storedOverviewRange('28d')).toBe('28d')
    expect(storedOverviewRange('175d')).toBe('175d')
  })

  it('maps a choice kept before the shared control to the nearest preset', () => {
    expect(storedOverviewRange('30d')).toBe('28d')
    expect(storedOverviewRange('60d')).toBe('91d')
    expect(storedOverviewRange('90d')).toBe('91d')
    expect(storedOverviewRange('all')).toBe('175d')
  })

  it('opens on 28 days for nothing, or for something stale or hand-edited', () => {
    expect(storedOverviewRange(null)).toBe('28d')
    expect(storedOverviewRange('yesterday')).toBe('28d')
  })
})
