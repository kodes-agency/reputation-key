import { describe, expect, it } from 'vitest'
import { priorStaffWindow, staffResultsWindow } from './staff-results-window'

const SOFIA = 'Europe/Sofia'
// Wednesday 2026-12-09, 10:00 in Sofia (UTC+2).
const WEDNESDAY = new Date('2026-12-09T08:00:00Z')

const prior = (period: Parameters<typeof priorStaffWindow>[0], now = WEDNESDAY) =>
  priorStaffWindow(period, staffResultsWindow(now, SOFIA, null, period), SOFIA)

describe('priorStaffWindow', () => {
  it('sets today against the same weekday last week, to the same time of day', () => {
    expect(prior('today')).toEqual({
      startAt: new Date('2026-12-01T22:00:00Z'),
      endAt: new Date('2026-12-02T08:00:00Z'),
      ratingsCutoff: new Date('2026-12-01T22:00:00Z'),
    })
  })

  it('sets this week so far against the same days of last week', () => {
    expect(prior('week')).toEqual({
      startAt: new Date('2026-11-29T22:00:00Z'),
      endAt: new Date('2026-12-02T08:00:00Z'),
      ratingsCutoff: new Date('2026-12-01T22:00:00Z'),
    })
  })

  it('sets this month so far against the same days of last month', () => {
    expect(prior('month')).toEqual({
      startAt: new Date('2026-10-31T22:00:00Z'),
      endAt: new Date('2026-11-09T08:00:00Z'),
      ratingsCutoff: new Date('2026-11-08T22:00:00Z'),
    })
  })

  it('reads the whole of a shorter month when the day is past its end', () => {
    const window = staffResultsWindow(
      new Date('2026-12-31T08:00:00Z'),
      SOFIA,
      null,
      'month',
    )
    expect(prior('month', new Date('2026-12-31T08:00:00Z')).endAt).toEqual(window.startAt)
    const march = new Date('2026-03-31T08:00:00Z')
    expect(prior('month', march).endAt).toEqual(
      staffResultsWindow(march, SOFIA, null, 'month').startAt,
    )
  })

  it('sets last month against the month before', () => {
    const last = staffResultsWindow(WEDNESDAY, SOFIA, null, 'last_month')
    expect(prior('last_month')).toEqual({
      startAt: new Date('2026-09-30T21:00:00Z'),
      endAt: last.startAt,
      ratingsCutoff: last.ratingsCutoff,
    })
  })

  it('keeps the Sunday week start of a US Property', () => {
    const us = 'America/New_York'
    const now = new Date('2026-12-09T15:00:00Z')
    const window = staffResultsWindow(now, us, 'US', 'week')
    const before = priorStaffWindow('week', window, us)
    expect(before.startAt).toEqual(new Date('2026-11-29T05:00:00Z'))
    expect(before.endAt).toEqual(new Date('2026-12-02T15:00:00Z'))
  })
})
