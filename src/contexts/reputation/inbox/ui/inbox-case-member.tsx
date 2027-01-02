// The case toolbar's control geometry and the edge rules that keep a control's
// own border beside a fact, in one place so the three members cannot drift
// apart. The fact itself (`Fact`) lives in `ui/fact.tsx`, shared so the portal
// workspace prints its facts the same way.
//
// A fact is plain 13 px text with a glyph and NO box: `ButtonGroupText` with the
// primitive's own box (`rounded-md border bg-muted shadow-xs`) taken off. Boxed,
// a fact and a control are hard to tell apart (fill contrast 1.05:1 light,
// 1.09:1 dark).
//
// Every control prints a word below `md`, 44 px tall (the Button's own touch
// height). Only the priority member is ever a glyph square, and only from `md`,
// by the TOOLBAR's width and not the window's (`iconBelow="@lg"`): the detail
// pane is as narrow as 424 px of toolbar on a 1280 px laptop
// (`inbox-priority-control.tsx`).
import type { ComponentProps } from 'react'
import {
  DropdownMenuContent,
  MENU_COLLISION_PADDING_PX,
} from '#/components/ui/dropdown-menu'
import { cn } from '#/shared/class-names/utils'

/**
 * Which half of a member to draw. A phone keeps them apart: what can be pressed is in a row
 * of buttons, and what only informs is in the line under the title. A member with nothing
 * for the half asked for draws nothing. From `md` there is no part: the member draws what
 * this viewer gets of it, in its one place in the group.
 */
export type CasePart = 'action' | 'fact'

/**
 * Restores a control's own edge where it meets a fact. `ButtonGroup` squares
 * every inner corner and drops every non-first member's left border
 * (`ui/button-group.tsx:13`), which is right between two outlined buttons and
 * wrong beside a fact, which draws no box: `● Open [GH ▾]` would lose
 * the owner trigger's left border and both its left radii. Each selector is one
 * attribute more specific than the group's own (0,3,0 against 0,2,0), so the
 * result does not depend on the order Tailwind emits the two rules in.
 *
 * The facts are found by `data-fact`, not by position, because which
 * members are facts depends on the viewer's permissions and on the item: a
 * Member can see `● Open [👤 ▾] ⚑ Escalated`, a fact on both sides of one
 * control.
 */
export const CASE_GROUP_CLASS =
  '[&>[data-fact]+:not([data-fact])]:rounded-l-md [&>[data-fact]+:not([data-fact])]:border-l [&>:not([data-fact]):has(+[data-fact])]:rounded-r-md'

/**
 * The menu of one control. On a phone the control may stand in the middle of the screen,
 * and a menu holds names, so it keeps off both edges: it moves back, and a line too long
 * for the screen wraps.
 */
export function CaseMenu({
  className,
  children,
}: Pick<ComponentProps<typeof DropdownMenuContent>, 'className' | 'children'>) {
  return (
    <DropdownMenuContent
      align="start"
      collisionPadding={MENU_COLLISION_PADDING_PX}
      className={cn('max-w-[calc(100vw-1rem)]', className)}
    >
      {children}
    </DropdownMenuContent>
  )
}
