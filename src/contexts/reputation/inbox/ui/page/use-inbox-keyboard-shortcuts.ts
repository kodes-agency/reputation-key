// Keyboard shortcuts for the inbox — j/k/ArrowDown/ArrowUp walk the list and
// Escape closes the detail; r and n open the composer, e escalates the open
// item (plan row 17, which described all three as already working — they were
// not), and p opens its Priority menu (owner P-7). Extracted from inbox-page-v2.tsx for max-lines compliance.
//
// Every decision lives in `handleInboxShortcut`, a pure function of the
// keypress and of what the page can currently do with it. The unit project
// runs in node with no jsdom, so the hook is only the window binding and the
// handler is what the tests drive.
import { useCallback, useEffect, useEffectEvent, useRef } from 'react'
import type { InboxItem } from '#/contexts/reputation/public-api'
import { isEscalationActive } from '../inbox-case-toolbar-props'

/**
 * What `e` needs to behave exactly like the case toolbar's Escalate / Resolve
 * member (`inbox-detail-manager-actions.tsx`, moved out of the header by plan
 * v2.1 row 5), the only other way to issue either command. Both flags are that
 * button's own two "not available" conditions, and a shortcut must not bypass
 * a control the pane has taken away — in the
 * in-flight case it would also ship a `commandRevision` that is already going
 * stale (see `isHeaderCommandPending`: all six item commands share one fence).
 *
 * There is no confirmation step on that button, so there is none here either.
 *
 * Rebuild the object only when its parts change — the window listener
 * re-subscribes whenever it does.
 */
export type InboxEscalationShortcut = Readonly<{
  /**
   * Whether the toolbar is showing the button at all: the member's gate for
   * the selected item — `inbox.write` AND the source's handle permission AND
   * `inbox.manage` — and the pane past its loading and error branches, since
   * the toolbar only mounts with the detail content (`isCaseToolbarShown`).
   * Both are computed in `use-inbox-page.ts`.
   */
  isAllowed: boolean
  /** `isHeaderCommandPending(detailState)` — the button is disabled. */
  isPending: boolean
  escalate: () => void
  resolveEscalation: () => void
}>

/**
 * What `p` needs (owner P-7): the same two "not available" conditions as `e`,
 * and the way to open the Priority menu. Built in `use-inbox-priority-shortcut.ts`.
 */
export type InboxPriorityShortcut = Readonly<{
  isAllowed: boolean
  isPending: boolean
  open: () => void
}>

/**
 * The part of `KeyboardEvent` the shortcuts read. A real `KeyboardEvent`
 * satisfies it; a test hands over a plain object.
 */
export type InboxShortcutEvent = Readonly<{
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  /** `EventTarget | null` at runtime; only three of its fields are read. */
  target: unknown
  preventDefault: () => void
}>

export type InboxShortcutInput = Readonly<{
  items: ReadonlyArray<InboxItem>
  isMobile: boolean
  selectedItem: InboxItem | null
  /** Another row is opening while the previous item is still rendered. */
  switchingRows?: boolean
  /** The hook's cursor into `items`; `-1` when nothing is selected. */
  selectedIndex: { current: number }
  handleRowClick: (item: InboxItem) => void
  closeDetail: () => void
  /** Puts the composer in Reply mode and focuses its editor. */
  focusReplyComposer?: () => void
  /** Puts the composer in Note mode and focuses its field. */
  focusNoteComposer?: () => void
  escalation?: InboxEscalationShortcut
  /** Opens the open item's Priority menu. */
  priority?: InboxPriorityShortcut
  /** Toggles the active row in the bulk selection. */
  toggleSelect?: () => void
  /** Opens the shared keyboard-shortcut legend. */
  openShortcuts?: () => void
}>

/**
 * Whatever is being typed into owns the keyboard. This is why a plain `r`
 * cannot fire while the composer has focus, which is the point — and it also
 * means `n` cannot switch the composer to Note mode once a reply has been
 * started. That is accepted rather than worked around: a shortcut that took
 * the keystroke anyway would eat a letter out of the draft.
 */
function isTextEntryTarget(target: unknown): boolean {
  const element = target as HTMLElement | null
  return (
    element?.tagName === 'INPUT' ||
    element?.tagName === 'TEXTAREA' ||
    element?.isContentEditable === true
  )
}

