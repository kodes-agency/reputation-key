import { createContext, useContext, useSyncExternalStore } from 'react'
import { isHintBelow, UNKNOWN_VIEWPORT, type ViewportHint } from './viewport-hint'

/**
 * The request's viewport hint, provided by the authenticated layout from its
 * loader. Without a provider (Storybook, tests) the server render keeps the
 * wide layout.
 */
export const ViewportHintContext = createContext<ViewportHint>(UNKNOWN_VIEWPORT)

// One subscription for every breakpoint: a width query can only change when
// the window resizes, and the snapshot is a boolean, so a resize that crosses
// no breakpoint re-renders nothing. Module-level, so it is never resubscribed.
// This hook sits in a first-paint chunk (scripts/check-bundle-budget.mjs).
function subscribeToResize(onStoreChange: () => void): () => void {
  window.addEventListener('resize', onStoreChange)
  return () => window.removeEventListener('resize', onStoreChange)
}

/**
 * Is the viewport narrower than `breakpointPx`? The browser answers with
 * `matchMedia`. The server render, and the hydration that must match it, answer
 * from the request's viewport hint, so a phone's first paint is already the
 * phone layout.
 */
export function useViewportBelow(breakpointPx: number): boolean {
  const hint = useContext(ViewportHintContext)
  return useSyncExternalStore(
    subscribeToResize,
    // In rem, as the CSS breakpoints are, so the two agree under larger text too.
    () => window.matchMedia(`(width < ${breakpointPx / 16}rem)`).matches,
    () => isHintBelow(hint, breakpointPx),
  )
}
