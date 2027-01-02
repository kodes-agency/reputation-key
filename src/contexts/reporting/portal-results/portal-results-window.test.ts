import { expect, it } from 'vitest'
import { portalResultsWindow, portalResultsPrior } from './portal-results-window.server'
const now = new Date('2026-11-03T10:00:00Z')
it('uses calendar months and the Property time zone', () => {
  expect(portalResultsWindow('month', now, 'Europe/Sofia')).toEqual({
    startDate: new Date('2026-10-31T22:00:00Z'),
    endDate: now,
  })
  expect(portalResultsWindow('last-month', now, 'Europe/Sofia')).toEqual({
    startDate: new Date('2026-09-30T21:00:00Z'),
    endDate: new Date('2026-10-31T22:00:00Z'),
  })
  expect(portalResultsWindow('week', now, 'Europe/Sofia').startDate).toEqual(
    new Date('2026-11-01T22:00:00Z'),
  )
  expect(portalResultsWindow('today', now, 'Europe/Sofia').startDate).toEqual(
    new Date('2026-11-02T22:00:00Z'),
  )
})
it('reads the control presets as whole days ending on the last whole day', () => {
  const dates = portalResultsWindow('28d', now, 'Europe/Sofia')
  expect(dates).toEqual({
    startDate: new Date('2026-10-05T21:00:00Z'),
    endDate: new Date('2026-11-02T22:00:00Z'),
  })
  const prior = portalResultsPrior('28d', dates.startDate, dates.endDate, 'Europe/Sofia')
  expect(prior).toEqual({
    priorStartDate: new Date('2026-09-07T21:00:00Z'),
    priorEndDate: dates.startDate,
  })
})
it('counts 28 whole Property days across New Year', () => {
  const january = new Date('2027-01-10T08:00:00Z')
  // 13 Dec 00:00 to 10 Jan 00:00 in Sofia, two hours ahead of UTC.
  expect(portalResultsWindow('28d', january, 'Europe/Sofia')).toEqual({
    startDate: new Date('2026-12-12T22:00:00Z'),
    endDate: new Date('2027-01-09T22:00:00Z'),
  })
})
it('keeps the older day counts rolling, today so far', () => {
  const dates = portalResultsWindow('30d', now, 'UTC')
  expect(dates.startDate).toEqual(new Date('2026-10-05T00:00:00Z'))
  expect(dates.endDate).toEqual(now)
  expect(
    portalResultsPrior('30d', dates.startDate, dates.endDate, 'UTC')?.priorEndDate,
  ).toEqual(new Date('2026-10-04T10:00:00Z'))
})
it('sets the calendar words against the same elapsed days of the one before', () => {
  const wednesday = new Date('2026-12-09T08:00:00Z')
  const prior = (preset: 'today' | 'week' | 'month' | 'last-month') => {
    const { startDate, endDate } = portalResultsWindow(preset, wednesday, 'Europe/Sofia')
    return portalResultsPrior(preset, startDate, endDate, 'Europe/Sofia')
  }
  expect(prior('week')).toEqual({
    priorStartDate: new Date('2026-11-29T22:00:00Z'),
    priorEndDate: new Date('2026-12-02T08:00:00Z'),
  })
  expect(prior('month')?.priorEndDate).toEqual(new Date('2026-11-09T08:00:00Z'))
  expect(prior('last-month')?.priorStartDate).toEqual(new Date('2026-09-30T21:00:00Z'))
})
