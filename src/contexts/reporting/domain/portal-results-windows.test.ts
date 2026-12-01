import { describe, expect, it } from 'vitest'
import {
  PORTAL_RESULTS_PROFILE,
  comparisonDataStart,
  instantsOf,
  resolveResultsWindows,
} from './portal-results-windows'

// Wednesday 2026-12-02 in Sofia: the last whole day is 2026-12-01.
const THROUGH = '2026-12-01'

const resolve = (input: Partial<Parameters<typeof resolveResultsWindows>[0]> = {}) =>
  resolveResultsWindows({
    period: '28d',
    compare: 'previous',
    throughLocalDate: THROUGH,
    dataStartLocalDate: '2024-01-01',
    ...input,
  })

describe('resolveResultsWindows', () => {
  it('ends the period on the last whole day and names no earlier one while comparing is off', () => {
    const windows = resolve({ compare: 'off' })
    expect(windows?.current).toMatchObject({
      startLocalDate: '2026-11-04',
      endLocalDate: '2026-12-01',
      dayCount: 28,
    })
    expect(windows?.earlier).toBeNull()
    expect(windows?.earlierState).toBe('off')
  })

  it('compares with the equal range before when records reach back that far', () => {
    const windows = resolve({ dataStartLocalDate: '2026-01-10' })
    expect(windows?.earlierState).toBe('full')
    expect(windows?.earlier).toMatchObject({
      startLocalDate: '2026-10-07',
      endLocalDate: '2026-11-03',
    })
    expect(windows?.matched).toBeNull()
  })

  it('trims both periods to the days they share when counting began part-way into the earlier one', () => {
    // The earlier period is 7 Oct - 3 Nov; counting began on 21 Oct, 14 days in.
    const windows = resolve({ dataStartLocalDate: '2026-10-21' })
    expect(windows?.earlierState).toBe('matched')
    expect(windows?.matched).toMatchObject({
      days: 14,
      earlier: { startLocalDate: '2026-10-21', endLocalDate: '2026-11-03' },
      current: { startLocalDate: '2026-11-18', endLocalDate: '2026-12-01' },
    })
    // The headline stays the whole period.
    expect(windows?.current.dayCount).toBe(28)
  })

  it('says nothing earlier exists yet when counting began inside the current period', () => {
    const windows = resolve({ dataStartLocalDate: '2026-11-10' })
    expect(windows?.earlierState).toBe('none_yet')
    expect(windows?.earlier).toBeNull()
    expect(windows?.matched).toBeNull()
  })

  it('has nothing earlier while no reading has been counted', () => {
    const windows = resolve({ dataStartLocalDate: null })
    expect(windows?.earlierState).toBe('none_yet')
    expect(windows?.earlier).toBeNull()
  })

  it('does not offer last year until a year of records exists', () => {
    const young = resolve({ compare: 'last_year', dataStartLocalDate: '2026-03-01' })
    expect(young?.earlierState).toBe('unavailable')
    const old = resolve({ compare: 'last_year', dataStartLocalDate: '2025-01-01' })
    expect(old?.earlierState).toBe('full')
  })

  it('compares a month with the month before', () => {
    const windows = resolve({ period: '2026-10', compare: 'month_before' })
    expect(windows?.current).toMatchObject({
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-31',
    })
    expect(windows?.earlier).toMatchObject({
      startLocalDate: '2026-09-01',
      endLocalDate: '2026-09-30',
    })
  })

  it('refuses a month the records do not reach', () => {
    expect(resolve({ period: '2020-01' })).toBeNull()
  })
})

describe('comparisonDataStart', () => {
  it('lets the previous period through while last year waits for a year', () => {
    expect(comparisonDataStart('2026-10-21', THROUGH)).toBe('2025-12-02')
    expect(comparisonDataStart('2024-01-01', THROUGH)).toBe('2024-01-01')
    expect(comparisonDataStart(null, THROUGH)).toBe('2025-12-02')
  })
})

describe('instantsOf', () => {
  it('turns a whole-day window into the half-open instants of the Property zone', () => {
    const { startAt, endAt } = instantsOf(
      { startLocalDate: '2026-11-04', endLocalDate: '2026-12-01', dayCount: 28 },
      'Europe/Sofia',
    )
    expect(startAt.toISOString()).toBe('2026-11-03T22:00:00.000Z')
    expect(endAt.toISOString()).toBe('2026-12-01T22:00:00.000Z')
  })
})

describe('profile', () => {
  it('keeps readings for 24 months and ends on yesterday', () => {
    expect(PORTAL_RESULTS_PROFILE.lookBackMonths).toBe(24)
    expect(PORTAL_RESULTS_PROFILE.windowEnd).toBe('yesterday')
  })
})
