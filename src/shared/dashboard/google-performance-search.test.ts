import { describe, expect, it } from 'vitest'
import {
  GOOGLE_PERFORMANCE_COMPARES,
  GOOGLE_PERFORMANCE_COMPARE_OFF,
  GOOGLE_PERFORMANCE_MONTH_COMPARES,
  GOOGLE_PERFORMANCE_PERIOD_DEFAULT,
  GOOGLE_PERFORMANCE_PRESETS,
  GOOGLE_PERFORMANCE_PRESET_COMPARES,
  googlePerformanceCompareDefault,
  googlePerformanceCompareFits,
  googlePerformanceSearch,
  isGooglePerformanceMonth,
  isGooglePerformancePeriod,
} from './google-performance-search'

describe('the Google page period vocabulary', () => {
  it('offers whole weeks: 7 and 28 days, 3 and 6 months', () => {
    expect(GOOGLE_PERFORMANCE_PRESETS).toEqual(['7d', '28d', '91d', '175d'])
    expect(GOOGLE_PERFORMANCE_PERIOD_DEFAULT).toBe('28d')
  })

  it('keeps the comparisons separate from the off state of the switch', () => {
    expect(GOOGLE_PERFORMANCE_COMPARE_OFF).toBe('off')
    expect(GOOGLE_PERFORMANCE_COMPARES).toEqual(['previous', 'month_before', 'last_year'])
    expect(GOOGLE_PERFORMANCE_PRESET_COMPARES).toEqual(['previous', 'last_year'])
    expect(GOOGLE_PERFORMANCE_MONTH_COMPARES).toEqual(['month_before', 'last_year'])
  })

  it('reads a calendar month as YYYY-MM and nothing looser', () => {
    expect(isGooglePerformanceMonth('2026-10')).toBe(true)
    expect(isGooglePerformanceMonth('2026-01')).toBe(true)
    expect(isGooglePerformanceMonth('2026-12')).toBe(true)
    for (const bad of [
      '2026-13',
      '2026-00',
      '2026-1',
      '26-10',
      '2026-10-01',
      '2026/10',
      ' 2026-10',
      '',
    ]) {
      expect(isGooglePerformanceMonth(bad)).toBe(false)
    }
  })

  it('takes a preset or a month as a period', () => {
    expect(isGooglePerformancePeriod('91d')).toBe(true)
    expect(isGooglePerformancePeriod('2025-06')).toBe(true)
    expect(isGooglePerformancePeriod('30d')).toBe(false)
    expect(isGooglePerformancePeriod('all')).toBe(false)
  })

  it('defaults a preset to the previous period and a month to the month before', () => {
    expect(googlePerformanceCompareDefault('28d')).toBe('previous')
    expect(googlePerformanceCompareDefault('2026-10')).toBe('month_before')
  })

  it('offers last year to both, and each default only to its own kind', () => {
    expect(googlePerformanceCompareFits('7d', 'previous')).toBe(true)
    expect(googlePerformanceCompareFits('7d', 'last_year')).toBe(true)
    expect(googlePerformanceCompareFits('7d', 'month_before')).toBe(false)
    expect(googlePerformanceCompareFits('2026-10', 'month_before')).toBe(true)
    expect(googlePerformanceCompareFits('2026-10', 'last_year')).toBe(true)
    expect(googlePerformanceCompareFits('2026-10', 'previous')).toBe(false)
  })
})

describe('googlePerformanceSearch', () => {
  it('opens on 28 days with comparing off', () => {
    expect(googlePerformanceSearch.parse({})).toEqual({
      period: '28d',
      compare: 'off',
    })
    expect(googlePerformanceSearch.parse({ compare: 'off' })).toEqual({
      period: '28d',
      compare: 'off',
    })
  })

  it('keeps every preset and a month with the comparisons they offer', () => {
    for (const period of GOOGLE_PERFORMANCE_PRESETS) {
      for (const compare of GOOGLE_PERFORMANCE_PRESET_COMPARES) {
        expect(googlePerformanceSearch.parse({ period, compare })).toMatchObject({
          period,
          compare,
        })
      }
    }
    for (const compare of GOOGLE_PERFORMANCE_MONTH_COMPARES) {
      expect(googlePerformanceSearch.parse({ period: '2026-10', compare })).toMatchObject(
        {
          period: '2026-10',
          compare,
        },
      )
    }
  })

  it('keeps a month with no comparison off, and opens an old month link on', () => {
    expect(googlePerformanceSearch.parse({ period: '2025-11' })).toMatchObject({
      period: '2025-11',
      compare: 'off',
    })
    expect(
      googlePerformanceSearch.parse({ period: '2025-11', compare: 'last_year' }),
    ).toMatchObject({ compare: 'last_year' })
  })

  it('loads a hand-edited period at 28 days rather than refusing the page', () => {
    for (const period of [
      '30d',
      '90d',
      '180d',
      'all',
      '2026-13',
      28,
      null,
      ['7d', '28d'],
    ]) {
      expect(googlePerformanceSearch.parse({ period })).toMatchObject({
        period: '28d',
        compare: 'off',
      })
    }
  })

  it('falls back to the default when the comparison does not fit the period', () => {
    expect(
      googlePerformanceSearch.parse({ period: '91d', compare: 'month_before' }),
    ).toMatchObject({
      period: '91d',
      compare: 'previous',
    })
    expect(
      googlePerformanceSearch.parse({ period: '2026-10', compare: 'previous' }),
    ).toMatchObject({
      period: '2026-10',
      compare: 'month_before',
    })
  })

  it('reads an unknown comparison as comparing off', () => {
    for (const compare of ['none', 'year', 7]) {
      expect(googlePerformanceSearch.parse({ period: '7d', compare })).toMatchObject({
        compare: 'off',
      })
    }
  })

  it('compares an invalid period that carried a month comparison with the previous period', () => {
    expect(
      googlePerformanceSearch.parse({ period: 'bad', compare: 'month_before' }),
    ).toMatchObject({
      period: '28d',
      compare: 'previous',
    })
  })

  it('no longer reads the dashboard ?range=', () => {
    expect(googlePerformanceSearch.parse({ range: '180d' })).toEqual({
      period: '28d',
      compare: 'off',
    })
  })
})
