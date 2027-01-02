import { describe, expect, it } from 'vitest'
import { keyboardViewport, viewHeight } from './use-visual-viewport'

const WINDOW_HEIGHT = 844

describe('keyboardViewport', () => {
  it('gives the visible part of the page while the keyboard covers the rest', () => {
    const viewport = { height: WINDOW_HEIGHT - 101, offsetTop: 60, scale: 1 }
    expect(keyboardViewport(viewport, WINDOW_HEIGHT)).toEqual({
      height: 743,
      offsetTop: 60,
    })
  })

  it('takes a small difference for browser bars, not for a keyboard', () => {
    const viewport = { height: WINDOW_HEIGHT - 100, offsetTop: 0, scale: 1 }
    expect(keyboardViewport(viewport, WINDOW_HEIGHT)).toBeNull()
  })

  it('ignores a page the reader has zoomed', () => {
    const viewport = { height: WINDOW_HEIGHT / 1.2, offsetTop: 0, scale: 1.2 }
    expect(keyboardViewport(viewport, WINDOW_HEIGHT)).toBeNull()
  })

  it('has no answer where the browser reports no visual viewport', () => {
    expect(keyboardViewport(null, WINDOW_HEIGHT)).toBeNull()
  })
})

describe('viewHeight', () => {
  it('has room for everything from 380 px', () => {
    expect(viewHeight(508)).toBeUndefined()
    expect(viewHeight(380)).toBeUndefined()
  })

  it('is low below that, and very low under 240 px', () => {
    expect(viewHeight(379.5)).toBe('low')
    expect(viewHeight(240)).toBe('low')
    expect(viewHeight(239.5)).toBe('very-low')
  })
})
