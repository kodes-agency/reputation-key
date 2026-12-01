import { describe, expect, it } from 'vitest'
import {
  ratingsLegacyRedirect,
  ratingsSearch,
  ratingsSearchOfLocation,
} from './ratings-search'

const at = (search: unknown) => ({ search })

describe('ratingsSearch', () => {
  it('opens on 28 days with comparing off', () => {
    expect(ratingsSearch.parse({})).toEqual({ period: '28d', compare: 'off' })
  })

  it('keeps a month and a comparison it offers', () => {
    expect(ratingsSearch.parse({ period: '2026-10', compare: 'month_before' })).toEqual({
      period: '2026-10',
      compare: 'month_before',
    })
  })

  it('reads an address with an old ?range= as the default, never as an error', () => {
    expect(ratingsSearchOfLocation(at({ range: '90d' }))).toEqual({
      period: '28d',
      compare: 'off',
    })
    expect(ratingsSearchOfLocation(at(undefined))).toEqual({
      period: '28d',
      compare: 'off',
    })
  })
})

describe('ratingsLegacyRedirect', () => {
  it('leaves an address without ?range= alone', () => {
    expect(ratingsLegacyRedirect(at({ period: '91d' }))).toBeNull()
  })

  it.each([
    ['30d', '28d'],
    ['90d', '91d'],
    ['180d', '175d'],
    ['all', '175d'],
  ])('maps ?range=%s to ?period=%s', (range, period) => {
    expect(ratingsLegacyRedirect(at({ range }))).toEqual({ period })
  })

  it('opens the default for a range it cannot read', () => {
    expect(ratingsLegacyRedirect(at({ range: 'forever' }))).toEqual({ period: '28d' })
  })

  it('keeps a period the address already names and drops the range', () => {
    expect(ratingsLegacyRedirect(at({ range: '30d', period: '91d' }))).toEqual({
      period: '91d',
    })
  })

  it('keeps a comparison the address carries', () => {
    expect(ratingsLegacyRedirect(at({ range: '30d', compare: 'previous' }))).toEqual({
      period: '28d',
      compare: 'previous',
    })
  })
})
