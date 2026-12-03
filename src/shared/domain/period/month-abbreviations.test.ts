import { describe, expect, it } from 'vitest'
import { MONTH_ABBREVIATIONS, monthAbbreviation } from './month-abbreviations'

describe('monthAbbreviation', () => {
  it('spells month 1 to 12 as the boards do', () => {
    expect(MONTH_ABBREVIATIONS).toHaveLength(12)
    expect(monthAbbreviation(1)).toBe('Jan')
    expect(monthAbbreviation(9)).toBe('Sep')
    expect(monthAbbreviation(12)).toBe('Dec')
  })

  it('is empty outside 1 to 12', () => {
    expect(monthAbbreviation(0)).toBe('')
    expect(monthAbbreviation(13)).toBe('')
  })
})
