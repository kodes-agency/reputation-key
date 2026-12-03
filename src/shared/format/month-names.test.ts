import { describe, expect, it } from 'vitest'
import { monthKeyLabel, monthKeyName } from './month-names'

describe('monthKeyLabel and monthKeyName', () => {
  it('names a month key in full', () => {
    expect(monthKeyLabel('2026-03')).toBe('March 2026')
    expect(monthKeyName('2026-03')).toBe('March')
  })

  it('hands back text that is not a month key', () => {
    expect(monthKeyLabel('last week')).toBe('last week')
    expect(monthKeyLabel('2026-13')).toBe('2026-13')
    expect(monthKeyName('')).toBe('')
  })
})
