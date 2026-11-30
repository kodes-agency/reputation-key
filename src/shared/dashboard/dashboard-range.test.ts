import { describe, expect, it } from 'vitest'
import { timeRangePreset } from '#/contexts/reporting/property-overview/contracts'
import {
  DASHBOARD_RANGES,
  DASHBOARD_RANGE_LABELS,
  GUEST_VOICE_RANGES,
  GUEST_VOICE_RANGE_DEFAULT,
  RANGE_PRESET_LABELS,
  DASHBOARD_RANGE_DEFAULT,
  bucketUnitForRange,
  dashboardRangeComparisonLabel,
  dashboardRangeSearch,
  guestVoiceRangeSearch,
  toPerformancePreset,
} from './dashboard-range'

describe('dashboardRangeSearch', () => {
  it('falls back to the default rather than rejecting a hand-edited URL', () => {
    expect(dashboardRangeSearch.parse(undefined)).toBe(DASHBOARD_RANGE_DEFAULT)
    expect(dashboardRangeSearch.parse('7d')).toBe(DASHBOARD_RANGE_DEFAULT)
    // The retired numeric vocabulary from `/insights?range=90`.
    expect(dashboardRangeSearch.parse(90)).toBe(DASHBOARD_RANGE_DEFAULT)
  })

  it('keeps every shared preset', () => {
    for (const range of DASHBOARD_RANGES) {
      expect(dashboardRangeSearch.parse(range)).toBe(range)
    }
  })
})

describe('the range vocabulary', () => {
  it('words every dashboard range from the one preset table', () => {
    for (const range of DASHBOARD_RANGES) {
      expect(DASHBOARD_RANGE_LABELS[range]).toBe(RANGE_PRESET_LABELS[range])
    }
  })

  it('also words the 7- and 60-day windows Portal Results adds, in the same style', () => {
    expect(RANGE_PRESET_LABELS['7d']).toBe('7 days')
    expect(RANGE_PRESET_LABELS['60d']).toBe('60 days')
  })

  it('words the whole-week windows of the Google page the way a manager reads them', () => {
    expect(RANGE_PRESET_LABELS['28d']).toBe('28 days')
    expect(RANGE_PRESET_LABELS['91d']).toBe('3 months')
    expect(RANGE_PRESET_LABELS['175d']).toBe('6 months')
  })
})

describe('adapters', () => {
  it('passes every shared range straight through the reporting preset', () => {
    // The ratings page uses the shared range as its query key with no
    // conversion; that only holds while the reporting enum is a superset.
    for (const range of DASHBOARD_RANGES) {
      expect(timeRangePreset.parse(range)).toBe(range)
    }
  })

  it('clamps an unbounded range to what Google can answer', () => {
    expect(toPerformancePreset('all')).toBe('180d')
    expect(toPerformancePreset('30d')).toBe('30d')
    expect(toPerformancePreset('180d')).toBe('180d')
  })
})

describe('range semantics', () => {
  it('has no comparison for the unbounded window', () => {
    // An unbounded window has no prior window; inventing one is what produced
    // the fabricated 0 % trend this codebase already fixed once.
    expect(dashboardRangeComparisonLabel('all')).toBeNull()
  })

  it('compares a bounded window with one of the same length', () => {
    expect(dashboardRangeComparisonLabel('30d')).toBe('vs the previous 30 days')
    expect(dashboardRangeComparisonLabel('180d')).toBe('vs the previous 6 months')
  })

  it('widens the bucket as the window grows', () => {
    expect(bucketUnitForRange('30d')).toBe('day')
    expect(bucketUnitForRange('90d')).toBe('week')
    expect(bucketUnitForRange('180d')).toBe('week')
    expect(bucketUnitForRange('all')).toBe('month')
  })
})

describe('the Guest voice ranges', () => {
  it('add automatic and 12 months to the shared ones, in order of reach', () => {
    expect(GUEST_VOICE_RANGES).toEqual(['auto', '30d', '90d', '180d', '365d', 'all'])
    // The other dashboard pages keep theirs: the reporting read answers no 12 months.
    expect(DASHBOARD_RANGES).toEqual(['30d', '90d', '180d', 'all'])
    expect(timeRangePreset.safeParse('365d').success).toBe(false)
  })

  it('word the 12-month window from the one preset table', () => {
    expect(RANGE_PRESET_LABELS['365d']).toBe('12 months')
  })

  it('open on automatic, and fall back to it rather than reject a hand-edited URL', () => {
    expect(GUEST_VOICE_RANGE_DEFAULT).toBe('auto')
    expect(guestVoiceRangeSearch.parse(undefined)).toBe('auto')
    expect(guestVoiceRangeSearch.parse('weekly')).toBe('auto')
    expect(guestVoiceRangeSearch.parse(90)).toBe('auto')
  })

  it('keep every range a reader can choose', () => {
    for (const range of GUEST_VOICE_RANGES) {
      expect(guestVoiceRangeSearch.parse(range)).toBe(range)
    }
  })
})