/**
 * An open menu, select, dialog or alert dialog owns the letter keys too: Radix
 * typeahead is a keydown on a non-input element, so the guard above does not
 * cover it. Without this, `e` would escalate from behind an open confirmation
 * and Escape would close both the menu and the pane.
 */
const OVERLAY_SELECTOR =
  '[role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"]'

function isOverlayTarget(target: unknown): boolean {
  const element = target as HTMLElement | null
  return element?.closest?.(OVERLAY_SELECTOR) != null
}

/**
 * Marks a focusable scroller whose arrow keys must SCROLL it rather than walk
 * the list. Spread onto the element as `{...{ [INBOX_SCROLL_REGION]: '' }}`.
 *
 * The thread's scroller became a tab stop so a keyboard user can read a long
 * review, and the arrow keys are how a focused scroller is read. Claimed by
 * the list shortcut instead, ArrowDown on the Conversation region opened the
 * NEXT case — and if that case was not cached, the pane fell back to its
 * skeleton, the focused region unmounted and focus dropped to `<body>`. `j` and
 * `k` stay list keys everywhere; only the arrows yield, and only here.
 */
export const INBOX_SCROLL_REGION = 'data-inbox-scroll-region'

/**
 * Everything that owns its own arrow keys, so the list shortcut must not also
 * act on them: the marked scrollers above, and any control whose keyboard
 * contract uses the arrows. A dropdown or select trigger opens on ArrowDown —
 * with only the scroller guard, ArrowDown on the composer's `Draft with AI`
 * chevron opened its menu AND switched to the next case in the same keystroke.
 *
 * A trigger whose popup is a dialog is not one of them. Radix marks every
 * Popover, Dialog and AlertDialog trigger `aria-haspopup="dialog"` and gives it
 * no arrow-key handling, so on those buttons (the toolbar's reply-due chip, the
 * list's Filters, `Review update`) the arrows keep walking the list, as they do
 * on the plain buttons beside them.
 */
const ARROW_KEY_OWNERS = [
  `[${INBOX_SCROLL_REGION}]`,
  '[aria-haspopup]:not([aria-haspopup="dialog"])',
  '[role="combobox"]',
  '[role="tab"]',
  '[role="radio"]',
  '[role="slider"]',
  'select',
].join(', ')

function ownsArrowKeys(target: unknown): boolean {
  const element = target as HTMLElement | null
  return element?.closest?.(ARROW_KEY_OWNERS) != null
}

const ROW_BUTTON = '[data-inbox-list-row] button[data-slot="picker-tile"]'

const CONTROL_SELECTOR =
  'button,a[href],summary,select,[role="button"],[role="link"],[role="menuitem"],[role="switch"],[role="checkbox"],[role="tab"]'

/**
 * An absent callback leaves the keystroke alone — no `preventDefault`, so a
 * key this page cannot act on still reaches the browser.
 */
function runShortcut(event: InboxShortcutEvent, action: (() => void) | undefined): void {
  if (!action) return
  event.preventDefault()
  action()
}

/**
 * `e` is the toolbar member's toggle: an escalation that was raised and not yet
 * resolved resolves, anything else escalates. The predicate is not a copy of
 * the member's but the same function — `isEscalationActive`, which the props
 * selector also hands the member — so the key and the button cannot disagree.
 */
function runEscalation(event: InboxShortcutEvent, input: InboxShortcutInput): void {
  const { escalation, selectedItem } = input
  if (!escalation || !selectedItem) return
  if (!escalation.isAllowed || escalation.isPending) return

  event.preventDefault()
  if (isEscalationActive(selectedItem)) escalation.resolveEscalation()
  else escalation.escalate()
}

/** `p` opens the Priority menu, under exactly `e`'s conditions. */
function runPriority(event: InboxShortcutEvent, input: InboxShortcutInput): void {
  const { priority, selectedItem } = input
  if (!priority || !selectedItem) return
  if (!priority.isAllowed || priority.isPending) return

  event.preventDefault()
  priority.open()
}

/**
 * The single-letter commands on the open item. A lookup rather than more
 * `switch` arms keeps the dispatcher readable as the toolbar grows a key.
 */
