import { describe, expect, it } from 'vitest'
import {
  orderLibraryOptions,
  orderOpenings,
  orderOptions,
  pickLeastRecentlyUsed,
} from './reply-rotation'

describe('pickLeastRecentlyUsed', () => {
  it('chooses unused before the oldest used option', () => {
    expect(
      pickLeastRecentlyUsed(
        [{ key: 'a' }, { key: 'b' }, { key: 'c' }],
        [
          { key: 'a', usedAtEpochMillis: 100 },
          { key: 'b', usedAtEpochMillis: 50 },
        ],
        'review-1',
      ),
    ).toEqual({ key: 'c' })
  })

  it('uses the latest publication per key and chooses the oldest', () => {
    expect(
      pickLeastRecentlyUsed(
        ['a', 'b'],
        [
          { key: 'a', usedAtEpochMillis: 10 },
          { key: 'a', usedAtEpochMillis: 100 },
          { key: 'b', usedAtEpochMillis: 50 },
        ],
        'review-1',
      ),
    ).toBe('b')
  })

  it('breaks equal ties deterministically', () => {
    const first = pickLeastRecentlyUsed(['a', 'b', 'c'], [], 'same-seed')
    expect(pickLeastRecentlyUsed(['c', 'a', 'b'], [], 'same-seed')).toBe(first)
  })
})

describe('orderOptions', () => {
  it('orders unused indexes first, then least recently used', () => {
    const order = orderOptions(
      3,
      [
        { key: '0', usedAtEpochMillis: 300 },
        { key: '2', usedAtEpochMillis: 100 },
      ],
      'seed',
    )

    expect(order).toEqual([1, 2, 0])
  })

  it('starts with the index pickLeastRecentlyUsed chooses', () => {
    const usage = [{ key: '1', usedAtEpochMillis: 5 }]
    const first = pickLeastRecentlyUsed(['0', '1', '2'], usage, 'seed')

    expect(orderOptions(3, usage, 'seed')[0]).toBe(Number(first))
  })

  it('is empty when there are no options', () => {
    expect(orderOptions(0, [], 'seed')).toEqual([])
  })
})

describe('orderOpenings', () => {
  it('gives the same order for the same review and use', () => {
    const usage = [{ key: '2', usedAtEpochMillis: 40 }]

    expect(orderOpenings(4, usage, 'review-7:opening')).toEqual(
      orderOpenings(4, usage, 'review-7:opening'),
    )
  })

  it('lists every opening exactly once', () => {
    expect([...orderOpenings(5, [], 'review-1:opening')].sort()).toEqual([0, 1, 2, 3, 4])
  })

  it('puts the most recently used opening last while another remains', () => {
    const usage = [
      { key: '0', usedAtEpochMillis: 10 },
      { key: '1', usedAtEpochMillis: 30 },
      { key: '2', usedAtEpochMillis: 20 },
    ]

    expect(orderOpenings(3, usage, 'review-1:opening')).toEqual([0, 2, 1])
  })

  it('does not always start fresh reviews with the first opening', () => {
    const firsts = new Set(
      Array.from(
        { length: 20 },
        (_, index) => orderOpenings(3, [], `review-${index}:opening`)[0],
      ),
    )

    expect(firsts.size).toBeGreaterThan(1)
  })

  it('ignores use recorded for openings that no longer exist', () => {
    const usage = [
      { key: '5', usedAtEpochMillis: 99 },
      { key: 'opening', usedAtEpochMillis: 99 },
      { key: '1', usedAtEpochMillis: 1 },
    ]

    expect(orderOpenings(2, usage, 'seed')).toEqual([0, 1])
  })

  it('is empty for a count that is not a positive whole number', () => {
    expect(orderOpenings(0, [], 'seed')).toEqual([])
    expect(orderOpenings(-2, [], 'seed')).toEqual([])
    expect(orderOpenings(2.5, [], 'seed')).toEqual([])
    expect(orderOpenings(Number.NaN, [], 'seed')).toEqual([])
  })
})

describe('orderLibraryOptions', () => {
  it('offers unused wording first, then the oldest use', () => {
    expect(orderLibraryOptions(['a', 'b', 'c'], ['b', 'a'], 'seed')).toEqual([
      'c',
      'b',
      'a',
    ])
  })

  it('keeps the most recently used wording last when another is safe', () => {
    const order = orderLibraryOptions(['thanks', 'grateful'], ['grateful'], 'seed')

    expect(order.at(-1)).toBe('grateful')
    expect(order[0]).toBe('thanks')
  })

  it('breaks ties between unused wording the same way for the same seed', () => {
    const first = orderLibraryOptions(['a', 'b', 'c', 'd'], [], 'review-1')

    expect(orderLibraryOptions(['d', 'c', 'b', 'a'], [], 'review-1')).toEqual(first)
  })

  it('ignores ranked keys that are no longer offered', () => {
    expect(orderLibraryOptions(['a', 'b'], ['retired', 'b', 'gone'], 'seed')).toEqual([
      'a',
      'b',
    ])
  })

  it('removes excluded wording before ordering', () => {
    expect(orderLibraryOptions(['a', 'b', 'c'], ['c', 'b'], 'seed', ['a', 'c'])).toEqual([
      'b',
    ])
  })

  it('reports none when every option is excluded or missing', () => {
    expect(orderLibraryOptions(['a'], ['a'], 'seed', ['a'])).toEqual([])
    expect(orderLibraryOptions([], ['a'], 'seed')).toEqual([])
  })

  it('lists a repeated key once, at its latest use', () => {
    expect(orderLibraryOptions(['a', 'a', 'b'], ['a', 'b', 'a'], 'seed')).toEqual([
      'b',
      'a',
    ])
  })
})
