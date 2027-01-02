// How the top of an open review is measured on a phone: the header, the line of facts
// under its title and the row of buttons. Shared by the stories of the toolbar alone and
// of the whole sheet.
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { textBox } from './text-box'

const HEADER_PX = 60
/** The air above and below the title and its first line of facts. */
const HEADER_AIR_PX = 11
const GUTTER_PX = 16
const BUTTON_GAP_PX = 8
const TARGET_PX = 44
/** The air under the facts and under the buttons, down to the line that ends the area. */
const FOOT_PX = 10
/** Between the facts and the buttons. */
const ROW_AIR_PX = 13
/** The same where two facts that can be pressed stand on two lines. */
export const STACKED_ROW_AIR_PX = 24
const LINE_PX = 1
/** Between a button's edge and what it holds, on the narrowest phone and wider letters. */
const MIN_AIR_PX = 4
const FACT_LINE_PX = 18
/** Between an open menu and the edges of the screen. */
const MENU_AIR_PX = 8
const ROUNDING_PX = 0.5
const TRANSPARENT = 'rgba(0, 0, 0, 0)'

const box = (element: Element): DOMRect => element.getBoundingClientRect()
const css = (element: Element): CSSStyleDeclaration => getComputedStyle(element)

export const caseToolbar = (): HTMLElement =>
  within(document.body).getByRole('region', { name: 'Case status' })

export const factsOf = (area: Element): HTMLElement =>
  area.querySelector<HTMLElement>('[data-case-facts]')!

export const actionsOf = (area: Element): HTMLElement | null =>
  area.querySelector<HTMLElement>('[role="group"]')

const headerOf = (): HTMLElement =>
  within(document.body).getByRole('button', { name: 'Back to list' }).closest('header')!

const titleOf = (): HTMLElement =>
  within(headerOf()).getByText(/^(Google review|Private feedback)$/)

/** A button takes a moment to a new size or ring; what is measured is where it ends. */
export function finishTransitions(): void {
  for (const animation of document.getAnimations()) {
    if (animation instanceof CSSTransition) animation.finish()
  }
}

/** The element with exactly these words, also where the last one is held to its chevron. */
const holding = (area: HTMLElement, words: string): HTMLElement =>
  within(area).getByText(
    (own, element) =>
      own === words ||
      (element?.textContent === words &&
        !Array.from(element.children).some((child) => child.textContent === words)),
  )

/** A fact drawn with the middle dot that parts it from the one before. */
type PartedFact = Readonly<{
  fact: DOMRect
  dot: Readonly<{ left: number; right: number; color: string }>
}>

function partedFacts(facts: HTMLElement): ReadonlyArray<PartedFact> {
  return Array.from(facts.querySelectorAll('*')).flatMap((element) => {
    const drawn = getComputedStyle(element, '::before')
    if (drawn.content === 'none' || element.getClientRects().length === 0) return []
    const fact = box(element)
    const left = fact.left + Number.parseFloat(drawn.left)
    const right = left + Number.parseFloat(drawn.width)
    return [{ fact, dot: { left, right, color: drawn.backgroundColor } }]
  })
}

/** The facts line by line, from the top. */
function factLines(facts: HTMLElement): ReadonlyArray<ReadonlyArray<PartedFact>> {
  const all = partedFacts(facts)
  const tops = [...new Set(all.map(({ fact }) => Math.round(fact.top)))]
  return tops
    .sort((a, b) => a - b)
    .map((top) => all.filter(({ fact }) => Math.round(fact.top) === top))
}

/** A dot stands between two facts of a line: none before the first, none after the last. */
function expectDotsOnlyBetween(facts: HTMLElement): void {
  const edge = box(facts).left
  for (const [first, ...others] of factLines(facts)) {
    expect(first?.dot.right, 'the first dot is cut off').toBeLessThanOrEqual(edge)
    for (const { dot } of others) {
      expect(dot.left).toBeGreaterThan(edge)
      expect(dot.color).not.toBe(TRANSPARENT)
    }
  }
}

