// Inbox composer on a phone: when region 4 is a bar, when it is the box, and when the
// reply takes the whole sheet. `reply-composer.tsx` draws what is decided here.
import { useRef, useState } from 'react'
import type { ComposerMode } from './composer-mode-row'
import type { ComposerPresentation } from './composer-presentation'
import type { ReplyAutosaveStatus } from '#/contexts/reputation/replies/ui/use-reply-autosave'
import type { FocusEvent } from 'react'

type OnWritingChange = (writing: boolean) => void

/**
 * What region 4 needs in order to open COLLAPSED on a phone (row 15), as one
 * object so it can only ever arrive whole.
 *
 * All three or none. Half of this wiring is worse than none of it: an
 * `itemId` with no `onExpand` is a composer that opens and drops the caret on
 * the floor, and an `onExpand` with no `itemId` is a composer that stays open
 * for every item the manager visits afterwards because there is nothing to
 * fence the expansion against. Omit the prop and the region is exactly what it
 * was — expanded everywhere, at every width — which is what the desktop panel
 * passes and what every existing caller gets for free.
 */
export type ComposerCollapse = Readonly<{
  /**
   * What the expansion is fenced on. The region outlives a change of
   * selection (only the two slots are keyed by item), so without this the
   * manager's tap on one item's bar would leave the next item's composer open.
   */
  itemId: string
  /**
   * Content belonging to THIS item that a bar reading `Reply…` would hide: a
   * saved draft reply, a note carried over from an earlier visit, a reopen in
   * flight. The region ORs `editTarget` in itself — that one it can see.
   *
   * It is deliberately about the item's state on ARRIVAL and nothing more.
   * Anything the manager types has to be typed into an expanded composer. The
   * region latches expanded on the first focus that lands inside it, and the
   * reported save state keeps typed words open when a phone goes back to the
   * review, so a half-written reply cannot be behind the bar.
   */
  hasPendingWork: boolean
  /**
   * Open the composer on this surface and put the caret in its field — the
   * pane's `focusComposer`, the same callback the `r` / `n` shortcuts use.
   * The region cannot do the second half itself: the caret is a counter the
   * pane owns, and both slots read it as a prop.
   */
  onExpand: (mode: ComposerMode) => void
}>

/**
 * Which surface the collapsed bar names and opens onto — or `null` when this
 * region has none, in which case there is nothing to disclose and no bar.
 *
 * The reply whenever it can be written, whichever mode is selected: a tab is
 * selected on mouse down or by the keyboard moving onto it, and neither may
 * take the Reply button away. Otherwise the active mode, then the first offered
 * mode that HAS a slot: a read-only reply has no panel, and a bar reading
 * `Reply…` over it would expand the region onto nothing.
 *
 * On a phone, when the reply cannot be written here (sent, live, failed or
 * rejected), modes without a surface are removed before this function is called,
 * so the bar and the segment always describe the same real surface.
 */
function resolveBarSurface(
  active: ComposerMode,
  modes: readonly ComposerMode[],
  hasSlot: (mode: ComposerMode) => boolean,
): ComposerMode | null {
  if (modes.includes('reply') && hasSlot('reply')) return 'reply'
  if (hasSlot(active)) return active
  return modes.find((mode) => hasSlot(mode)) ?? null
}

/** Whether a phone shows the bar or the box, and the ways between the two. */
export function useComposerCollapse({
  active,
  availableModes,
  collapse,
  hasSlot,
  isMobile,
  lockedTo,
  onWritingChange,
  presentation,
  saveState,
}: Readonly<{
  saveState: ReplyAutosaveStatus | null
  active: ComposerMode
  availableModes: readonly ComposerMode[]
  collapse: ComposerCollapse | undefined
  hasSlot: (mode: ComposerMode) => boolean
  isMobile: boolean
  lockedTo: ComposerMode | undefined
  onWritingChange: OnWritingChange | undefined
  presentation: ComposerPresentation
}>) {
  const [expandedFor, setExpandedFor] = useState<string | null>(null)
  // A sent reply leaves no panel to keep open, so the dock folds again. The
  // mode from the render before says whether the reply was what was open: the
  // phone drops the Reply mode in the same render as its panel.
  const replyHasSurface = hasSlot('reply')
  const [before, setBefore] = useState({ replyHasSurface, active })
  if (before.replyHasSurface !== replyHasSurface || before.active !== active) {
    setBefore({ replyHasSurface, active })
    if (before.replyHasSurface && !replyHasSurface && before.active === 'reply') {
      setExpandedFor(null)
    }
  }
  // Every state but `idle` means words were typed in this visit, also while they are
  // still being saved.
  const forcedOpen =
    lockedTo !== undefined ||
    (saveState !== null && saveState !== 'idle') ||
    (collapse?.hasPendingWork ?? false)
  // The writing view hides the thread and the way back to the list, so it never folds.
  const canFold = isMobile && presentation !== 'writing' && !forcedOpen
  const collapsedBar =
    canFold && collapse !== undefined && expandedFor !== collapse.itemId
      ? resolveBarSurface(active, availableModes, hasSlot)
      : null
  const collapsed = collapsedBar !== null
  const expand = (surface: ComposerMode) => {
    if (collapse === undefined || !hasSlot(surface)) return
    setExpandedFor(collapse.itemId)
    if (surface === 'reply') onWritingChange?.(true)
    collapse.onExpand(surface)
  }
  const latchOpen = () => {
    if (collapse !== undefined && !collapsed) setExpandedFor(collapse.itemId)
  }
  const replyEntry = useWritingEntry({ active, collapsed, isMobile, onWritingChange })

  const backToReview = () => {
    // After a press on a button Safari on the iPhone leaves the focus in the text field,
    // and the keyboard with it.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setExpandedFor(null)
    onWritingChange?.(false)
  }

  return {
    collapsed,
    collapsedBar,
    expand,
    latchOpen,
    onBack: presentation === 'writing' ? backToReview : undefined,
    replyEntry,
  }
}

/**
 * What takes a phone from the open box into the writing view. A caret or a keyboard focus
 * does it at once. A press does it once it is over: the view moves every control, so a
 * button would leave the finger half way, and an open menu would come to stand under a
 * mouse that is about to let go. Over a folded box a press comes from a dialog the box had
 * opened, and the manager is at the review by then.
 */
function useWritingEntry({
  active,
  collapsed,
  isMobile,
  onWritingChange,
}: Readonly<{
  active: ComposerMode
  collapsed: boolean
  isMobile: boolean
  onWritingChange: OnWritingChange | undefined
}>) {
  const press = useRef<'down' | 'focused' | null>(null)
  if (!isMobile || collapsed || active !== 'reply' || !onWritingChange) return undefined
  const enter = () => onWritingChange(true)
  const release = () => {
    window.removeEventListener('pointerup', release, true)
    window.removeEventListener('pointercancel', release, true)
    // A long press in the text focuses it and sends no click afterwards.
    if (press.current === 'focused') setTimeout(enter)
    press.current = null
  }
  return {
    onPointerDownCapture: () => {
      press.current = 'down'
      window.addEventListener('pointerup', release, true)
      window.addEventListener('pointercancel', release, true)
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (!event.target.matches(':focus-visible')) return
      if (press.current === null) enter()
      else press.current = 'focused'
    },
    onClick: enter,
  }
}
