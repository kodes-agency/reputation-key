// The `e` shortcut against the page it is bound on — the one place the key and
// the Escalate button it mirrors are both real.
//
// Why a page-level story and not only the handler's unit test. The handler
// (`use-inbox-keyboard-shortcuts.ts`) takes `escalation.isAllowed` as given;
// what can be wrong is how `use-inbox-page.ts` COMPUTES it, and that is a hook
// the node unit project cannot render. Plan v2.1 row 5 moved Escalate / Resolve
// from the header — which renders in every branch of the detail pane — into
// the case toolbar, which renders only once the detail has loaded
// (`inbox-detail-panel.tsx:52`). Until review caught it, the key still fired
// from a pane showing skeletons or the detail error, with no escalation
// control anywhere on screen. These stories mount `InboxPageV2` itself, open an
// item through `search.itemId`, hold its detail query in each branch, and press
// the key.
//
// The keypress is a real `KeyboardEvent` dispatched on `document.body`, from
// where it bubbles to the page's `window` listener. The assertion is
// `defaultPrevented`: `runEscalation` calls `preventDefault` exactly when it
// issues a command and never otherwise, and the listener runs synchronously
// inside `dispatchEvent` — so "nothing happened" is read the moment the
// dispatch returns, with no wait for a command that might still arrive. The
// ready story is the control: the same press, on the same page, once the
// toolbar is up, does issue `escalate` — so the two refusals are not passing
// because the key is not wired at all.
//
// `p` (owner P-7, ADR 0071) is bound under exactly `e`'s conditions and lives
// here for the same reason: the key opens the Priority menu the pane's toolbar
// mounts, and the menu's own typeahead picks a level — U, H, M or L, then
// Enter. `PThenUSetsUrgent` presses it on the ready page.
//
// Desktop only, which is also the only width the key is bound at
// (`handleInboxShortcut` returns early on mobile); a story with no viewport
// parameter runs at 1200 x 900 (`inbox-page.stories.tsx:445-455`).
import type { Meta, StoryObj } from '@storybook/react'
import { useEffect, useState } from 'react'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { inboxKeys } from '#/shared/queries/query-keys'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '#/components/ui/sheet'
import { Toaster } from '#/components/ui/sonner'
import { Popover, PopoverContent, PopoverTrigger } from '#/components/ui/popover'
import { InboxPageV2 } from './inbox-page-v2'
import { FeedbackHandlingDialog } from '../feedback-handling-dialog'
import { InboxReopenDialog } from '../inbox-reopen-dialog'
import {
  createInboxContainer,
  inboxTestIds,
  makeInboxItem,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { inboxPageFrame } from './inbox-page.stories.decorators'
import type { InboxCtx } from './inbox-types'
import type { InboxPageNav } from './use-inbox-page'
import type { InboxSearchParams } from './inbox-search-schema'
import type { InboxServerFns } from './types'

const ITEM_ID = 'esc-shortcut-1'

const container = createInboxContainer()
container.seed([
  // Keep the opened row first so j has a following row after focus returns.
  {
    ...makeInboxItem({ id: ITEM_ID, sourceType: 'review', status: 'open' }),
    sourceDate: new Date('2025-01-02'),
    createdAt: new Date('2025-01-02'),
  },
  {
    ...makeInboxItem({ id: 'esc-shortcut-2', sourceType: 'review' }),
    reviewerName: 'Next guest',
  },
])

const ctx: InboxCtx = { activeOrganization: { id: String(inboxTestIds.ORG) } }

/**
 * Never settles: a command that resolved would run the page's success path
 * (cache writes, a toast) for a fake result. The press is what is under test,
 * not what the server does with it.
 */
const escalateInboxItem = fn(() => new Promise<never>(() => {}))
const resolveEscalation = fn(() => new Promise<never>(() => {}))
const setInboxItemPriority = fn(() => new Promise<never>(() => {}))

type DetailBranch =
  | 'loading'
  | 'failed'
  | 'ready'
  | 'interrupted'
  | 'back'
  | 'delayed'
  | 'superseded'

let offline = false
let withdrawn = false
let dismissal: PromiseWithResolvers<void>

type DetailFn = InboxServerFns['getInboxItemDetail']

/** First open of an uncached item, held there: the query never settles. */
const neverLoads = (() => new Promise<never>(() => {})) as unknown as DetailFn

/** The preview's QueryClient has `retry: false`, so one rejection is the error branch. */
const failsToLoad = (() =>
  Promise.reject(new Error('detail unavailable'))) as unknown as DetailFn

/** The container's own fns, with the detail query held in one branch. */
function fnsFor(branch: DetailBranch): InboxServerFns {
  const base = makeInboxFns(container)
  const spies = {
    escalateInboxItem:
      escalateInboxItem as unknown as InboxServerFns['escalateInboxItem'],
    resolveEscalation:
      resolveEscalation as unknown as InboxServerFns['resolveEscalation'],
    setInboxItemPriority:
      setInboxItemPriority as unknown as InboxServerFns['setInboxItemPriority'],
  }
  if (branch === 'interrupted' || branch === 'superseded') {
    const read = base.getInboxItemDetail
    const getInboxItemDetail = ((input: Parameters<DetailFn>[0]) => {
      if (withdrawn && input.data.inboxItemId === ITEM_ID)
        return Promise.reject(
          new ServerFunctionError('InboxError', 'Access changed', 'forbidden', 403),
        )
      return offline ? failsToLoad(input) : read(input)
    }) as DetailFn
    return { ...base, ...spies, getInboxItemDetail }
  }
  if (branch === 'ready' || branch === 'back' || branch === 'delayed')
    return { ...base, ...spies }
  const getInboxItemDetail = branch === 'loading' ? neverLoads : failsToLoad
  return { ...base, ...spies, getInboxItemDetail }
}

/**
 * Holds `search` the way the router does, starting with the item already
 * selected, so the pane opens without a click that would move focus.
 */
function ShortcutHarness({ branch }: Readonly<{ branch: DetailBranch }>) {
  const [search, setSearch] = useState<InboxSearchParams>({ itemId: ITEM_ID })
  const [inboxFns] = useState(() => fnsFor(branch))
  // Model history navigation without changing the Storybook frame's URL.
  useEffect(() => {
    if (branch !== 'back') return
    const back = () => setSearch({})
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [branch])
  const onNavigate: InboxPageNav = (o) => {
    const navigate = () =>
      setSearch((previous) => ({ ...previous, ...o.search(previous) }))
    // A row navigation wins before the original close finishes.
    if (branch === 'superseded' && !o.replace && !o.search(search).itemId) return
    if (branch === 'delayed') void dismissal.promise.then(navigate)
    else navigate()
  }
  return (
    <InboxPageV2
      ctx={ctx}
      search={search}
      onNavigate={onNavigate}
      inboxFns={inboxFns}
      recordInboxVisit={false}
    />
  )
}

const meta: Meta<typeof ShortcutHarness> = {
  title: 'Inbox/Escalation Shortcut',
  component: ShortcutHarness,
  ...inboxPageFrame(SidebarStoryProvider),
}
export default meta
type Story = StoryObj<typeof ShortcutHarness>

/** Presses `key` with nothing focused; returns whether the page acted on it. */
function press(key: 'e' | 'p' | 'j' | 'Escape', shiftKey = false): boolean {
  const event = new KeyboardEvent('keydown', {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
  })
  document.body.dispatchEvent(event)
  return event.defaultPrevented
}

const pressE = (): boolean => press('e')

function resetSpies(): void {
  escalateInboxItem.mockClear()
  resolveEscalation.mockClear()
  setInboxItemPriority.mockClear()
}

let client: QueryClient

function InterruptedNoteHarness({ superseded = false }: { superseded?: boolean }) {
  const qc = useQueryClient()
  useEffect(() => {
    client = qc
  }, [qc])
  return <ShortcutHarness branch={superseded ? 'superseded' : 'interrupted'} />
}

// Losing the field to a background read drops focus onto the page. A manager
// still typing must not navigate away or issue a command on the next review.
function interruptedNote(exit: 'click' | 'escape'): Story {
  return {
    beforeEach: () => {
      offline = false
      withdrawn = false
    },
    render: () => <InterruptedNoteHarness />,
    play: async ({ canvasElement }) => {
      resetSpies()
      const canvas = within(canvasElement)
      await userEvent.click(await canvas.findByRole('tab', { name: 'Internal note' }))
      const field = canvas.getByRole('textbox', { name: 'Add a note' })
      await userEvent.type(field, 'Call ')
      // A scroll gesture that never became a click left the caret in the note.
      const thread = canvas.getByRole('region', { name: 'Conversation' })
      for (const type of ['pointerdown', 'pointercancel'])
        thread.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerType: 'touch' }),
        )
      expect(field).toHaveFocus()
      await userEvent.keyboard('Jen')
      const queryKey = inboxKeys.detail(ITEM_ID)
      offline = true
      await client.invalidateQueries({ queryKey })
      const retry = await canvas.findByRole('button', { name: 'Try again' })
      expect(document.activeElement).toBe(document.body)
      expect(press('j')).toBe(false)
      offline = false
      await client.invalidateQueries({ queryKey })
      await waitFor(() => expect(retry).not.toBeInTheDocument())
      expect(await canvas.findByRole('textbox', { name: 'Add a note' })).toHaveValue(
        'Call Jen',
      )
      expect(press('Escape', true)).toBe(false)
      expect(pressE()).toBe(false)
      expect(press('j')).toBe(false)
      expect(escalateInboxItem).not.toHaveBeenCalled()
      if (exit === 'escape') {
        await userEvent.keyboard('{Escape}')
        await waitFor(() =>
          expect(canvas.queryByRole('button', { name: 'Close detail' })).toBeNull(),
        )
        await userEvent.keyboard('j')
        await canvas.findByRole('region', { name: 'Case status' })
      } else {
        // A click that does not move focus must also restore shortcuts.
        await userEvent.click(canvas.getByRole('region', { name: 'Case status' }))
        expect(document.activeElement).toBe(document.body)
      }
      expect(pressE()).toBe(true)
      await waitFor(() => expect(escalateInboxItem).toHaveBeenCalledTimes(1))
    },
  }
}