/**
 * The facts start under the title, at its own x, in a box that ends before the header's
 * two buttons. True at every size of the browser's text, since both are set in its unit.
 */
export function expectUnderTitle(): void {
  const facts = factsOf(caseToolbar())
  const mark = facts.querySelector('[aria-hidden="true"]')!
  expect(Math.abs(box(mark).left - textBox(titleOf()).left)).toBeLessThanOrEqual(1)
  expect(factLines(facts)[0]?.[0]?.fact.top).toBeCloseTo(box(titleOf()).bottom, 0)
  expectDotsOnlyBetween(facts)
  const { left, right } = box(facts)
  for (const button of within(headerOf()).getAllByRole('button')) {
    const beside =
      box(button).right <= left + ROUNDING_PX || box(button).left >= right - ROUNDING_PX
    expect(beside, `${button.getAttribute('aria-label')} is clear of the facts`).toBe(
      true,
    )
  }
}

/** The initials of who has the item stay in the first line of their fact. */
function expectDiscsInTheirLine(facts: HTMLElement): void {
  for (const disc of facts.querySelectorAll('[data-slot="owner-disc"]')) {
    const line = box(disc.closest('[data-fact]')!).top
    expect(box(disc).top, 'initials in their line').toBeGreaterThanOrEqual(line)
    expect(box(disc).bottom).toBeLessThanOrEqual(line + FACT_LINE_PX)
  }
}

/** The height a finger can press on, straight up and down from the control's middle. */
function pressedHeight(control: Element): number {
  const { left, top, width, height } = box(control)
  const x = left + width / 2
  const middle = top + height / 2
  const isIt = (y: number) => {
    const hit = document.elementFromPoint(x, y)
    return hit !== null && control.contains(hit)
  }
  let up = middle
  let down = middle
  while (isIt(up - 1)) up -= 1
  while (isIt(down + 1)) down += 1
  return down - up + 1
}

/**
 * The facts, the status first and in this order, on this many lines (`null` where wider
 * letters may take one more), start under the title and run past nothing. Every one that
 * can be pressed is a whole finger high, which also says that no other control lies over
 * it.
 */
export function expectFacts(
  words: ReadonlyArray<string>,
  lineCount: number | null = 1,
): void {
  const facts = factsOf(caseToolbar())
  const places = words.map((word) => textBox(holding(facts, word)))
  const order = [...places].sort((a, b) => a.top - b.top || a.left - b.left)
  expect(places, 'facts in reading order').toEqual(order)
  if (lineCount !== null) {
    expect(factLines(facts), 'lines of facts').toHaveLength(lineCount)
  }
  expectUnderTitle()
  expectDiscsInTheirLine(facts)
  expect(css(holding(facts, words[0]!)).color).toBe(css(titleOf()).color)
  for (const { right } of places) {
    expect(right).toBeLessThanOrEqual(window.innerWidth - GUTTER_PX - TARGET_PX + 14)
  }
  for (const control of within(facts).queryAllByRole('button')) {
    expect(
      pressedHeight(control),
      `${control.getAttribute('aria-label')} can be pressed`,
    ).toBeGreaterThanOrEqual(TARGET_PX - 2)
  }
}

/** The glyph and the word of a button; what only a screen reader gets takes no place. */
const heldBy = (button: HTMLElement): ReadonlyArray<DOMRect> =>
  Array.from(button.querySelectorAll('span > svg, span:not(:has(*))'))
    .filter((part) => css(part).position !== 'absolute')
    .map(box)
    .filter(({ width }) => width > 0)

/** What a button holds stands in its middle, with air at both ends. */
function expectCentered(button: HTMLElement): void {
  const own = box(button)
  const held = heldBy(button)
  const before = Math.min(...held.map(({ left }) => left)) - own.left
  const after = own.right - Math.max(...held.map(({ right }) => right))
  expect(Math.abs(before - after)).toBeLessThanOrEqual(1)
  expect(before, `${button.textContent} has air`).toBeGreaterThanOrEqual(MIN_AIR_PX)
}

