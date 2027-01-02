// Does a state of the reply's writing view fit a phone with its keyboard open? For the
// stories of the real sheet.
import { expect, waitFor, within } from 'storybook/test'
import { nearestScroller } from '#/contexts/reputation/replies/ui/composer/composer-caret'
import {
  expectFilled,
  expectNoMessage,
  expectRow,
  shownMessages,
} from '#/contexts/reputation/replies/ui/composer/writing-frame-story'
import {
  setKeyboard,
  sheetHeight,
} from '#/contexts/reputation/inbox/ui/inbox-detail-sheet-writing.stories.play'
import { atWindowSize } from '#/shared/testing/phone-width'

/** Three phones, and what their keyboards leave of the window. */
const PHONES = [
  { width: 440, height: 956, visible: 419 },
  { width: 393, height: 852, visible: 325 },
  { width: 320, height: 568, visible: 195 },
] as const

/** The side every word, glyph and box keeps clear. */
const EDGE = 16
/** Layout rounding only. */
const SLACK = 0.75

type Box = Readonly<{ left: number; right: number; top: number; bottom: number }>

const cut = (box: Box, by: Box): Box => ({
  left: Math.max(box.left, by.left),
  right: Math.min(box.right, by.right),
  top: Math.max(box.top, by.top),
  bottom: Math.min(box.bottom, by.bottom),
})

/** What is left of a box inside everything that cuts it, up to the view itself. */
function onScreen(box: Box, element: Element, view: Element): Box {
  let shown = box
  for (let parent = element; ; parent = parent.parentElement!) {
    if (getComputedStyle(parent).overflowX !== 'visible')
      shown = cut(shown, parent.getBoundingClientRect())
    if (parent === view || !parent.parentElement) return shown
  }
}

/** Every line of words, glyph and drawn button box in a row, as far as it is on screen. */
function drawnIn(row: Element, view: Element): readonly Box[] {
  const drawn: Box[] = []
  const add = (box: Box, element: Element) => {
    if (!element.checkVisibility({ visibilityProperty: true })) return
    const shown = onScreen(box, element, view)
    // Words kept for a screen reader are one pixel.
    if (shown.right - shown.left > 1 && shown.bottom - shown.top > 1) drawn.push(shown)
  }
  const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  while (words.nextNode()) {
    const { currentNode: node } = words
    if (!node.textContent?.trim() || !node.parentElement) continue
    const range = document.createRange()
    // Word by word: the space a line breaks at may hang over the edge, and nobody sees it.
    for (const { 0: word, index } of node.textContent.matchAll(/\S+/g)) {
      range.setStart(node, index)
      range.setEnd(node, index + word.length)
      for (const box of range.getClientRects()) add(box, node.parentElement)
    }
  }
  const boxes =
    'svg, textarea, button:is([data-variant="default"], [data-variant="outline"])'
  for (const element of row.querySelectorAll(boxes)) {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    const inset =
      element instanceof HTMLTextAreaElement ? getComputedStyle(element) : null
    const box = {
      left: left + parseFloat(inset?.paddingLeft ?? '0'),
      right: right - parseFloat(inset?.paddingRight ?? '0'),
      top,
      bottom,
    }
    add(box, element)
  }
  return drawn
}

/** The rows of the view from the top: title, review, text, message, buttons. */
function rowsOf(view: HTMLElement) {
  const body = within(view)
  const title = body.getByRole('heading', { name: /^(Reply|Edit reply) to / })
  const field = view.querySelector('textarea')!
  const [message, buttons] = view.querySelector('[data-writing-foot]')!.children
  return {
    title: title.parentElement!.parentElement!,
    review: body.getByRole('group', { name: 'Customer review' }),
    text: field.parentElement!,
    message: message!,
    buttons: buttons!,
  }
}

type Expected = Readonly<{
  /** The whole row of buttons, from the left. */
  buttons: readonly (string | RegExp)[]
  /** The one filled button. None while AI writes. */
  filled: string | null
  /** The one message over the buttons. Without it nothing takes height there. */
  message?: string | RegExp
}>

/** Every row starts on the same edge and ends before the other one. */
async function expectOnTheEdges(view: HTMLElement) {
  const { left, right } = view.getBoundingClientRect()
  for (const [row, element] of Object.entries(rowsOf(view))) {
    const drawn = drawnIn(element, view)
    if (drawn.length === 0) continue
    const start = Math.min(...drawn.map((box) => box.left)) - left
    const end = right - Math.max(...drawn.map((box) => box.right))
    await expect({ row, start: Math.round(start) }).toEqual({ row, start: EDGE })
    await expect({ row, ends: end >= EDGE - SLACK ? 'inside' : end }).toEqual({
      row,
      ends: 'inside',
    })
  }
}

/**
 * How many lines of the reply, or of what stands in its place, nothing covers. A very low
 * view scrolls the rows above the text away, so the text is brought to its top first.
 */
function textLines(view: HTMLElement): number {
  const text = view.querySelector<HTMLElement>(
    'textarea:not([hidden]), [aria-label="Suggested reply"], [aria-label="Draft preview"]',
  )!
  const scroller = nearestScroller(text) ?? view
  const label = text.previousElementSibling?.closest('.sticky')
  const before = scroller.scrollTop
  const { fontSize, lineHeight, paddingTop } = getComputedStyle(text)
  if (scroller === view)
    view.scrollTop +=
      text.getBoundingClientRect().top +
      parseFloat(paddingTop) -
      view.getBoundingClientRect().top
  const box = text.getBoundingClientRect()
  const shown = scroller.getBoundingClientRect()
  const foot = view.querySelector('[data-writing-foot]')!.getBoundingClientRect()
  const top = Math.max(
    box.top + parseFloat(paddingTop),
    shown.top,
    label?.getBoundingClientRect().bottom ?? 0,
  )
  const bottom = Math.min(box.bottom, shown.bottom, foot.top)
  scroller.scrollTop = before
  // A line is read by its letters: the space under those of the last one may be covered.
  const line = parseFloat(lineHeight)
  return Math.floor((bottom - top + (line - parseFloat(fontSize)) / 2) / line)
}

async function expectView(expected: Expected) {
  const view = document.body.querySelector<HTMLElement>('[data-writing]')!
  await expectRow(document.body, expected.buttons)
  await expectFilled(document.body, expected.filled)
  if (expected.message === undefined) await expectNoMessage(document.body)
  else
    await expect(shownMessages(document.body)).toEqual([
      expected.message instanceof RegExp
        ? expect.stringMatching(expected.message)
        : expected.message,
    ])
  await expectOnTheEdges(view)
  await expect(view.scrollWidth).toBeLessThanOrEqual(view.clientWidth)
  await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    window.innerWidth,
  )
  await expect(textLines(view)).toBeGreaterThanOrEqual(3)
}

/**
 * The state on screen now, above the keyboard of three phones: one row of buttons, one
 * message, one edge, and at least three lines of text.
 */
export async function expectFits(expected: Expected) {
  for (const { width, height, visible } of PHONES) {
    await atWindowSize({ width, height }, async () => {
      setKeyboard(visible)
      await waitFor(() => expect(sheetHeight()).toBe(visible))
      try {
        await expectView(expected)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`${width}x${visible}: ${reason}`, { cause: error })
      }
    })
  }
  setKeyboard(null)
}
