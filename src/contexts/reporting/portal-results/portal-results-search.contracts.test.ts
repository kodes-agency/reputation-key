import { describe, expect, it } from 'vitest'
import { portalResultsPeriodSearch } from './portal-results-search.contracts'

describe('portalResultsPeriodSearch', () => {
  it('carries nothing when the address has neither key: 28 days, comparing off', () => {
    expect(portalResultsPeriodSearch({ tab: 'results' })).toEqual({})
    expect(portalResultsPeriodSearch(undefined)).toEqual({})
  })

  it('carries the period and a comparison the address names', () => {
    expect(portalResultsPeriodSearch({ period: '91d', compare: 'previous' })).toEqual({
      period: '91d',
      compare: 'previous',
    })
    expect(
      portalResultsPeriodSearch({ period: '2026-10', compare: 'month_before' }),
    ).toEqual({ period: '2026-10', compare: 'month_before' })
  })

  it('reads `off`, an absent comparison and an unreadable one as comparing off', () => {
    expect(portalResultsPeriodSearch({ period: '7d', compare: 'off' })).toEqual({
      period: '7d',
    })
    expect(portalResultsPeriodSearch({ period: '7d', compare: 'sideways' })).toEqual({
      period: '7d',
    })
  })

  it('reads a retired or mistyped period as the default rather than failing the page', () => {
    expect(portalResultsPeriodSearch({ period: '30d' })).toEqual({})
    expect(portalResultsPeriodSearch({ period: 42, compare: 'previous' })).toEqual({
      compare: 'previous',
    })
  })

  it('gives a comparison the period does not offer that period’s own, still on', () => {
    expect(portalResultsPeriodSearch({ period: '28d', compare: 'month_before' })).toEqual(
      { period: '28d', compare: 'previous' },
    )
  })
})
