import { describe, expect, it } from 'vitest'
import { countDomain, niceStep } from './chart-domain'

describe('niceStep', () => {
  it('rounds up to 1, 2, 2.5 or 5 times a power of ten', () => {
    expect(niceStep(1000, 4)).toBe(250)
    expect(niceStep(1000, 5)).toBe(200)
    expect(niceStep(37, 3)).toBe(20)
    expect(niceStep(0, 3)).toBe(1)
  })
})

describe('countDomain', () => {
  it('ends 5% above the highest value, with round ticks below it', () => {
    const domain = countDomain(1000, 4)

    expect(domain.top).toBeCloseTo(1050)
    expect(domain.ticks).toEqual([0, 500, 1000])
  })

  it('starts at zero even for no data', () => {
    expect(countDomain(0, 3).ticks[0]).toBe(0)
  })
})