/**
 * One spelling for every color, a token's or a computed one. Nothing is added to the
 * page for it: that would start a `waitFor` around these checks again and again.
 */
function spelled(color: string): string {
  const ink = document.createElement('canvas').getContext('2d')!
  ink.fillStyle = color
  return String(ink.fillStyle)
}
const colorOf = (token: string): string =>
  spelled(css(document.documentElement).getPropertyValue(token))

/** A button stands out from the page's ground: in the light theme it is white as a card. */
function expectRaised(button: HTMLElement): void {
  const fill = spelled(css(button).backgroundColor)
  expect([spelled(TRANSPARENT), colorOf('--background')]).not.toContain(fill)
  if (!document.documentElement.classList.contains('dark')) {
    expect(fill).toBe(colorOf('--card'))
  }
}

const buttonsIn = (toolbar: HTMLElement): HTMLElement[] =>
  within(actionsOf(toolbar) ?? toolbar).getAllByRole('button')

/**
 * The row: these buttons, by their names, each a third of the width between the gutters,
 * as high as a finger, 8 px apart, this far under the facts; then 10 px and the one line
 * that ends the area.
 */
export function expectActions(names: ReadonlyArray<string>, air = ROW_AIR_PX): void {
  const toolbar = caseToolbar()
  const buttons = buttonsIn(toolbar)
  const third = (window.innerWidth - 2 * GUTTER_PX - 2 * BUTTON_GAP_PX) / 3
  expect(buttons).toHaveLength(names.length)
  for (const [index, button] of buttons.entries()) {
    expect(button).toHaveAccessibleName(names[index])
    const { left, top, width, height } = box(button)
    expect(width).toBeCloseTo(third, 0)
    expect(height).toBe(TARGET_PX)
    expect(left).toBeCloseTo(GUTTER_PX + index * (third + BUTTON_GAP_PX), 0)
    expect(top).toBe(box(buttons[0]!).top)
    expectCentered(button)
    expectRaised(button)
  }
  expect(box(buttons[0]!).top - box(factsOf(toolbar)).bottom).toBe(air)
  expect(box(toolbar).bottom).toBe(box(buttons[0]!).bottom + FOOT_PX + LINE_PX)
}

/**
 * A zoomed page or larger text: a button is as wide as what it holds and the row goes on
 * below, so nothing leaves its button and no two buttons meet.
 */
export function expectWordsInTheirButtons(): void {
  const buttons = buttonsIn(caseToolbar())
  for (const [index, button] of buttons.entries()) {
    const { left, right, top, bottom } = box(button)
    expect(left).toBeGreaterThanOrEqual(GUTTER_PX - ROUNDING_PX)
    expect(right).toBeLessThanOrEqual(window.innerWidth - GUTTER_PX + ROUNDING_PX)
    for (const part of heldBy(button)) {
      expect(part.left, `${button.textContent} in its box`).toBeGreaterThanOrEqual(left)
      expect(part.right, `${button.textContent} in its box`).toBeLessThanOrEqual(right)
    }
    for (const other of buttons.slice(index + 1).map(box)) {
      expect(other.left >= right || other.top >= bottom || other.bottom <= top).toBe(true)
    }
  }
}

/** No buttons: no empty row either, and the line follows the facts. */
export function expectNoActions(): void {
  const toolbar = caseToolbar()
  const row = actionsOf(toolbar)
  expect(row === null || row.getClientRects().length === 0).toBe(true)
  const gap = box(toolbar).bottom - LINE_PX - box(factsOf(toolbar)).bottom
  expect(gap).toBeGreaterThanOrEqual(FOOT_PX)
  expect(gap).toBeLessThanOrEqual(HEADER_AIR_PX)
}

/** Words whole on the screen, not cut and not left to a screen reader. */
export function expectWhole(words: ReadonlyArray<string>): void {
  for (const word of words) {
    const element = holding(caseToolbar(), word)
    expect(box(element).width, `${word} is on screen`).toBeGreaterThan(20)
    expect(element.scrollWidth, `${word} is whole`).toBeLessThanOrEqual(
      element.clientWidth,
    )
  }
}

