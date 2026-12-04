import { describe, expect, it } from 'vitest'
import { readLoadScale, scaledCount } from './capacity-load-scale.test-fixtures'

describe('the capacity load test scale', () => {
  it('is 1, the full target, when LOAD_SCALE is absent or empty', () => {
    expect(readLoadScale({})).toBe(1)
    expect(readLoadScale({ LOAD_SCALE: '' })).toBe(1)
    expect(readLoadScale({ LOAD_SCALE: '  ' })).toBe(1)
  })

  it('reads a number above 0', () => {
    expect(readLoadScale({ LOAD_SCALE: '0.05' })).toBe(0.05)
    expect(readLoadScale({ LOAD_SCALE: '1' })).toBe(1)
    expect(readLoadScale({ LOAD_SCALE: '2' })).toBe(2)
  })

  it.each(['0', '-1', 'abc', 'NaN', 'Infinity', '11', '1e9'])(
    'refuses %s rather than running a different size than asked for',
    (value) => {
      expect(() => readLoadScale({ LOAD_SCALE: value })).toThrow(/LOAD_SCALE/)
    },
  )

  it('scales a count, rounded, and keeps a floor so a smoke run still has work', () => {
    expect(scaledCount(10_000, 0.05)).toBe(500)
    expect(scaledCount(10_000, 1)).toBe(10_000)
    expect(scaledCount(100, 0.001)).toBe(1)
    expect(scaledCount(100, 0.001, 5)).toBe(5)
  })
})
