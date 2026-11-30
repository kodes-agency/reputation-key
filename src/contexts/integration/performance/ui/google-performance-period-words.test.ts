// The words and dates the Google period control prints: the period's name, the
// comparison's name and exact dates, and the selection a pick leads to.
import { describe, expect, it } from 'vitest'
import {
  formatGooglePerformanceRange,
  googlePerformanceCompareLabel,
  googlePerformanceCompareOptions,
  googlePerformancePeriodLabel,
  googlePerformancePeriodOptions,
  googlePerformanceSelectionAfter,
} from './google-performance-period-words'

const THROUGH = '2026-11-29'

describe('formatGooglePerformanceRange', () => {
  it('prints the days of a window without the year when it is the reference year', () => {
    expect(
      formatGooglePerformanceRange(
        { startLocalDate: '2026-11-02', endLocalDate: '2026-11-29', dayCount: 28 },
        2026,
      ),
    ).toBe('Nov 2 – Nov 29')
  })

  it('prints both years when the window is not in the reference year', () => {
    expect(
      formatGooglePerformanceRange(
        { startLocalDate: '2025-11-03', endLocalDate: '2025-11-30', dayCount: 28 },
        2026,
      ),
    ).toBe('Nov 3, 2025 – Nov 30, 2025')
  })

  it('prints the years when the window crosses New Year', () => {
    expect(
      formatGooglePerformanceRange(
        { startLocalDate: '2026-10-05', endLocalDate: '2027-01-01', dayCount: 89 },
        2026,
      ),
    ).toBe('Oct 5, 2026 – Jan 1, 2027')
  })
})

describe('googlePerformancePeriodLabel', () => {
  it('words a preset the way the other range controls do', () => {
    expect(googlePerformancePeriodLabel('28d', false)).toBe('28 days')
    expect(googlePerformancePeriodLabel('91d', false)).toBe('3 months')
    expect(googlePerformancePeriodLabel('175d', false)).toBe('6 months')
  })

  it('names a finished month with its year and a month in progress "so far"', () => {
    expect(googlePerformancePeriodLabel('2026-10', false)).toBe('October 2026')
    expect(googlePerformancePeriodLabel('2026-11', true)).toBe('November so far')
  })
})

describe('googlePerformanceCompareLabel', () => {
  it('names each comparison by what it is for the period it is asked of', () => {
    expect(googlePerformanceCompareLabel('28d', 'previous')).toBe('Previous period')
    expect(googlePerformanceCompareLabel('28d', 'last_year')).toBe(
      'Same weekdays last year',
    )
    expect(googlePerformanceCompareLabel('2026-10', 'month_before')).toBe(
      'The month before',
    )
    expect(googlePerformanceCompareLabel('2026-10', 'last_year')).toBe(
      'Same month last year',
    )
  })
})

describe('googlePerformancePeriodOptions', () => {
  it('offers the four presets with the exact dates each covers', () => {
    const options = googlePerformancePeriodOptions(THROUGH)

    expect(options.map((option) => option.value)).toEqual(['7d', '28d', '91d', '175d'])
    expect(options.map((option) => option.label)).toEqual([
      '7 days',
      '28 days',
      '3 months',
      '6 months',
    ])
    expect(options[1]?.dates).toBe('Nov 2 – Nov 29')
  })
})

describe('googlePerformanceCompareOptions', () => {
  it('offers the previous period and last year for a preset, with their dates', () => {
    const options = googlePerformanceCompareOptions('28d', THROUGH)

    expect(options.map((option) => option.value)).toEqual(['previous', 'last_year'])
    expect(options[0]).toMatchObject({
      label: 'Previous period',
      dates: 'Oct 5 – Nov 1',
      disabled: false,
      reason: null,
    })
    expect(options[1]?.dates).toBe('Nov 3, 2025 – Nov 30, 2025')
  })

  it('offers the month before and last year for a month', () => {
    const options = googlePerformanceCompareOptions('2026-10', THROUGH)

    expect(options.map((option) => option.value)).toEqual(['month_before', 'last_year'])
    expect(options[0]?.dates).toBe('Sep 1 – Sep 30')
    expect(options[1]?.dates).toBe('Oct 1, 2025 – Oct 31, 2025')
  })

  it('compares a month in progress with the same days of the month before', () => {
    const options = googlePerformanceCompareOptions('2026-11', '2026-11-27')

    expect(options[0]?.dates).toBe('Oct 1 – Oct 27')
  })

  it('disables a comparison older than the look-back, with the reason', () => {
    const options = googlePerformanceCompareOptions('2025-06', THROUGH)
    const lastYear = options.find((option) => option.value === 'last_year')

    expect(lastYear).toMatchObject({
      disabled: true,
      dates: null,
      reason: 'More than 18 months back',
    })
  })
})

describe('googlePerformanceSelectionAfter', () => {
  it('keeps the comparison when it still fits the new period', () => {
    expect(
      googlePerformanceSelectionAfter(
        { period: '28d', compare: 'last_year' },
        { period: '91d' },
      ),
    ).toEqual({ period: '91d', compare: 'last_year' })
  })

  it('falls back to the new period default when the comparison no longer fits', () => {
    expect(
      googlePerformanceSelectionAfter(
        { period: '28d', compare: 'previous' },
        { period: '2026-10' },
      ),
    ).toEqual({ period: '2026-10', compare: 'month_before' })
    expect(
      googlePerformanceSelectionAfter(
        { period: '2026-10', compare: 'month_before' },
        { period: '7d' },
      ),
    ).toEqual({ period: '7d', compare: 'previous' })
  })

  it('changes only the comparison when a comparison is chosen', () => {
    expect(
      googlePerformanceSelectionAfter(
        { period: '28d', compare: 'previous' },
        { compare: 'last_year' },
      ),
    ).toEqual({ period: '28d', compare: 'last_year' })
  })
})