export const InterruptedNote = interruptedNote('click')
export const EscapeAfterInterruptedNote = interruptedNote('escape')

async function checkEditingEscape(field: HTMLElement) {
  await userEvent.click(field)
  await userEvent.keyboard('Call Jen')
  await fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
  await userEvent.keyboard(' ')
  expect(field).toHaveFocus()
  expect(field).toHaveValue('Call Jen ')
  await fireEvent.keyDown(field, { key: 'Escape', shiftKey: true })
  expect(field).toHaveFocus()
  expect(field).toHaveValue('Call Jen ')
}

let reopening: PromiseWithResolvers<void>
function ReopenHarness() {
  const [open, setOpen] = useState(true)
  const [pending, setPending] = useState(false)
  return (
    <>
      <ShortcutHarness branch="ready" />
      <InboxReopenDialog
        open={open}
        onOpenChange={setOpen}
        pending={pending}
        onConfirm={() => {
          setPending(true)
          reopening = Promise.withResolvers<void>()
          return reopening.promise.finally(() => setPending(false))
        }}
      />
    </>
  )
}

async function chooseReopenReason(name: string) {
  const page = within(document.body)
  const dialog = await page.findByRole('dialog', { name: 'Open this again?' })
  await userEvent.click(within(dialog).getByRole('combobox'))
  await userEvent.click(await page.findByRole('option', { name }))
  return dialog
}

