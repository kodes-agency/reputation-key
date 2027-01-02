// What is left of a phone over its keyboard, for the stories of the writing view: the
// region and the slot of `reply-composer.tsx`, without the title and the review.
import type { ReactNode } from 'react'
import { expect, within } from 'storybook/test'
import { cn } from '#/shared/class-names/utils'
import { viewHeight } from '../../../inbox/ui/use-visual-viewport'
import {
  ComposerPresentationScope,
  type ComposerPresentation,
} from './composer-presentation'
import { PRESENTATION_CLASS } from './reply-composer'

const drawn = PRESENTATION_CLASS.writing

export function WritingFrame({
  width = 440,
  height = 419,
  presentation = 'writing',
  children,
}: Readonly<{
  width?: number
  height?: number
  presentation?: ComposerPresentation
  children: ReactNode
}>) {
  return (
    <div
      data-writing
      data-view-height={viewHeight(height)}
      style={{ width: '100%', maxWidth: width, height }}
      className={cn(drawn.region, 'flex-none')}
    >
      <ComposerPresentationScope value={presentation}>
        <div className={cn('flex flex-col', drawn.slot)}>{children}</div>
      </ComposerPresentationScope>
    </div>
  )
}

/** A window as wide as the widest phone, so that the frame alone decides the width. */
export const WIDE_PHONE = {
  layout: 'fullscreen',
  viewport: {
    defaultViewport: 'widePhone',
    viewports: {
      widePhone: { name: 'Wide phone', styles: { width: '440px', height: '956px' } },
    },
  },
} as const

type Name = string | RegExp

/** The side every glyph, word and box keeps clear. */
const EDGE = 16

const view = (frame: HTMLElement) => frame.querySelector<HTMLElement>('[data-writing]')!

/** What stands under the text: the message, then the row of buttons. */
const footOf = (frame: HTMLElement) =>
  frame.querySelector<HTMLElement>('[data-writing-foot]')!
const messageOf = (frame: HTMLElement) => footOf(frame).firstElementChild!
const rowOf = (frame: HTMLElement) => footOf(frame).lastElementChild as HTMLElement

/**
 * The named buttons are the whole row: in this order, on one line, each a full target and
 * inside the view. A quiet button has no box to see, so its words stand on the edge.
 */
export async function expectRow(frame: HTMLElement, names: readonly Name[]) {
  const row = rowOf(frame)
  const buttons = names.map((name) => within(row).getByRole('button', { name }))
  await expect(within(row).getAllByRole('button')).toEqual(buttons)
  const edge = view(frame).getBoundingClientRect()
  const boxes = buttons.map((button) => button.getBoundingClientRect())
  const middles = boxes.map((box) => box.top + box.height / 2)
  await expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1)
  for (const [index, box] of boxes.entries()) {
    await expect(box.height).toBeGreaterThanOrEqual(44)
    await expect(box.width).toBeGreaterThanOrEqual(44)
    const quiet = buttons[index]!.dataset.variant === 'ghost'
    await expect(box.left).toBeGreaterThanOrEqual(edge.left + (quiet ? 4 : EDGE) - 0.5)
    await expect(box.right).toBeLessThanOrEqual(edge.right - (quiet ? 4 : EDGE) + 0.5)
    const before = boxes[index - 1]
    if (before) await expect(box.left).toBeGreaterThanOrEqual(before.right - 0.5)
  }
  await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
  await expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(edge.bottom + 0.5)
}

/** A box with nothing before it starts where the words of the reply do. */
export async function expectOnTheEdge(frame: HTMLElement, element: Element) {
  const { left } = view(frame).getBoundingClientRect()
  await expect(element.getBoundingClientRect().left - left).toBe(EDGE)
}

/**
 * The one filled button on screen, or none. The chevron joined to it is filled with it, and
 * the note's form stays in the document behind the reply.
 */
export async function expectFilled(frame: HTMLElement, name: string | null) {
  const filled = [...frame.querySelectorAll('button[data-variant="default"]')]
    .filter((button) => button.checkVisibility())
    .map((button) => button.textContent)
    .filter((words) => words !== '')
  await expect(filled).toEqual(name === null ? [] : [name])
}

/** The messages above the row that take up room on screen: one, or none. */
export function shownMessages(frame: HTMLElement): readonly (string | null)[] {
  return [...messageOf(frame).querySelectorAll('p')]
    .filter((message) => message.getBoundingClientRect().height > 8)
    .map((message) => message.textContent)
}

/** Nothing to say takes no room. */
export async function expectNoMessage(frame: HTMLElement) {
  await expect(shownMessages(frame)).toEqual([])
  await expect(messageOf(frame).getBoundingClientRect().height).toBeLessThanOrEqual(1)
}
