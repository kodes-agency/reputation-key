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
// height): the status, the owner, the priority and the escalation. Only the
// priority member is ever a glyph square, and only from `md`, by the TOOLBAR's
// width and not the window's (`iconBelow="@lg"`): the detail pane is as narrow
// as 424 px of toolbar on a 1280 px laptop (`inbox-priority-control.tsx`).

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