async function expectReopenRefusal(dialog: HTMLElement) {
  expect(await within(dialog).findByRole('alert')).toBeVisible()
  await waitFor(() =>
    expect(within(dialog).getByRole('button', { name: 'Reopen' })).toHaveFocus(),
  )
}

function pendingReopen(shift: boolean): Story {
  return {
    render: () => <ReopenHarness />,
    play: async () => {
      const dialog = await chooseReopenReason('New information')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Reopen' }))
      await waitFor(() => expect(dialog).toHaveAttribute('aria-busy', 'true'))
      expect(document.activeElement).toBe(document.body)
      expect(press('j')).toBe(false)
      // The disabled submit button has lost focus. Neither direction of Tab
      // should take the user to a control or shortcut behind the dialog.
      await userEvent.tab({ shift })
      expect(dialog).toHaveFocus()
      await userEvent.keyboard('jk{Escape}')
      expect(dialog).toBeInTheDocument()
      const page = within(document.body)
      const close = page.getByRole('button', { name: 'Close detail', hidden: true })
      reopening.reject(new Error('Reopen failed'))
      await waitFor(() => expect(dialog).not.toHaveAttribute('aria-busy'))
      await expectReopenRefusal(dialog)
      await userEvent.tab({ shift })
      const destination = shift
        ? within(dialog).getByRole('button', { name: 'Cancel' })
        : within(dialog).getByRole('combobox')
      expect(destination).toHaveFocus()
      await userEvent.keyboard('jk{Escape}')
      await waitFor(() => expect(dialog).not.toBeInTheDocument())
      expect(close).toBeVisible()
      expect(
        page.getByRole('button', { name: /Open review from Next guest/ }),
      ).not.toHaveAttribute('aria-current')
    },
  }
}