const COMMAND_KEYS: ReadonlyMap<
  string,
  (event: InboxShortcutEvent, input: InboxShortcutInput) => void
> = new Map([
  ['r', (event, input) => runShortcut(event, input.focusReplyComposer)],
  ['n', (event, input) => runShortcut(event, input.focusNoteComposer)],
  ['e', runEscalation],
  ['p', runPriority],
  ['x', (event, input) => runShortcut(event, input.toggleSelect)],
])

function selectNext({ items, selectedIndex, handleRowClick }: InboxShortcutInput): void {
  if (selectedIndex.current < 0 && items.length > 0) {
    selectedIndex.current = 0
    const first = items[0]
    if (first) handleRowClick(first)
    return
  }
  if (selectedIndex.current < items.length - 1) {
    selectedIndex.current++
    const next = items[selectedIndex.current]
    if (next) handleRowClick(next)
  }
}

function selectPrevious({
  items,
  selectedIndex,
  handleRowClick,
}: InboxShortcutInput): void {
  if (selectedIndex.current <= 0) return
  selectedIndex.current--
  const previous = items[selectedIndex.current]
  if (previous) handleRowClick(previous)
}

// A focused control owns both Enter and Space. During a delayed switch,
// suppress the native click on the previous row as well as the page shortcut.
function activateRow(event: InboxShortcutEvent, input: InboxShortcutInput) {
  const target = event.target as HTMLElement | null
  if (input.switchingRows && target?.closest?.(ROW_BUTTON)) {
    event.preventDefault()
    return
  }
  if (event.key === ' ' || target?.closest?.(CONTROL_SELECTOR)) return
  if (input.switchingRows) {
    event.preventDefault()
    return
  }
  const item = input.selectedItem
  if (item) runShortcut(event, () => input.handleRowClick(item))
}

/** Every inbox shortcut, as one pure function so it can be unit tested. */
export function handleInboxShortcut(
  event: InboxShortcutEvent,
  input: InboxShortcutInput,
): void {
  if (isTextEntryTarget(event.target) || isOverlayTarget(event.target)) return

  if (event.ctrlKey || event.metaKey || event.altKey) return

  // `?` is Shift+/ on common layouts, so it must be handled before the shift
  // guard that protects every letter shortcut.
  if (event.key === '?') {
    runShortcut(event, input.openShortcuts)
    return
  }

  // A modified keypress belongs to the browser or the OS: Cmd+R must still
  // reload the page, Ctrl+N must still open a window, and Shift+R is not the
  // same keystroke as r.
  if (event.shiftKey) return

  if (input.isMobile) return

  const command = COMMAND_KEYS.get(event.key)
  if (command) {
    command(event, input)
    return
  }

  switch (event.key) {
    case 'ArrowDown':
      if (ownsArrowKeys(event.target)) return
      event.preventDefault()
      selectNext(input)
      break
    case 'j':
      event.preventDefault()
      selectNext(input)
      break
    case 'ArrowUp':
      if (ownsArrowKeys(event.target)) return
      event.preventDefault()
      selectPrevious(input)
      break
    case 'k':
      event.preventDefault()
      selectPrevious(input)
      break
    case ' ':
    case 'Enter':
      activateRow(event, input)
      break
    case 'Escape':
      event.preventDefault()
      input.closeDetail()
      break
  }
}

function reservedEscape(event: KeyboardEvent): boolean {
  return (
    event.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
  )
}

// Radix handles Escape during capture, before the page shortcut listener.
// A text composition or a modified key must not discard an editor's draft.
export function guardInboxEditorEscape(event: KeyboardEvent) {
  if (reservedEscape(event)) event.preventDefault()
}

