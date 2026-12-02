import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  GooglePerformanceChange,
  GooglePerformanceTotal,
} from '#/contexts/integration/domain/google-performance-change'
import type { LocalDateWindow } from '#/contexts/integration/domain/google-performance-period'
import type {
  GooglePerformanceCompare,
  GooglePerformanceMonth,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import {
  GOOGLE_PERFORMANCE_ERROR_CODES,
  GOOGLE_PERFORMANCE_ERROR_CODES_V2,
  GOOGLE_PERFORMANCE_METRIC_KEYS,
  type GooglePerformanceChangeV2,
  type GooglePerformanceComparisonV2,
  type GooglePerformancePeriodV2,
  type GooglePerformanceTotalV2,
  type GooglePerformanceWindow,
  type PropertyGooglePerformanceResultV2,
} from './google-performance-report-contract'

describe('Property Google Performance presentation contract', () => {
  it('freezes safe external error codes', () => {
    expect(GOOGLE_PERFORMANCE_ERROR_CODES).toEqual([
      'rate_limited',
      'provider_timeout',
      'provider_rejected',
      'authorization_stale',
      'temporarily_unavailable',
      'malformed_provider_response',
      'stale_source',
    ])
  })
})

describe('Property Google Performance contract V2', () => {
  it('adds only period_out_of_range to the error codes', () => {
    expect(GOOGLE_PERFORMANCE_ERROR_CODES_V2).toEqual([
      ...GOOGLE_PERFORMANCE_ERROR_CODES,
      'period_out_of_range',
    ])
  })

  it('names every metric the page shows, derived views included', () => {
    expect(GOOGLE_PERFORMANCE_METRIC_KEYS).toEqual([
      'views',
      'views_search',
      'views_maps',
      'views_phone',
      'views_computer',
      'search_phone',
      'search_computer',
      'maps_phone',
      'maps_computer',
      'website',
      'calls',
      'directions',
      'messages',
      'bookings',
      'menu',
    ])
  })

  it('carries what the domain rule and windows produce, field for field', () => {
    expectTypeOf<GooglePerformanceChangeV2>().toEqualTypeOf<GooglePerformanceChange>()
    expectTypeOf<GooglePerformanceTotalV2>().toEqualTypeOf<GooglePerformanceTotal>()
    expectTypeOf<GooglePerformanceWindow>().toEqualTypeOf<LocalDateWindow>()
    expectTypeOf<
      GooglePerformancePeriodV2['key']
    >().toEqualTypeOf<GooglePerformancePeriod>()
    expectTypeOf<GooglePerformancePeriodV2['compare']>().toEqualTypeOf<
      GooglePerformanceCompare | GooglePerformanceMonth | 'off'
    >()
    expectTypeOf<
      GooglePerformancePeriodV2['compareMonth']
    >().toEqualTypeOf<GooglePerformanceMonth | null>()
    expectTypeOf<
      GooglePerformancePeriodV2['comparison']
    >().toEqualTypeOf<GooglePerformanceWindow | null>()
    expectTypeOf<GooglePerformanceComparisonV2['kind']>().toEqualTypeOf<
      GooglePerformanceCompare | 'month' | 'none' | 'off'
    >()
  })

  it('answers a ready report, an unavailable source or a safe error', () => {
    expectTypeOf<PropertyGooglePerformanceResultV2['status']>().toEqualTypeOf<
      'ready' | 'unavailable' | 'error'
    >()
    expectTypeOf<
      Extract<PropertyGooglePerformanceResultV2, { status: 'error' }>['errorCode']
    >().toEqualTypeOf<(typeof GOOGLE_PERFORMANCE_ERROR_CODES_V2)[number]>()
    expectTypeOf<
      Extract<
        PropertyGooglePerformanceResultV2,
        { status: 'ready' }
      >['data']['contractVersion']
    >().toEqualTypeOf<2>()
  })
})