export const SavingReopenKeepsReview = pendingReopen(false)
export const SavingReopenReverseTab = pendingReopen(true)

export const SavingReopenOverSheet: Story = {
  // A reply editor contains a live region. Radix leaves its sheet visible
  // to assistive technology even with a second modal in front of it.
  render: () => (
    <Sheet open>
      <SheetContent>
        <SheetTitle>Review</SheetTitle>
        <SheetDescription>Choose how to handle this review.</SheetDescription>
        <span aria-live="polite">Reply ready</span>
        <ReopenHarness />
      </SheetContent>
    </Sheet>
  ),
  play: async () => {
    const dialog = await chooseReopenReason('New information')
    const submit = within(dialog).getByRole('button', { name: 'Reopen' })
    await userEvent.click(submit)
    await waitFor(() => expect(dialog).toHaveAttribute('aria-busy', 'true'))
    // Firefox can deliver Tab directly to the disabled button before blur.
    expect(submit).toBeDisabled()
    await fireEvent.keyDown(submit, { key: 'Tab', shiftKey: true })
    expect(dialog).toHaveFocus()
    await userEvent.tab()
    expect(dialog).toHaveFocus()
    reopening.reject(new Error('Reopen failed'))
    await expectReopenRefusal(dialog)
  },
}

// Visit both closed reviews before going Back during submission. Cached
// details and notes let the pane switch without unmounting for a skeleton.
let heldReopen: PromiseWithResolvers<never>
const reopenRequest = fn(
  (_input: Parameters<InboxServerFns['updateInboxStatus']>[0]) => heldReopen.promise,
)
function ReopenAcrossSelections() {
  const [inboxFns] = useState(() => {
    const closed = createInboxContainer()
    closed.seed(
      [ITEM_ID, 'closed-second'].map((id, index) => ({
        ...makeInboxItem({ id, sourceType: 'review', status: 'closed' }),
        reviewerName: index === 0 ? 'First guest' : 'Second guest',
        closedAt: new Date('2025-01-02'),
      })),
    )
    return {
      ...makeInboxFns(closed),
      updateInboxStatus: reopenRequest as unknown as InboxServerFns['updateInboxStatus'],
    }
  })
  const [search, setSearch] = useState<InboxSearchParams>({
    queue: 'replied',
    itemId: ITEM_ID,
  })
  useEffect(() => {
    const back = () => setSearch({ queue: 'replied', itemId: ITEM_ID })
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  return (
    <>
      <InboxPageV2
        ctx={ctx}
        search={search}
        onNavigate={(o) =>
          setSearch((previous) => ({ ...previous, ...o.search(previous) }))
        }
        inboxFns={inboxFns}
        recordInboxVisit={false}
      />
      <Toaster />
    </>
  )
}

export const BackWhileReopening: Story = {
  render: () => <ReopenAcrossSelections />,
  play: async ({ canvasElement }) => {
    reopenRequest.mockClear()
    heldReopen = Promise.withResolvers<never>()
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: /^Work status/ })
    const second = await canvas.findByRole('button', {
      name: /Open review from Second guest/,
    })
    await userEvent.click(second)
    await waitFor(() => expect(second).toHaveAttribute('aria-current', 'true'))
    const page = within(document.body)
    const openDialog = async () => {
      await userEvent.click(await canvas.findByRole('button', { name: /^Work status/ }))
      await userEvent.click(await page.findByRole('menuitem', { name: 'Reopen' }))
      return page.findByRole('dialog', { name: 'Open this again?' })
    }
    const original = await openDialog()
    await userEvent.click(within(original).getByRole('combobox'))
    await userEvent.click(await page.findByRole('option', { name: 'Other' }))
    await userEvent.type(
      within(original).getByRole('textbox'),
      'Follow up with the second guest',
    )
    await userEvent.click(within(original).getByRole('button', { name: 'Reopen' }))
    await waitFor(() => expect(original).toHaveAttribute('aria-busy', 'true'))
    window.dispatchEvent(new PopStateEvent('popstate'))
    await waitFor(() => expect(original).not.toBeInTheDocument())
    await waitFor(() => expect(second).not.toHaveAttribute('aria-current'))
    heldReopen.reject(new Error('Offline'))
    const message =
      'Couldn’t confirm reopening. Check the original item before trying again.'
    await page.findByText(message)
    await userEvent.keyboard('{Enter}')
    expect(reopenRequest).toHaveBeenCalledTimes(1)
    expect(reopenRequest.mock.calls[0]?.[0].data.inboxItemId).toBe('closed-second')
    const current = await openDialog()
    expect(within(current).getByRole('combobox')).toHaveTextContent('Choose a reason')
    expect(within(current).queryByRole('textbox')).toBeNull()
    expect(within(current).queryByRole('alert')).toBeNull()
    toast.dismiss()
  },
}

