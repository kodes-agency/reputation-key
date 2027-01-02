// The keyboard opens after the press that asked for it and covers the lower part of the
// sheet, often the very line the manager pressed. A phone shows that line again only once
// a letter is typed.
import { useEffect, useLayoutEffect } from 'react'
import { nearestScroller } from '#/contexts/reputation/replies/ui/composer/composer-caret'

/**
 * How far a scroller moves so that `line` stands inside `view`, with one more line beyond
 * it. Zero while the line is already there.
 */
export function scrollToLine(
  line: Readonly<{ top: number; height: number }>,
  view: Readonly<{ top: number; bottom: number }>,
): number {
  const bottom = line.top + line.height
  if (line.top < view.top) return line.top - line.height - view.top
  if (bottom <= view.bottom) return 0
  // A view of less than two lines has nothing to spare: the line itself comes first.
  return Math.min(bottom + line.height - view.bottom, line.top - view.top)
}

/**
 * The same for a box that lost height at its lower edge while the manager was typing, as
 * when a message appears above the buttons. A line that had already been scrolled away is
 * left where it is.
 */
export function scrollAfterShrink(
  line: Readonly<{ top: number; height: number }>,
  view: Readonly<{ top: number; bottom: number }>,
  heightBefore: number,
): number {
  const wasInView =
    line.top >= view.top && line.top + line.height <= view.top + heightBefore
  return wasInView ? scrollToLine(line, view) : 0
}

/**
 * The line that holds the caret, as it stands on screen. No browser says where the caret
 * of a text field is, so a copy of the field takes the text up to the end of the word
 * with the caret, and its height shows how many lines that fills.
 */
function caretLine(field: HTMLTextAreaElement) {
  const style = getComputedStyle(field)
  const height = parseFloat(style.lineHeight)
  const restOfWord = /^\S*/.exec(field.value.slice(field.selectionEnd))?.[0] ?? ''
  const copy = field.cloneNode() as HTMLTextAreaElement
  copy.removeAttribute('id')
  copy.value = field.value.slice(0, field.selectionEnd) + restOfWord
  Object.assign(copy.style, {
    position: 'absolute',
    visibility: 'hidden',
    width: `${field.offsetWidth}px`,
    height: '0',
    minHeight: '0',
  })
  field.after(copy)
  const textHeight = copy.scrollHeight - parseFloat(style.paddingBottom)
  copy.remove()
  const fieldTop = field.getBoundingClientRect().top - field.scrollTop
  return { top: fieldTop + textHeight - height, height }
}

/** The reply's region and what stands under its text (`composer-dock-rows.ts`). */
function writingRows(field: HTMLTextAreaElement) {
  const region = field.closest<HTMLElement>('[data-writing]')
  return { region, foot: region?.querySelector('[data-writing-foot]') ?? null }
}

/** What a box shows of the text: the foot covers the lower edge of a region that scrolls. */
function visiblePart(box: HTMLElement, foot: Element | null) {
  const { top, bottom } = box.getBoundingClientRect()
  return { top, bottom: Math.min(bottom, foot?.getBoundingClientRect().top ?? bottom) }
}

/** Watches everything that can take height from the text while the manager types. */
function followShrinking(field: HTMLTextAreaElement): () => void {
  const row = field.parentElement
  const { region, foot } = writingRows(field)
  // Any of the three can be the one that scrolls, and that can change with the height.
  const boxes = [field, row, region].filter((box) => box !== null)
  const measure = () =>
    boxes.map((box) => {
      const { top, bottom } = visiblePart(box, foot)
      return bottom - top
    })
  let heights = measure()
  const observer = new ResizeObserver(() => {
    const scroller = nearestScroller(field)
    const before = heights[boxes.findIndex((box) => box === scroller)]
    heights = measure()
    if (!scroller || before === undefined || document.activeElement !== field) return
    const view = visiblePart(scroller, foot)
    scroller.scrollTop += scrollAfterShrink(caretLine(field), view, before)
  })
  for (const box of [field, row, foot]) if (box) observer.observe(box)
  return () => observer.disconnect()
}

/**
 * Keeps the line with the caret on screen while a phone writes: when `visibleHeight`, the
 * part of the screen above an open keyboard, arrives or changes, and when the field loses
 * height to a row under it.
 */
export function useCaretLineInView(
  writing: boolean,
  visibleHeight: number | undefined,
): void {
  useEffect(() => {
    if (!writing) return
    let stop: (() => void) | undefined
    const follow = () => {
      stop?.()
      const field = document.activeElement
      stop = field instanceof HTMLTextAreaElement ? followShrinking(field) : undefined
    }
    follow()
    document.addEventListener('focusin', follow)
    return () => {
      document.removeEventListener('focusin', follow)
      stop?.()
    }
  }, [writing])
  useLayoutEffect(() => {
    const field = document.activeElement
    if (visibleHeight === undefined || !(field instanceof HTMLTextAreaElement)) return
    // The text has one scroller, and a very low window adds the region around it.
    const { foot } = writingRows(field)
    let scroller = nearestScroller(field)
    while (scroller) {
      scroller.scrollTop += scrollToLine(caretLine(field), visiblePart(scroller, foot))
      scroller = nearestScroller(scroller.parentElement)
    }
  }, [visibleHeight])
}