// When a saving dialog disables its last control the browser can focus the
// page. Bring Tab back inside the dialog before it reaches a background row.
// Radix handles subsequent tabs and owns Escape, including after a refusal.
function dialogOwnsKeys(event: KeyboardEvent): boolean {
  // A sheet containing a live region can remain exposed while a confirmation
  // is open over it. Radix appends the newer portal after its parent.
  const dialogs = document.querySelectorAll<HTMLElement>(
    ':is([role="dialog"], [role="alertdialog"])[data-state="open"]:not([aria-hidden="true"])',
  )
  const dialog = dialogs[dialogs.length - 1]
  if (!dialog) return false
  if (event.key !== 'Tab') return true
  // Radix only mounts the overlay for a modal. The non-modal notification
  // bell must allow Tab into a toast, while a saving modal must trap it.
  if (!document.querySelector('[data-slot$="-overlay"][data-state="open"]')) return true
  // Firefox may still dispatch Tab to the newly disabled submit button.
  if (
    !isOverlayTarget(event.target) ||
    (event.target instanceof Element && event.target.matches(':disabled'))
  ) {
    event.preventDefault()
    dialog.focus({ preventScroll: true })
  } else if (event.shiftKey && event.target === dialog) {
    // Radix wraps from the first control, but not from the container we
    // focused during a save. Once the actions return, go back to the last.
    const action = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>(
        '[data-slot="dialog-footer"] button:enabled',
      ),
    ).at(-1)
    if (action) {
      event.preventDefault()
      action.focus()
    }
  }
  return true
}

// A closed pane can be reached from a notification outside this queue.
// The list is the fallback when the selected item has no visible row.
function focusInboxRow(list: HTMLElement | null, id: string) {
  if (!list) return
  const row = list.querySelector<HTMLButtonElement>(
    `[data-inbox-list-row="${CSS.escape(id)}"] button[data-slot="picker-tile"]`,
  )
  const target = row ?? list
  target.focus()
}

function restoreInboxFocus(list: HTMLElement | null, previousId: string) {
  const active = document.activeElement
  if (
    active === document.body ||
    // WebKit can focus the scroll container when the row is clicked.
    active === list ||
    active?.closest('[data-slot="sheet-content"][data-state="closed"]')
  ) {
    focusInboxRow(list, previousId)
  }
}