export const EnterOpensFocusedReview: Story = {
  args: { branch: 'ready' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('tab', { name: 'Internal note' })
    const next = await canvas.findByRole('button', {
      name: /Open review from Next guest/,
    })
    expect(next).not.toHaveAttribute('aria-current')
    next.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(next).toHaveAttribute('aria-current', 'true'))
  },
}

export const SavingReopenWithNotification: Story = {
  render: () => (
    <>
      <ReopenHarness />
      <Toaster />
    </>
  ),
  play: async () => {
    const dialog = await chooseReopenReason('New information')
    const page = within(document.body)
    const id = toast('Notification dismissed')
    try {
      await page.findByText('Notification dismissed')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Reopen' }))
      await waitFor(() => expect(dialog).toHaveAttribute('aria-busy', 'true'))
      await userEvent.keyboard('{Alt>}[KeyT]{/Alt}')
      await userEvent.tab({ shift: true })
      expect(dialog).toHaveFocus()
      await userEvent.keyboard('{Enter}j{Escape}')
      expect(dialog).toHaveAttribute('aria-busy', 'true')
      expect(
        page.getByRole('button', { name: 'Close detail', hidden: true }),
      ).toBeInTheDocument()
    } finally {
      toast.dismiss(id)
      await waitFor(() => expect(page.queryByText('Notification dismissed')).toBeNull())
    }
  },
}

