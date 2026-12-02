import { describe, expect, it } from 'vitest'
import {
  aheadBehind,
  aheadBehindWords,
  gapDomain,
  lastKnownIndex,
  runningTotal,
} from './running-totals'

describe('runningTotal', () => {
  it('climbs from 0 on day 1', () => {
    expect(runningTotal([3, 0, 5, 2])).toEqual([3, 3, 8, 10])
  })

  it('keeps a day that is not in yet as null and carries the total past it', () => {
    expect(runningTotal([3, null, 5])).toEqual([3, null, 8])
  })

  it('does not pad a shorter series', () => {
    expect(runningTotal([1, 1])).toHaveLength(2)
  })
})

describe('lastKnownIndex', () => {
  it('skips the days still to come', () => {
    expect(lastKnownIndex([1, 2, null, null])).toBe(1)
    expect(lastKnownIndex([null])).toBe(-1)
  })
})

describe('aheadBehind', () => {
  it('draws shown minus compared and says who is ahead', () => {
    const shown = runningTotal([10, 10, 10])
    const compared = runningTotal([5, 5, 5])
    const result = aheadBehind(shown, compared)

    expect(result?.gap).toEqual([5, 10, 15])
    expect(result?.final).toBe(15)
    expect(result?.direction).toBe('ahead')
    expect(aheadBehindWords(result!, 'Oct 31')).toBe('Ahead by 15 on Oct 31')
  })

  it('reads a longer compared period as "after N days" and holds nothing beyond the shown end', () => {
    const result = aheadBehind(runningTotal([1, 1, 1]), runningTotal([2, 2, 2, 2, 2]))

    expect(result?.shownIsShorter).toBe(true)
    expect(result?.gap).toHaveLength(3)
    expect(result?.final).toBe(-3)
    expect(aheadBehindWords(result!, 'ignored')).toBe('Behind by 3 after 3 days')
  })

  it('holds a shorter compared period at its last total', () => {
    const result = aheadBehind(runningTotal([2, 2, 2, 2]), runningTotal([1, 1, 1]))

    expect(result?.gap).toEqual([1, 2, 3, 5])
    expect(result?.shownIsShorter).toBe(false)
  })

  it('ends on the last day the shown period has figures for', () => {
    const result = aheadBehind(runningTotal([4, 4, null]), runningTotal([1, 1, 1]))

    expect(result?.finalIndex).toBe(1)
    expect(result?.final).toBe(6)
    expect(result?.gap[2]).toBeNull()
  })

  it('says Level for no gap and gives nothing when a side has no figures', () => {
    const level = aheadBehind([1, 2], [1, 2])
    expect(aheadBehindWords(level!, 'Oct 2')).toBe('Level')
    expect(aheadBehind([null], [1])).toBeNull()
    expect(aheadBehind([1], [null])).toBeNull()
  })

  it('groups thousands', () => {
    const result = aheadBehind([2000], [1083])
    expect(aheadBehindWords(result!, 'Oct 1')).toBe('Ahead by 917 on Oct 1')
    expect(aheadBehindWords(aheadBehind([5000], [1000])!, 'Oct 1')).toBe(
      'Ahead by 4,000 on Oct 1',
    )
  })
})

describe('gapDomain', () => {
  it('always includes zero with room beyond the extremes', () => {
    const ahead = gapDomain([0, 50, 100])
    expect(ahead.low).toBeCloseTo(-10)
    expect(ahead.high).toBeCloseTo(112)
    const behind = gapDomain([0, -40])
    expect(behind.low).toBeCloseTo(-44.8)
    expect(behind.high).toBeCloseTo(4)
  })

  it('copes with a gap of nothing', () => {
    const flat = gapDomain([null, 0])
    expect(flat.high).toBeGreaterThan(0)
    expect(flat.low).toBeLessThan(0)
  })
})