export function useInboxKeyboardShortcuts({
  items,
  queue,
  routeItemId,
  isMobile,
  selectedItem,
  handleRowClick,
  closeDetail,
  focusReplyComposer,
  focusNoteComposer,
  escalation,
  priority,
  toggleSelect,
  openShortcuts,
}: Readonly<{
  items: ReadonlyArray<InboxItem>
  queue: string
  routeItemId: string | undefined
  isMobile: boolean
  selectedItem: InboxItem | null
  handleRowClick: (item: InboxItem) => void
  closeDetail: () => void
  focusReplyComposer?: () => void
  focusNoteComposer?: () => void
  escalation?: InboxEscalationShortcut
  priority?: InboxPriorityShortcut
  toggleSelect?: () => void
  openShortcuts?: () => void
}>) {
  const selectedIndexRef = useRef(-1)
  const listRef = useRef<HTMLDivElement>(null)
  const previousItem = useRef(routeItemId)
  const justClosed = useRef<string | undefined>(undefined)
  // Removing a focused editor during a refresh sends the next keystrokes to
  // the page body. They still belong to the writer until the user moves focus
  // or dismisses the pane. A touch scroll can start outside a focused field
  // without moving the caret, so only a completed click counts.
  const typing = useRef(false)
  const pendingExit = useRef<'dismiss' | 'switch' | URL | undefined>(undefined)
  const openDetail = useCallback(
    (item: InboxItem) => {
      // Reopening this very row can supersede a dismissal without changing the route.
      pendingExit.current = item.id === routeItemId ? undefined : 'switch'
      handleRowClick(item)
    },
    [routeItemId, handleRowClick],
  )
  const dismissDetail = useCallback(() => {
    pendingExit.current = routeItemId ? 'dismiss' : undefined
    typing.current = false
    closeDetail()
  }, [routeItemId, closeDetail])

  // Only release a refocused editor when the requested navigation commits.
  // Back can keep the same review open, and losing a row during a refresh
  // changes the loaded item independently of the address.
  useEffect(() => {
    const previousId = previousItem.current
    previousItem.current = routeItemId
    // History can switch between two open items without closing the pane.
    // Follow it only when focus stayed on the row it just left.
    if (previousId && routeItemId && previousId !== routeItemId) {
      const row = document.activeElement?.closest(ROW_BUTTON)
      if (
        row?.closest<HTMLElement>('[data-inbox-list-row]')?.dataset.inboxListRow ===
        previousId
      ) {
        focusInboxRow(listRef.current, routeItemId)
      }
    }
    const exit = pendingExit.current
    pendingExit.current = undefined
    if (
      exit === 'dismiss'
        ? !routeItemId
        : exit instanceof URL && exit.href === window.location.href
    ) {
      if (!routeItemId && previousId) restoreInboxFocus(listRef.current, previousId)
      typing.current = isTextEntryTarget(document.activeElement)
    } else if (previousId && !routeItemId && !exit) {
      // Chromium can commit the history navigation before popstate reaches
      // this listener. Only a matching history event may restore the row.
      // An automatic withdrawal must leave the typing guard intact.
      justClosed.current = previousId
      const timer = window.setTimeout(() => {
        justClosed.current = undefined
      }, 0)
      return () => {
        window.clearTimeout(timer)
        justClosed.current = undefined
      }
    }
  }, [routeItemId, queue])

  // Keep the listener mounted across a fast router commit. A history move
  // between two lists can also finish without any selection change.
  const followHistory = useEffectEvent(() => {
    const target = new URL(window.location.href)
    const id = target.searchParams.get('itemId') ?? undefined
    pendingExit.current = id === routeItemId ? undefined : target
    if (!id && !routeItemId && justClosed.current) {
      restoreInboxFocus(listRef.current, justClosed.current)
      justClosed.current = undefined
    }
    if (!id && document.activeElement === document.body) typing.current = false
  })

  useEffect(() => {
    function onPopState() {
      followHistory()
    }
    function rememberFocus() {
      typing.current = isTextEntryTarget(document.activeElement)
    }
    rememberFocus()
    window.addEventListener('popstate', onPopState, true)
    window.addEventListener('focusin', rememberFocus, true)
    window.addEventListener('click', rememberFocus, true)
    return () => {
      window.removeEventListener('popstate', onPopState, true)
      window.removeEventListener('focusin', rememberFocus, true)
      window.removeEventListener('click', rememberFocus, true)
    }
  }, [])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Radix may already have removed the field during capture. The original
      // event path still identifies the dialog that owned Escape. Further keys
      // in the closing field belong to it, but only new focus re-arms the guard.
      if (e.key === 'Escape') {
        if (reservedEscape(e)) return
        if (e.composedPath().some(isOverlayTarget)) {
          typing.current = false
          return
        }
      }
      if (e.defaultPrevented || dialogOwnsKeys(e)) return
      if (e.key !== 'Escape' && typing.current && e.target === document.body) return
      const exit = pendingExit.current
      if (exit && COMMAND_KEYS.has(e.key)) return
      // Only a list walk uses the focused row as its starting point. Tabbing
      // over a row must not move the cursor for shortcuts outside the list.
      const focusedRow = e.target instanceof Element && e.target.closest(ROW_BUTTON)
      const rowId = focusedRow
        ? focusedRow.closest<HTMLElement>('[data-inbox-list-row]')?.dataset.inboxListRow
        : undefined
      const cursor = rowId
        ? { current: items.findIndex((item) => item.id === rowId) }
        : selectedIndexRef
      handleInboxShortcut(e, {
        items,
        switchingRows: exit !== undefined && exit !== 'dismiss',
        isMobile,
        selectedItem,
        selectedIndex: cursor,
        handleRowClick: (item) => {
          if (focusedRow) {
            selectedIndexRef.current = cursor.current
            focusInboxRow(listRef.current, item.id)
          }
          openDetail(item)
        },
        closeDetail: dismissDetail,
        focusReplyComposer,
        focusNoteComposer,
        escalation,
        priority,
        toggleSelect,
        openShortcuts,
      })
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    items,
    isMobile,
    selectedItem,
    openDetail,
    dismissDetail,
    focusReplyComposer,
    focusNoteComposer,
    escalation,
    priority,
    toggleSelect,
    openShortcuts,
  ])

  // Sync selectedIndexRef when selectedItem changes
  useEffect(() => {
    if (selectedItem) {
      const idx = items.findIndex((i) => i.id === selectedItem.id)
      if (idx !== -1) selectedIndexRef.current = idx
    } else {
      selectedIndexRef.current = -1
    }
  }, [selectedItem, items])

  return { dismissDetail, openDetail, listRef }
}