export const ProtectReopenExplanation: Story = {
  render: () => <ReopenHarness />,
  play: async () => {
    const dialog = await chooseReopenReason('Other')
    await checkEditingEscape(
      await within(dialog).findByRole('textbox', { name: 'Short explanation' }),
    )
  },
}

function FeedbackOutcomeHarness() {
  const [open, setOpen] = useState(true)
  return (
    <>
      <ShortcutHarness branch="ready" />
      {open && (
        <FeedbackHandlingDialog
          mode="mark"
          open
          onOpenChange={setOpen}
          commandRevision={1}
          outcomeChanged={false}
          mutation={{ isPending: false, error: null }}
          onConfirm={() => Promise.resolve()}
        />
      )}
    </>
  )
}

export const ProtectOutcomeNote: Story = {
  render: () => <FeedbackOutcomeHarness />,
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog')
    await checkEditingEscape(
      await within(dialog).findByRole('textbox', { name: /Internal note/ }),
    )
  },
}

export const EscapeFromFeedbackOutcome: Story = {
  render: () => <FeedbackOutcomeHarness />,
  play: async () => {
    const page = within(document.body)
    const dialog = await page.findByRole('dialog')
    await userEvent.click(
      await within(dialog).findByRole('textbox', { name: /Internal note/ }),
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await userEvent.keyboard('?')
    await page.findByRole('heading', { name: 'Keyboard shortcuts' })
  },
}

// The bell popover deliberately stays open when Alt+T focuses its Undo toast.
export const NotificationUndoWhileReading: Story = {
  render: () => (
    <>
      <ShortcutHarness branch="ready" />
      <Popover open>
        <PopoverTrigger>Notifications</PopoverTrigger>
        <PopoverContent aria-label="Notifications">Activity</PopoverContent>
      </Popover>
      <Toaster />
    </>
  ),
  play: async () => {
    const page = within(document.body)
    await page.findByRole('dialog', { name: 'Notifications' })
    const id = toast('Notification dismissed', {
      action: { label: 'Undo', onClick: fn() },
    })
    try {
      const undo = await page.findByRole('button', { name: 'Undo' })
      await userEvent.keyboard('{Alt>}[KeyT]{/Alt}')
      const list = undo.closest<HTMLElement>('[data-sonner-toaster]')
      expect(list).toHaveFocus()
      const tab = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      })
      list?.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(false)
      expect(list).toHaveFocus()
    } finally {
      toast.dismiss(id)
      await waitFor(() => expect(page.queryByRole('button', { name: 'Undo' })).toBeNull())
    }
  },
}

function pendingSwitch(mode: 'click' | 'keyboard' | 'space'): Story {
  return {
    args: { branch: 'delayed' },
    beforeEach: () => {
      dismissal = Promise.withResolvers<void>()
    },
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const previous = await canvas.findByRole('tab', { name: 'Internal note' })
      resetSpies()
      const next = await canvas.findByRole('button', {
        name: /Open review from Next guest/,
      })
      if (mode === 'click') await userEvent.click(next)
      else {
        const rows = canvas.getAllByRole('button', { name: /Open review from/ })
        if (mode === 'space') rows.find((row) => row !== next)?.focus()
        await userEvent.keyboard(rows[0] === next ? 'k' : 'j')
      }
      await userEvent.keyboard(mode === 'space' ? 'n en' : 'n{Enter}en')
      expect(escalateInboxItem).not.toHaveBeenCalled()
      expect(previous).toHaveAttribute('aria-selected', 'false')
      dismissal.resolve()
      await waitFor(() => expect(previous).not.toBeInTheDocument())
      expect(next).toHaveAttribute('aria-current', 'true')
      await canvas.findByRole('tab', { name: 'Internal note' })
      await userEvent.keyboard('n')
      await waitFor(() =>
        expect(canvas.getByRole('textbox', { name: 'Add a note' })).toHaveFocus(),
      )
    },
  }
}

