// The top of an open review on a phone: one line of facts under the header's title, then
// one row of equal buttons. The toolbar fills it, and the placeholder that stands in while
// the review loads draws the same boxes, so nothing moves when it arrives.
//
// The sheet names the group (`group/case-sheet`) the header and the facts find each other
// by: with facts below it the title moves up, and under a header the facts move into the
// room that leaves. Each half alone keeps an ordinary bar.
import type { ReactNode } from 'react'
import { cn } from '#/shared/class-names/utils'

/**
 * The line of facts. Under the sheet's header it is pulled up 29 px, which puts its first
 * line in the lower half of the 60 px bar, and starts at 54 px, the title's own x. Its box
 * ends before the back arrow and the menu, so it never lies over them. All of this is set
 * in rem, as the header is: a browser with larger text moves both alike.
 *
 * The facts wrap. Each brings the middle dot before it in its own padding, and the line
 * starts that much to the left of a box that clips: the first fact of every line loses its
 * dot and no line ends in one. The box is 4 px wider than the facts on both sides, the
 * room of a focus ring.
 *
 * `stacked` says that the status and the date below it can both be pressed. Then the
 * buttons stand further down, so that each of the two lines has a finger's height.
 */
export function CaseFacts({
  stacked = false,
  children,
}: Readonly<{ stacked?: boolean; children: ReactNode }>) {
  return (
    <div
      data-case-facts=""
      data-stacked={stacked || undefined}
      className={cn(
        'mt-2.5 mr-11.5 mb-2.5 ml-12.5 overflow-x-clip px-1 text-[13px] leading-4.5 group-has-[header]/case-sheet:-mt-7.25',
        stacked && 'has-data-[slot=popover-trigger]:mb-5.25',
      )}
    >
      <div className="-ml-3.75 flex flex-wrap gap-y-0.5 [&_[data-fact]:has(svg)]:gap-1">
        {children}
      </div>
    </div>
  )
}

/** One fact and the dot that parts it from the one before; nothing at all without a fact. */
export function CaseFact({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="relative flex min-w-0 pl-3.75 before:absolute before:top-[0.53125rem] before:left-[0.40625rem] before:size-0.5 before:rounded-full before:bg-muted-foreground empty:hidden">
      {children}
    </div>
  )
}

/** Two facts that stay beside each other at every width. */
export function CaseFactPair({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex min-w-0">{children}</div>
}

/**
 * What makes a fact that can be pressed a 44 px target while its line stays 18 px: a pad.
 * It covers the 13 px down to the buttons and 26 px upwards. Of two `stacked` ones the
 * upper reaches up from its last line (`CASE_FACT_PAD_UPPER`) and the lower one down, to
 * the buttons. It lies above its neighbors (`z-1`), so it is whole also where a fact that
 * cannot be pressed wraps to the line below.
 */
export const CASE_FACT_PAD =
  'relative z-1 after:absolute after:inset-x-0 after:-top-6.5 after:-bottom-3.25 in-data-stacked:after:-top-0.5 in-data-stacked:after:-bottom-6'
export const CASE_FACT_PAD_UPPER =
  'relative after:absolute after:inset-x-0 after:-top-6.5 after:bottom-0'

/** A mark before the words of a fact, level with their first line when they wrap. */
export function CaseFactMark({ children }: Readonly<{ children: ReactNode }>) {
  return <span className="flex h-4.5 shrink-0 items-center">{children}</span>
}

/**
 * The row of buttons: thirds of the width, however many there are, so a button has the
 * same size for everyone. Where a third is too narrow for the words (a zoomed page, larger
 * text) a button is as wide as they are, and the row goes on below. It draws nothing for a
 * viewer without a move.
 */
export function CaseActions({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div
      role="group"
      className="mt-0.75 mb-2.5 flex flex-wrap gap-2 px-4 *:basis-[calc((100%-1rem)/3)] empty:hidden"
    >
      {children}
    </div>
  )
}

/**
 * The glyph and the word of one button, centred. They may use the button's own padding,
 * up to 4 px from its edge, and where a third of the width is narrow (a phone below
 * 360 px) the glyph and the gap are one step smaller.
 */
export function CaseActionLabel({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <span className="-mx-2 flex min-w-0 items-center justify-center gap-2 @max-[22.5rem]:gap-1 @max-[22.5rem]:[&>svg]:size-3.5">
      {children}
    </span>
  )
}

/** A glyph that only repeats its word: there it goes, and the word keeps its air. */
export function CaseSpareGlyph({ children }: Readonly<{ children: ReactNode }>) {
  return <span className="contents @max-[22.5rem]:hidden">{children}</span>
}
