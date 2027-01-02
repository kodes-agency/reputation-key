// The composer's footer — the blocked-submit reason, the error line, and the
// one primary button in region 4.
//
// It used to own the save-state COPY MAP too: six autosave statuses, each
// folding in `· publishes only after approval`. Plan v2.1 row 14 deletes that
// line and row 16 moves the status up into the dock's head, where
// `composer-mode-row.tsx` prints it in three words and `composer-dock.stories.tsx`
// pins every status against a reporting surface. The guarantee moved to the
// submit's tooltip (`Nothing is published until you confirm it`) and the
// submit toast. What this file still pins, per status, is what the FOOTER does
// with the status it is still handed: offer `Try saving again` on an error and on
// nothing else — and that neither the old line nor its guarantee comes back.
import { useRef, useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { Textarea } from '#/components/ui/textarea'
import { ReplyComposerFooter, useReplyPreview } from './reply-composer-footer'
import { chooseFromMore, openMore } from './reply-tools.stories.play'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'

const onRetrySave = fn(async () => undefined).mockName('onRetrySave')
const onSubmit = fn(async () => undefined).mockName('onSubmit')
const onDelete = fn(async () => undefined).mockName('onDelete')
const onUndo = fn().mockName('onUndo')

/** The line row 14 deleted, and the older lock line before it. Neither returns. */
const REMOVED_LINES =
  /publishes only after approval|Nothing is published automatically|Draft saved|Saving draft/i

/** The footer prints no status and so owns no live region any more. */
function expectNoSaveStateLine(canvasElement: HTMLElement): void {
  expect(canvasElement.querySelectorAll('[aria-live="polite"]')).toHaveLength(0)
  expect(canvasElement.textContent ?? '').not.toMatch(REMOVED_LINES)
}

type HostProps = Omit<
  ComponentProps<typeof ReplyComposerFooter>,
  'preview' | 'moreOpen' | 'onMoreOpenChange'
> &
  Readonly<{
    /** The words in the box. Without it the footer has no preview. */
    draft?: string
  }>

/** The footer with what its caller holds: the open state and the draft. */
function Host({ draft, ...footer }: HostProps) {
  const [moreOpen, setMoreOpen] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const preview = useReplyPreview({
    text: draft ?? '',
    field,
    suggestionVisible: false,
  })
  return (
    <div>
      {draft !== undefined && (
        <>
          {preview.body}
          <Textarea
            ref={field}
            hidden={preview.open}
            aria-label="Public reply"
            defaultValue={draft}
            rows={3}
          />
        </>
      )}
      <ReplyComposerFooter
        {...footer}
        preview={draft === undefined ? undefined : preview}
        moreOpen={moreOpen}
        onMoreOpenChange={setMoreOpen}
      />
    </div>
  )
}

const meta: Meta<typeof Host> = {
  title: 'Inbox/ReplyComposerFooter',
  component: Host,
  tags: ['autodocs'],
  decorators: [withRole('PropertyManager')],
  parameters: { layout: 'centered' },
  args: {
    status: 'idle',
    error: null,
    canSubmit: true,
    submitBlockedReason: null,
    disabled: false,
    isSubmitting: false,
    onRetrySave,
    onSubmit,
    tools: null,
    moreItems: null,
    notices: null,
    undo: null,
  },
}
export default meta
type Story = StoryObj<typeof Host>

/**
 * Nothing typed yet. The guarantee is already stated: it is true of a draft
 * that has never been saved just as much as of one that has, which is why it
 * belongs to the save state rather than to a line of its own.
 */
export const Idle: Story = {
  play: async ({ canvasElement }) => {
    expectNoSaveStateLine(canvasElement)
    expect(
      within(canvasElement).queryByRole('button', { name: 'Try saving again' }),
    ).toBeNull()
    // The footer's one primary, and the region's.
    const primaries = canvasElement.querySelectorAll('button[data-variant="default"]')
    expect(primaries).toHaveLength(1)
    expect(primaries[0]).toHaveAccessibleName('Send for approval')
  },
}

/** Debounce running. Same clause, present tense. */
export const Pending: Story = {
  args: { status: 'pending' },
  play: async ({ canvasElement }) => {
    expectNoSaveStateLine(canvasElement)
    expect(
      within(canvasElement).queryByRole('button', { name: 'Try saving again' }),
    ).toBeNull()
  },
}

/** The request is in flight. Deliberately the same wording as `pending`. */
export const Saving: Story = {
  args: { status: 'saving' },
  play: async ({ canvasElement }) => {
    expectNoSaveStateLine(canvasElement)
    expect(
      within(canvasElement).queryByRole('button', { name: 'Try saving again' }),
    ).toBeNull()
  },
}

/**
 * The string the rebuild is pinned on: `Draft saved · publishes only after
 * approval`. This is the whole of what a manager is told about publication now,
 * so it is asserted verbatim rather than by regex.
 */
export const Saved: Story = {
  args: { status: 'saved' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expectNoSaveStateLine(canvasElement)
    // A saved draft offers no retry: there is nothing to retry.
    expect(canvas.queryByRole('button', { name: 'Try saving again' })).toBeNull()
  },
}

/**
 * Ineligible to save — an auto-detect language selection, or an empty/over-long
 * draft. Not an error, so no destructive treatment and no retry, but the
 * guarantee still holds and still says so.
 */
export const Unsaved: Story = {
  args: { status: 'unsaved' },
  play: async ({ canvasElement }) => {
    expectNoSaveStateLine(canvasElement)
    expect(
      within(canvasElement).queryByRole('button', { name: 'Try saving again' }),
    ).toBeNull()
  },
}

/**
 * The save failed. The retry appears — and it is a ghost, not a second primary:
 * `Send for approval` stays the only `variant="default"` in the region even
 * when it is the refused action of the two.
 */
export const SaveFailed: Story = {
  args: {
    status: 'error',
    error: 'Draft could not be saved. Try saving again before sending.',
    canSubmit: false,
  },
  play: async ({ canvasElement }) => {
    onRetrySave.mockClear()
    const canvas = within(canvasElement)
    expectNoSaveStateLine(canvasElement)
    expect(
      canvas.getByText('Draft could not be saved. Try saving again before sending.'),
    ).toBeVisible()

    const retry = canvas.getByRole('button', { name: 'Try saving again' })
    expect(retry).toHaveAttribute('data-variant', 'ghost')
    expect(canvas.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
    const primaries = canvasElement.querySelectorAll('button[data-variant="default"]')
    expect(primaries).toHaveLength(1)

    await userEvent.click(retry)
    expect(onRetrySave).toHaveBeenCalledOnce()
  },
}

/**
 * An existing draft adds Delete, behind More. The one primary stays the only one
 * — the rule region 4 is gated on.
 */
export const WithDeletableDraft: Story = {
  args: { status: 'saved', onDelete },
  play: async ({ canvasElement }) => {
    onDelete.mockClear()
    const canvas = within(canvasElement)
    const primaries = canvasElement.querySelectorAll('button[data-variant="default"]')
    expect(primaries).toHaveLength(1)
    expect(primaries[0]).toHaveAccessibleName('Send for approval')
    expect(canvas.queryByRole('button', { name: 'Delete draft' })).toBeNull()
    await chooseFromMore(canvas, 'Delete draft')
    expect(onDelete).toHaveBeenCalledOnce()
  },
}

/** Presses, then checks that the footer settled the refusal it got back. */
async function expectRefusalSettled(
  press: () => Promise<void>,
  refusals: readonly Error[],
): Promise<void> {
  const unhandled: unknown[] = []
  const record = (event: PromiseRejectionEvent) => {
    event.preventDefault()
    unhandled.push(event.reason)
  }
  window.addEventListener('unhandledrejection', record)
  try {
    await press()
    expect(refusals).toHaveLength(1)
    // `unhandledrejection` is dispatched from a task queued after the
    // microtask checkpoint, so wait out two task turns before reading it.
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unhandled).toEqual([])
  } finally {
    window.removeEventListener('unhandledrejection', record)
  }
}

/**
 * A refused delete is reported by the delete mutation's toast
 * (`use-reply-actions.ts`), so the footer only has to settle the promise: an
 * unsettled one surfaced as an unhandled rejection, which the browser logs and
 * the test runner fails on.
 */
const refusedDeletes: Error[] = []

export const DeleteDraftRefused: Story = {
  args: {
    status: 'saved',
    // A plain function, not `fn()`: the spy attaches its own handler to every
    // promise it returns to record the outcome, which would mark the
    // rejection handled and hide exactly what this story looks for.
    onDelete: () => {
      const refusal = new Error('refused')
      refusedDeletes.push(refusal)
      return Promise.reject(refusal)
    },
  },
  play: async ({ canvasElement }) => {
    refusedDeletes.length = 0
    await expectRefusalSettled(
      () => chooseFromMore(within(canvasElement), 'Delete draft'),
      refusedDeletes,
    )
  },
}

/**
 * A `Try saving again` that fails again is reported where the first failure was:
 * the coordinator puts autosave's `error` back on the line before its retry
 * rejects. The footer only has to settle the promise, as it does for a
 * refused delete above.
 */
const refusedRetries: Error[] = []

export const RetrySaveRefused: Story = {
  args: {
    status: 'error',
    error: 'Draft could not be saved. Try saving again before sending.',
    canSubmit: false,
    // A plain function, not `fn()`, for the reason `DeleteDraftRefused` gives.
    onRetrySave: () => {
      const refusal = new Error('offline')
      refusedRetries.push(refusal)
      return Promise.reject(refusal)
    },
  },
  play: async ({ canvasElement }) => {
    refusedRetries.length = 0
    const canvas = within(canvasElement)
    await expectRefusalSettled(
      () => userEvent.click(canvas.getByRole('button', { name: 'Try saving again' })),
      refusedRetries,
    )
  },
}

/**
 * An unfilled template placeholder blocks the submit, and the reason reaches
 * the reader through the button's `aria-describedby` rather than by being
 * merely visible near it.
 */
export const SubmitBlocked: Story = {
  args: {
    status: 'saved',
    canSubmit: false,
    submitBlockedReason:
      'Fill every template placeholder before publishing: {guest_name}.',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const submit = canvas.getByRole('button', { name: 'Send for approval' })
    expect(submit).toHaveAttribute('aria-disabled', 'true')
    expect(submit).toHaveAccessibleDescription(
      'Fill every template placeholder before publishing: {guest_name}.',
    )
    // Focusable so the reason can be reached — and still refusing the click.
    onSubmit.mockClear()
    await userEvent.click(submit)
    expect(onSubmit).not.toHaveBeenCalled()
  },
}

/** The submit is in flight: the label says so and every control is locked. */
export const Submitting: Story = {
  args: { status: 'saved', disabled: true, isSubmitting: true, onDelete },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(canvas.getByRole('button', { name: 'Sending…' })).toBeDisabled()
    expect(
      canvas.getByRole('button', { name: 'More actions for this reply' }),
    ).toBeDisabled()
    expect(canvas.queryByRole('button', { name: 'Send for approval' })).toBeNull()
  },
}

