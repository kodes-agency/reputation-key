// What a finger needs in a phone's writing view and a mouse does not.
import { useEffect, useRef, type MouseEvent } from 'react'
import { returnCaretTo } from './composer-caret'

/** Focusing a field from code opens the keyboard over half of this screen. */
export function isTouchScreen(): boolean {
  return window.matchMedia('(pointer: coarse)').matches
}

/**
 * Gives the caret back after work that took a moment, as `returnCaretTo` does, except
 * where that would open a phone's keyboard without a tap.
 */
export function returnCaretAfterWait(
  field: HTMLElement | null,
  box: HTMLElement | null,
): void {
  if (box?.closest('[data-writing]') && isTouchScreen()) return
  returnCaretTo(field, box)
}

/** Marks the button that moves the reply forward, for `usePressGuard`. */
export const FORWARD = 'data-forward'

/**
 * The row changes under a finger that is already down, for example when a draft arrives.
 * The click that follows lands on the button that took the place of the pressed one, so
 * the forward button takes only a click whose press began on it. A click with no press,
 * as a keyboard sends, always counts.
 */
export function usePressGuard(active: boolean): (event: MouseEvent) => void {
  const pressed = useRef<EventTarget | null>(null)
  useEffect(() => {
    if (!active) return
    const press = (event: Event) => {
      pressed.current = event.target
    }
    const end = () => {
      pressed.current = null
    }
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('pointercancel', end, true)
    window.addEventListener('click', end)
    return () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointercancel', end, true)
      window.removeEventListener('click', end)
    }
  }, [active])
  return (event) => {
    const began = pressed.current
    pressed.current = null
    if (event.detail === 0 || began === null || !(event.target instanceof Element)) return
    const forward = event.target.closest(`[${FORWARD}]`)
    if (forward === null || (began instanceof Node && forward.contains(began))) return
    event.preventDefault()
    event.stopPropagation()
  }
}
