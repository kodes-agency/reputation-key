/**
 * How many lines of a text field are on screen: its box without the padding above the
 * words, cut by the scroller it sits in. A browser spec runs it in the page too, so it
 * names nothing outside itself.
 */
export function visibleLines(field: Element): number {
  let scroller = field.parentElement
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement
  }
  const view = (scroller ?? document.documentElement).getBoundingClientRect()
  const box = field.getBoundingClientRect()
  const { lineHeight, paddingTop } = getComputedStyle(field)
  const top = Math.max(box.top + parseFloat(paddingTop), view.top)
  const bottom = Math.min(box.bottom, view.bottom)
  return (bottom - top) / parseFloat(lineHeight)
}

/**
 * Where a line of a text field stands on screen, counted from 1, and whether nothing cuts
 * it or covers it. Like the function above it names nothing outside itself.
 */
export function lineOnScreen(
  field: Element,
  line: number,
): Readonly<{ y: number; visible: boolean }> {
  const { lineHeight, paddingTop } = getComputedStyle(field)
  const box = field.getBoundingClientRect()
  const height = parseFloat(lineHeight)
  const top = box.top - field.scrollTop + parseFloat(paddingTop) + (line - 1) * height
  const isField = (y: number) =>
    document.elementFromPoint(box.left + box.width / 2, y) === field
  return {
    y: top + height / 2,
    visible: isField(top + 1) && isField(top + height - 1),
  }
}