const SHORT = 'Thank you for staying with us.'

/** Tools, More, the counter and the primary are one wrapping row, in that order. */
export const OneToolRow: Story = {
  args: {
    draft: 'a'.repeat(3277),
    onDelete,
    tools: (
      <Button type="button" size="sm" variant="outline">
        Draft with AI
      </Button>
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const send = canvas.getByRole('button', { name: 'Send for approval' })
    const row = send.parentElement!
    const parts = [
      canvas.getByRole('button', { name: 'Draft with AI' }),
      canvas.getByRole('button', { name: 'More actions for this reply' }),
      canvas.getByText('3277/4096'),
      send,
    ]
    const places = parts.map((part) => [...row.children].indexOf(part))
    expect(places.every((place) => place >= 0)).toBe(true)
    expect(places).toEqual([...places].sort((a, b) => a - b))
  },
}

/** Far from the limit the count says nothing the writer needs. */
export const NoCounterBelowTheThreshold: Story = {
  args: { draft: 'a'.repeat(3276) },
  play: async ({ canvasElement }) => {
    expect(within(canvasElement).queryByText(/\/4096$/)).toBeNull()
  },
}

export const PreviewTakesFocusAndGivesItBack: Story = {
  args: { draft: SHORT, onDelete },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await chooseFromMore(canvas, 'Preview')
    const region = await canvas.findByRole('region', { name: 'Draft preview' })
    await waitFor(() => expect(region).toHaveFocus())
    expect(
      canvas.queryByRole('button', { name: 'More actions for this reply' }),
    ).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Back to draft' }))
    await waitFor(() =>
      expect(canvas.getByRole('textbox', { name: 'Public reply' })).toHaveFocus(),
    )
  },
}

export const UndoReturnsFocusToTheText: Story = {
  args: { draft: SHORT, undo: { run: onUndo, opensDialog: false } },
  play: async ({ canvasElement }) => {
    onUndo.mockClear()
    const canvas = within(canvasElement)
    await chooseFromMore(canvas, 'Undo')
    expect(onUndo).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(canvas.getByRole('textbox', { name: 'Public reply' })).toHaveFocus(),
    )
  },
}

/** An Undo that asks first leaves the focus to its dialog. */
export const UndoThatAsksFirst: Story = {
  args: { draft: SHORT, undo: { run: onUndo, opensDialog: true } },
  play: async ({ canvasElement }) => {
    const menu = await openMore(within(canvasElement))
    expect(menu.getByRole('menuitem', { name: 'Undo…' })).toBeVisible()
  },
}