export const SwitchBeforeNoteShortcut = pendingSwitch('click')
export const KeyboardSwitchBeforeEscalation = pendingSwitch('keyboard')
export const SpaceDuringKeyboardSwitch = pendingSwitch('space')

export const BackWhileWriting: Story = {
  args: { branch: 'back' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('tab', { name: 'Internal note' }))
    const field = canvas.getByRole('textbox', { name: 'Add a note' })
    await userEvent.type(field, 'Call')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await waitFor(() => expect(field).not.toBeInTheDocument())
    const first = canvas.getByRole('button', { name: /Open review from Jane Doe/ })
    await waitFor(() => expect(first).toHaveFocus())
    await userEvent.keyboard('j')
    await canvas.findByRole('region', { name: 'Case status' })
    const next = canvas.getByRole('button', { name: /Open review from Next guest/ })
    expect(next).toHaveFocus()
    expect(next).toHaveAttribute('aria-current', 'true')
  },
}

function sameItemBeforeWithdrawal(superseded: boolean): Story {
  return {
    beforeEach: () => {
      offline = false
      withdrawn = false
    },
    render: () => <InterruptedNoteHarness superseded={superseded} />,
    play: async ({ canvasElement }) => {
      resetSpies()
      const canvas = within(canvasElement)
      const tab = await canvas.findByRole('tab', { name: 'Internal note' })
      if (superseded) {
        await userEvent.keyboard('{Escape}{Enter}')
      } else {
        // Back from a notification can leave the same item selected.
        const original = window.location.href
        const target = new URL(original)
        target.searchParams.set('itemId', ITEM_ID)
        try {
          history.replaceState(history.state, '', target)
          window.dispatchEvent(new PopStateEvent('popstate'))
        } finally {
          history.replaceState(history.state, '', original)
        }
      }
      await userEvent.click(tab)
      const field = canvas.getByRole('textbox', { name: 'Add a note' })
      await userEvent.type(field, 'Call ')
      withdrawn = true
      await client.invalidateQueries({ queryKey: inboxKeys.detail(ITEM_ID) })
      await canvas.findByText('This review is no longer available to you.')
      expect(field).not.toBeInTheDocument()
      await canvas.findByRole('button', { name: /Open review from Next guest/ })
      expect(document.activeElement).toBe(document.body)
      expect(press('j')).toBe(false)
      expect(pressE()).toBe(false)
      expect(escalateInboxItem).not.toHaveBeenCalled()
      // Back from one list to another has no selected item at either end.
      window.dispatchEvent(new PopStateEvent('popstate'))
      expect(press('j')).toBe(true)
    },
  }
}

export const BackToSameItemBeforeWithdrawal = sameItemBeforeWithdrawal(false)
export const SupersededCloseBeforeWithdrawal = sameItemBeforeWithdrawal(true)

function escapeFromNote(branch: 'ready' | 'delayed', editing = false): Story {
  return {
    args: { branch },
    parameters: { viewport: { defaultViewport: 'tablet' } },
    beforeEach: () => {
      dismissal = Promise.withResolvers<void>()
    },
    play: async () => {
      const page = within(document.body)
      const sheet = await page.findByRole('dialog')
      await userEvent.click(
        await within(sheet).findByRole('tab', { name: 'Internal note' }),
      )
      const field = within(sheet).getByRole('textbox', { name: 'Add a note' })
      if (editing) return checkEditingEscape(field)
      await userEvent.click(field)
      expect(field).toHaveFocus()
      await userEvent.keyboard('{Escape}')
      if (branch === 'delayed') {
        await userEvent.keyboard('j')
        expect(field).toHaveValue('j')
        await userEvent.click(field)
        expect(field).toHaveFocus()
        dismissal.resolve()
      }
      await waitFor(() => expect(sheet).not.toBeInTheDocument())
      await userEvent.keyboard('j')
      expect(await page.findByRole('button', { name: 'Back to list' })).toBeVisible()
    },
  }
}

