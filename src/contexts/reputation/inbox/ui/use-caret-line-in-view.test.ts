import { describe, expect, it } from 'vitest'
import { scrollAfterShrink, scrollToLine } from './use-caret-line-in-view'

const view = { top: 100, bottom: 300 }
const height = 26

describe('scrollToLine', () => {
  it('moves nothing while the line is fully in view', () => {
    expect(scrollToLine({ top: 100, height }, view)).toBe(0)
    expect(scrollToLine({ top: 274, height }, view)).toBe(0)
  })

  it('brings a line below the view up with one more line under it', () => {
    expect(scrollToLine({ top: 370, height }, view)).toBe(370 + 2 * 26 - 300)
  })

  it('treats a line that is cut by the lower edge as below the view', () => {
    expect(scrollToLine({ top: 290, height }, view)).toBe(290 + 2 * 26 - 300)
  })

  it('never pushes the line out at the top of a very low view', () => {
    expect(scrollToLine({ top: 162, height }, { top: 100, bottom: 140 })).toBe(162 - 100)
  })

  it('brings a line above the view down with one more line over it', () => {
    expect(scrollToLine({ top: -64, height }, view)).toBe(-64 - 26 - 100)
  })
})

describe('scrollAfterShrink', () => {
  const before = 260

  it('follows a line that the lower edge has just taken', () => {
    expect(scrollAfterShrink({ top: 330, height }, view, before)).toBe(330 + 2 * 26 - 300)
  })

  it('moves nothing while the line is still in view', () => {
    expect(scrollAfterShrink({ top: 200, height }, view, before)).toBe(0)
  })

  it('leaves a manager alone who had scrolled away from the line', () => {
    expect(scrollAfterShrink({ top: 400, height }, view, before)).toBe(0)
    expect(scrollAfterShrink({ top: 20, height }, view, before)).toBe(0)
  })

  it('moves nothing when the box grew', () => {
    expect(scrollAfterShrink({ top: 330, height }, view, 150)).toBe(0)
  })
})
