// Inbox composer — putting the caret in region 4 without moving the pane.
//
// Both of the obvious ways to reveal a field walk EVERY scrollable ancestor:
// `focus()` does it unless told not to, and `scrollIntoView` does it always.
// The pane's column is `overflow: hidden`, which is still programmatically
// scrollable, so either of them can scroll region 1 (the header: Close detail,
// Escalate / Resolve, the copy menu) and region 2 (the case strip) off the top
// of a box with no scrollbar, no wheel and no touch to bring them back —
// measured at 60–118 px on the reply half's `scrollIntoView`, and it stayed
// there. Region 4 is a scroller of its own, so the caret moves THAT box and
// nothing above it.

/** The first box from `start` outwards that actually scrolls vertically right now, or null. */
export function nearestScroller(start: HTMLElement | null): HTMLElement | null {
  for (let box = start; box !== null; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box)
    const scrolls = overflowY === 'auto' || overflowY === 'scroll'
    if (scrolls && box.scrollHeight > box.clientHeight) return box
  }
  return null
}

/**
 * Focus `field` and, only if it is out of view, scroll the one box that owns
 * it — by the smallest amount that brings it back, which is `block: 'nearest'`
 * without `scrollIntoView`'s licence to move everything else too.
 */
export function putCaretIn(field: HTMLElement): void {
  field.focus({ preventScroll: true })
  const scroller = nearestScroller(field.parentElement)
  if (scroller === null) return
  const view = scroller.getBoundingClientRect()
  const box = field.getBoundingClientRect()
  if (box.top >= view.top && box.bottom <= view.bottom) return
  scroller.scrollTop += box.top < view.top ? box.top - view.top : box.bottom - view.bottom
}

/**
 * Gives the caret back to `field` after work that took a moment, unless the manager has
 * moved on since. The button that started the work is often gone by then, and its focus
 * with it: lost to the page, or to the sheet around the box, which catches it. The sheet
 * also has the focus after `Back to review`, so that one counts only while writing. A
 * hidden field takes no caret and has no place to scroll to, so a preview over it stays put.
 */
export function returnCaretTo(field: HTMLElement | null, box: HTMLElement | null): void {
  const at = document.activeElement
  if (!field || field.hidden || !box || !at) return
  const isHere = at === document.body || box.contains(at)
  const isCaughtBySheet = at.contains(box) && box.closest('[data-writing]') !== null
  if (isHere || isCaughtBySheet) putCaretIn(field)
}