export const ProtectNoteComposition = escapeFromNote('ready', true)
export const EscapeFromNoteRestoresListKeys = escapeFromNote('ready')
export const EscapeWhileNavigationIsPending = escapeFromNote('delayed')

/**
 * First open of an uncached item: the header is up, the body is skeletons, and
 * there is no case toolbar — so no Escalate button, and the key must not stand
 * in for one.
 */
export const DetailLoading: Story = {
  args: { branch: 'loading' },
  play: async ({ canvasElement }) => {
    resetSpies()
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Close detail' })
    await expect(canvas.queryByRole('region', { name: 'Case status' })).toBeNull()

    await expect(pressE()).toBe(false)
    await expect(escalateInboxItem).not.toHaveBeenCalled()
    await expect(resolveEscalation).not.toHaveBeenCalled()
  },
}

/** The detail failed: `Try again` in place of the content, and again no toolbar. */
export const DetailFailed: Story = {
  args: { branch: 'failed' },
  play: async ({ canvasElement }) => {
    resetSpies()
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Try again' })
    await expect(canvas.queryByRole('region', { name: 'Case status' })).toBeNull()

    await expect(pressE()).toBe(false)
    await expect(escalateInboxItem).not.toHaveBeenCalled()
  },
}

/**
 * The control: the detail loaded, the toolbar shows `Escalate`, and the same
 * press issues the command with the item's revision fence.
 */
export const DetailReady: Story = {
  args: { branch: 'ready' },
  play: async ({ canvasElement }) => {
    resetSpies()
    const canvas = within(canvasElement)
    const toolbar = await canvas.findByRole('region', { name: 'Case status' })
    await within(toolbar).findByRole('button', { name: 'Escalate' })

    await expect(pressE()).toBe(true)
    await waitFor(() => expect(escalateInboxItem).toHaveBeenCalledTimes(1))
    await expect(escalateInboxItem).toHaveBeenCalledWith({
      data: expect.objectContaining({ inboxItemId: ITEM_ID }),
    })
    await expect(resolveEscalation).not.toHaveBeenCalled()
  },
}

/**
 * `p` opens the Priority menu on the same ready page, and the menu's typeahead
 * answers U with Urgent; Enter saves it at once, fenced on the level the pane
 * showed as set (none).
 */
export const PThenUSetsUrgent: Story = {
  args: { branch: 'ready' },
  play: async ({ canvasElement }) => {
    resetSpies()
    const canvas = within(canvasElement)
    const toolbar = await canvas.findByRole('region', { name: 'Case status' })
    await waitFor(() =>
      expect(
        within(toolbar).getByRole('button', { name: 'Priority: not set' }),
      ).toBeEnabled(),
    )

    await expect(press('p')).toBe(true)
    const menu = await within(document.body).findByRole('menu')
    await userEvent.keyboard('u')
    await waitFor(() =>
      expect(within(menu).getByRole('menuitemradio', { name: 'Urgent' })).toHaveFocus(),
    )
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(setInboxItemPriority).toHaveBeenCalledTimes(1))
    await expect(setInboxItemPriority).toHaveBeenCalledWith({
      data: expect.objectContaining({
        inboxItemId: ITEM_ID,
        expectedPriority: null,
        priority: 'urgent',
      }),
    })
    await expect(escalateInboxItem).not.toHaveBeenCalled()
  },
}
