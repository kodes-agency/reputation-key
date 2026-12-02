import { describe, expect, it } from 'vitest'
import { lengthRule, lengthsAreFar } from './period-length-rule'

describe('lengthsAreFar', () => {
  it('is false for equal lengths and for lengths within 10% of the shorter', () => {
    expect(lengthsAreFar(28, 28)).toBe(false)
    expect(lengthsAreFar(31, 30)).toBe(false)
    expect(lengthsAreFar(31, 28)).toBe(true)
    expect(lengthsAreFar(28, 31)).toBe(true)
  })
})

describe('lengthRule', () => {
  it('uses the total alone when the lengths are within 10%', () => {
    const rule = lengthRule({ total: 18620, days: 31 }, { total: 13910, days: 30 })

    expect(rule.far).toBe(false)
    expect(rule.lengthsDiffer).toBe(true)
    expect(rule.perDayMatters).toBeNull()
    expect(rule.matters).toBe(true)
    expect(rule.wording).toBe('total_change')
  })

  it('says "much like" for an ordinary change at near lengths', () => {
    expect(lengthRule({ total: 1000, days: 31 }, { total: 1010, days: 30 }).wording).toBe(
      'much_like',
    )
  })

  it('prints the per-day rates and leads with the per-day change when far apart and both agree', () => {
    const rule = lengthRule({ total: 18620, days: 31 }, { total: 10000, days: 28 })

    expect(rule.far).toBe(true)
    expect(rule.shownPerDay).toBeCloseTo(600.6, 1)
    expect(rule.comparedPerDay).toBeCloseTo(357.1, 1)
    expect(rule.perDayPercent).toBeCloseTo(68.2, 0)
    expect(rule.matters).toBe(true)
    expect(rule.wording).toBe('per_day_change')
  })

  it('keeps colour off when the total passes but the per-day rate does not', () => {
    // 3 more days of 100 a day: the total is up 10%, day for day it is flat.
    const rule = lengthRule({ total: 3400, days: 34 }, { total: 3000, days: 30 })

    expect(rule.totalMatters).toBe(true)
    expect(rule.perDayMatters).toBe(false)
    expect(rule.matters).toBe(false)
    expect(rule.wording).toBe('much_like_day_for_day')
  })

  it('keeps colour off when the total and the per-day change point opposite ways', () => {
    // More views in all over a longer month, fewer a day.
    const rule = lengthRule({ total: 4000, days: 40 }, { total: 3000, days: 28 })
    expect(rule.shownPerDay).toBeLessThan(rule.comparedPerDay)
    expect(rule.matters).toBe(false)
  })

  it('has no per-day percent when the compared period is empty', () => {
    expect(
      lengthRule({ total: 5, days: 31 }, { total: 0, days: 28 }).perDayPercent,
    ).toBeNull()
  })

  it('refuses a period of no days', () => {
    expect(() => lengthRule({ total: 1, days: 0 }, { total: 1, days: 3 })).toThrow(
      RangeError,
    )
  })
})
