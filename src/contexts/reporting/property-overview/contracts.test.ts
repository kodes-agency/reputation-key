// Dashboard context — DTO validation tests
import { describe, it, expect } from 'vitest'
import { ZodError } from 'zod/v4'
import {
  getDashboardDataDto,
  getPortalAnalyticsDto,
  getPortalResultsOverviewDto,
  overviewRange,
  timeRangePreset,
} from './contracts'

describe('timeRangePreset', () => {
  it.each(['7d', '30d', '60d', '90d', '180d', 'all'])('accepts %s', (val) => {
    expect(() => timeRangePreset.parse(val)).not.toThrow()
  })

  it('rejects invalid time range', () => {
    expect(() => timeRangePreset.parse('1d')).toThrow(ZodError)
    expect(() => timeRangePreset.parse('')).toThrow(ZodError)
  })
})

describe('overviewRange', () => {
  it.each(['28d', 'all'])('accepts %s', (range) => {
    expect(overviewRange.parse(range)).toBe(range)
  })

  it.each(['30d', '7d'])('refuses %s, a window Overview does not read', (range) => {
    expect(() => overviewRange.parse(range)).toThrow(ZodError)
  })
})

describe('getDashboardDataDto', () => {
  it('parses a Property and range, and ignores a stale portalId', () => {
    const result = getDashboardDataDto.parse({
      propertyId: 'a0000000-0000-4000-8000-000000000001',
      portalId: 'b0000000-0000-4000-8000-000000000001',
      timeRange: 'all',
    })
    expect(result).toEqual({
      propertyId: 'a0000000-0000-4000-8000-000000000001',
      timeRange: 'all',
    })
  })

  it('defaults to the last 28 days', () => {
    const result = getDashboardDataDto.parse({
      propertyId: 'a0000000-0000-4000-8000-000000000001',
    })
    expect(result.timeRange).toBe('28d')
  })

  it('refuses a window Overview no longer reads', () => {
    expect(() =>
      getDashboardDataDto.parse({
        propertyId: 'a0000000-0000-4000-8000-000000000001',
        timeRange: '30d',
      }),
    ).toThrow(ZodError)
  })

  it('rejects missing propertyId', () => {
    expect(() => getDashboardDataDto.parse({})).toThrow(ZodError)
  })

  it('rejects invalid UUID for propertyId', () => {
    expect(() => getDashboardDataDto.parse({ propertyId: 'not-a-uuid' })).toThrow(
      ZodError,
    )
  })
})

describe('getPortalAnalyticsDto', () => {
  it('parses valid input', () => {
    const result = getPortalAnalyticsDto.parse({
      propertyId: 'a0000000-0000-4000-8000-000000000001',
      portalId: 'b0000000-0000-4000-8000-000000000001',
      timeRange: '7d',
    })
    expect(result.propertyId).toBe('a0000000-0000-4000-8000-000000000001')
    expect(result.portalId).toBe('b0000000-0000-4000-8000-000000000001')
  })

  it('requires portalId', () => {
    expect(() =>
      getPortalAnalyticsDto.parse({
        propertyId: 'a0000000-0000-4000-8000-000000000001',
      }),
    ).toThrow(ZodError)
    const refusal = getPortalAnalyticsDto.safeParse({
      propertyId: 'a0000000-0000-4000-8000-000000000001',
    })
    expect(refusal.error?.issues.map((issue) => issue.path)).toEqual([['portalId']])
  })

  it('opens on 28 days with comparing off', () => {
    const result = getPortalAnalyticsDto.parse({
      propertyId: 'a0000000-0000-4000-8000-000000000001',
      portalId: 'b0000000-0000-4000-8000-000000000001',
    })
    expect(result.period).toBe('28d')
    expect(result.compare).toBe('off')
  })

  it('takes a month and a comparison, and refuses a retired day count', () => {
    const base = {
      propertyId: 'a0000000-0000-4000-8000-000000000001',
      portalId: 'b0000000-0000-4000-8000-000000000001',
    }
    expect(
      getPortalAnalyticsDto.parse({
        ...base,
        period: '2026-10',
        compare: 'month_before',
      }),
    ).toMatchObject({ period: '2026-10', compare: 'month_before' })
    expect(() => getPortalAnalyticsDto.parse({ ...base, period: '30d' })).toThrow(
      ZodError,
    )
  })
})

describe('getPortalResultsOverviewDto', () => {
  const propertyId = 'a0000000-0000-4000-8000-000000000001'

  it('defaults to the last 28 days, compared with the period before', () => {
    expect(getPortalResultsOverviewDto.parse({ propertyId })).toEqual({
      propertyId,
      timeRange: '28d',
      compare: true,
    })
  })

  it('refuses All Time, which is a lifetime figure and not a window of readings', () => {
    expect(() =>
      getPortalResultsOverviewDto.parse({ propertyId, timeRange: 'all' }),
    ).toThrow(ZodError)
  })

  it('refuses a Property that is not a uuid', () => {
    expect(() => getPortalResultsOverviewDto.parse({ propertyId: 'nope' })).toThrow(
      ZodError,
    )
  })

  it('reads the whole Organization when no Property is named', () => {
    expect(getPortalResultsOverviewDto.parse({})).toEqual({
      timeRange: '28d',
      compare: true,
    })
  })
})
