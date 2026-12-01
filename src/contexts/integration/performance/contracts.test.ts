import { describe, expect, it } from 'vitest'
import {
  getPropertyGooglePerformanceInputSchema,
  renewPropertyGooglePerformanceLeaseInputSchema,
} from './contracts'

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111'

describe('getPropertyGooglePerformanceInputSchema', () => {
  const parse = (input: Record<string, unknown>) =>
    getPropertyGooglePerformanceInputSchema.safeParse({
      propertyId: PROPERTY_ID,
      ...input,
    })

  it.each([
    ['7d', 'previous'],
    ['28d', 'last_year'],
    ['91d', 'previous'],
    ['175d', 'last_year'],
    ['2026-10', 'month_before'],
    ['2025-11', 'last_year'],
    ['28d', 'off'],
    ['2026-10', 'off'],
  ] as const)('accepts %s compared by %s', (period, compare) => {
    expect(parse({ period, compare })).toMatchObject({
      success: true,
      data: { propertyId: PROPERTY_ID, period, compare },
    })
  })

  it('refuses a comparison the period does not offer: the address already fixed it', () => {
    expect(parse({ period: '28d', compare: 'month_before' }).success).toBe(false)
    expect(parse({ period: '2026-10', compare: 'previous' }).success).toBe(false)
  })

  it('refuses an unknown period or comparison and leaves no default to guess', () => {
    for (const period of ['30d', '180d', 'all', '2026-13', '2026-1', undefined]) {
      expect(parse({ period, compare: 'previous' }).success).toBe(false)
    }
    for (const compare of ['none', undefined]) {
      expect(parse({ period: '28d', compare }).success).toBe(false)
    }
  })

  it('refuses the V1 preset field and anything a provider owns', () => {
    expect(parse({ period: '28d', compare: 'previous', preset: '30d' }).success).toBe(
      false,
    )
    expect(
      parse({ period: '28d', compare: 'previous', providerLocationId: 'must-not-cross' })
        .success,
    ).toBe(false)
    expect(
      getPropertyGooglePerformanceInputSchema.safeParse({
        propertyId: 'property-1',
        period: '28d',
        compare: 'previous',
      }).success,
    ).toBe(false)
  })
})

describe('renewPropertyGooglePerformanceLeaseInputSchema', () => {
  it('accepts only a property and opaque lease reference', () => {
    expect(
      renewPropertyGooglePerformanceLeaseInputSchema.safeParse({
        propertyId: PROPERTY_ID,
        leaseRef: 'v1.opaque-lease',
      }).success,
    ).toBe(true)
    expect(
      renewPropertyGooglePerformanceLeaseInputSchema.safeParse({
        propertyId: PROPERTY_ID,
        leaseRef: 'v1.opaque-lease',
        connectionId: 'must-not-cross-boundary',
      }).success,
    ).toBe(false)
  })
})
