// An open keyboard covers a fixed surface instead of shrinking it: only the visual
// viewport says what is still on screen.
import { useSyncExternalStore } from 'react'

type KeyboardViewport = Readonly<{ height: number; offsetTop: number }>

/** A smaller difference is a browser bar that slid in or out. */
const KEYBOARD_MIN_HEIGHT = 100
const ZOOM_TOLERANCE = 0.01

/** The part of the page above the keyboard, or null while no keyboard covers it. */
export function keyboardViewport(
  viewport: Pick<VisualViewport, 'height' | 'offsetTop' | 'scale'> | null,
  innerHeight: number,
): KeyboardViewport | null {
  if (!viewport || Math.abs(viewport.scale - 1) >= ZOOM_TOLERANCE) return null
  if (innerHeight - viewport.height <= KEYBOARD_MIN_HEIGHT) return null
  return { height: viewport.height, offsetTop: viewport.offsetTop }
}

/** The writing view's whole frame and three lines of text need this much. */
const LOW_VIEW_HEIGHT = 380
/** Below this the title and the review can no longer stay on screen. */
const VERY_LOW_VIEW_HEIGHT = 240

/** What the sheet calls the height above an open keyboard; its rows follow the name. */
export function viewHeight(height: number): 'low' | 'very-low' | undefined {
  if (height < VERY_LOW_VIEW_HEIGHT) return 'very-low'
  return height < LOW_VIEW_HEIGHT ? 'low' : undefined
}

let current: KeyboardViewport | null = null

/** React compares snapshots by identity, so an unchanged viewport keeps its object. */
function readViewport(): KeyboardViewport | null {
  const next = keyboardViewport(window.visualViewport, window.innerHeight)
  if (next?.height !== current?.height || next?.offsetTop !== current?.offsetTop) {
    current = next
  }
  return current
}

function subscribe(onChange: () => void): () => void {
  const viewport = window.visualViewport
  viewport?.addEventListener('resize', onChange)
  // Safari on the iPhone also scrolls the page to the focused field, which moves the
  // visible part without resizing it.
  viewport?.addEventListener('scroll', onChange)
  return () => {
    viewport?.removeEventListener('resize', onChange)
    viewport?.removeEventListener('scroll', onChange)
  }
}

export function useVisualViewport(): KeyboardViewport | null {
  return useSyncExternalStore(subscribe, readViewport, () => null)
}