/** The chevron of a status stands right behind its last word, on the same line. */
export function expectChevronAtLastWord(facts: HTMLElement): void {
  const status = within(facts).getByRole('button', { name: /^Work status: / })
  const texts = document.createTreeWalker(status, NodeFilter.SHOW_TEXT)
  let lastWord: DOMRect | undefined
  while (texts.nextNode()) {
    const words = document.createRange()
    words.selectNodeContents(texts.currentNode)
    lastWord =
      Array.from(words.getClientRects())
        .filter(({ width }) => width > 2)
        .at(-1) ?? lastWord
  }
  const chevron = box(status.querySelector('svg.lucide-chevron-down')!)
  const middle = (chevron.top + chevron.bottom) / 2
  const at = `${status.textContent} at ${box(facts.closest('section')!).width} px`
  expect(middle, at).toBeGreaterThan(lastWord!.top)
  expect(middle, at).toBeLessThan(lastWord!.bottom)
  expect(chevron.left - lastWord!.right, at).toBeGreaterThanOrEqual(0)
  expect(chevron.left - lastWord!.right, at).toBeLessThan(4)
}

/** The menu of this control keeps its air to both edges of the screen. */
export async function expectMenuOffTheEdges(control: HTMLElement): Promise<void> {
  await userEvent.click(control)
  const menu = await within(document.body).findByRole('menu')
  await waitFor(() => {
    // The box that places the menu; the menu itself grows into it while it opens.
    const { left, right } = box(menu.parentElement!)
    expect(left).toBeGreaterThanOrEqual(MENU_AIR_PX)
    expect(right).toBeLessThanOrEqual(window.innerWidth - MENU_AIR_PX)
  })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull())
}

/** The whole ring of the control a keyboard is on can be seen. */
export function expectRingOnScreen(control: HTMLElement): void {
  finishTransitions()
  const { outlineStyle, outlineWidth, outlineOffset } = css(control)
  const reach = Number.parseFloat(outlineWidth) + Number.parseFloat(outlineOffset)
  expect(outlineStyle).toBe('solid')
  expect(box(control).left - reach).toBeGreaterThanOrEqual(0)
  expect(box(control).right + reach).toBeLessThanOrEqual(window.innerWidth)
}

/** The header's height, and the title in it: above its facts, or alone in the middle. */
export function expectHeader(title: 'above its facts' | 'alone'): void {
  const header = box(headerOf())
  const { top, bottom } = box(titleOf())
  expect(titleOf()).toHaveStyle({ fontSize: '15px', fontWeight: '600' })
  const property = titleOf().nextElementSibling
  if (property !== null) expect(property).toHaveStyle({ fontSize: '13px' })
  expect(header.height).toBe(HEADER_PX)
  if (title === 'above its facts') {
    expect(top - header.top).toBe(HEADER_AIR_PX)
    expect(css(headerOf()).borderBottomWidth).toBe('0px')
  } else {
    expect(Math.abs(top - header.top - (header.bottom - bottom))).toBeLessThanOrEqual(1)
  }
}

/** Nothing lies over the two buttons of the header, at the middle or near a corner. */
export function expectHeaderButtonsFree(): void {
  const inset = 4
  for (const button of within(headerOf()).getAllByRole('button')) {
    const { left, right, top, bottom } = box(button)
    expect(bottom - top).toBe(TARGET_PX)
    expect(css(button).borderTopWidth).toBe('0px')
    expect(Math.abs(top + bottom - 2 * box(headerOf()).top - HEADER_PX)).toBeLessThan(1.5)
    for (const [x, y] of [
      [(left + right) / 2, (top + bottom) / 2],
      [left + inset, top + inset],
      [right - inset, top + inset],
      [left + inset, bottom - inset],
      [right - inset, bottom - inset],
    ] as const) {
      expect(button.contains(document.elementFromPoint(x, y))).toBe(true)
    }
  }
}
