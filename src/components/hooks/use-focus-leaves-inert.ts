import {
  useCallback,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type RefObject,
} from 'react'

const FOCUSABLE = 'button:not([disabled]), [role="radio"], [tabindex="0"]'

/** The first control in `root` a person can see (not under `display: none`). */
function firstVisibleControl(root: HTMLElement): HTMLElement | null {
  for (const candidate of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (candidate.getClientRects().length > 0) return candidate
  }
  return null
}

/**
 * While `inert` is true the content is not interactive, and a browser then drops
 * focus that was inside it onto the page, so a keyboard user loses their place.
 * This moves that focus to the first visible control in `target` instead.
 *
 * Focus is noted while it is inside the content (spread the returned handlers on
 * it), because by the time the inert attribute is applied the browser may
 * already have taken it away; a blur that goes to another element outside the
 * content ends the note.
 */
export function useFocusLeavesInert(
  inert: boolean,
  content: RefObject<HTMLElement | null>,
  target: RefObject<HTMLElement | null>,
): Readonly<{ onFocus: () => void; onBlur: (event: FocusEvent<HTMLElement>) => void }> {
  const hadFocus = useRef(false)
  const onFocus = useCallback(() => {
    hadFocus.current = true
  }, [])
  const onBlur = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const next = event.relatedTarget
      if (next instanceof Node && !content.current?.contains(next)) {
        hadFocus.current = false
      }
    },
    [content],
  )

  useLayoutEffect(() => {
    if (!inert) return
    const root = content.current
    const home = target.current
    if (!root || !home) return
    const active = document.activeElement
    const focusWasInside =
      root.contains(active) ||
      (hadFocus.current && (active === null || active === document.body))
    hadFocus.current = false
    if (focusWasInside) firstVisibleControl(home)?.focus()
  }, [inert, content, target])
  return { onFocus, onBlur }
}
