// Inbox thread — where the keyboard goes once a reply is sent for approval.
//
// Sending unmounts the reply box, and the waiting reply's card can be out of
// view. The card takes a lost focus to its first control, and only a lost one.
//
// The host stands in for the reply box: a button that is there while the reply
// is a draft. The card draws nothing for a draft, but is already mounted.
import type { Meta, StoryObj } from '@storybook/react'
import { useState, type ReactNode } from 'react'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Sheet, SheetContent, SheetTitle } from '#/components/ui/sheet'
import type { ReviewedAction } from '../../reviewed-reply.contracts'
import { pendingReplyFixture } from '../composer/reply-editor.stories.play'
import { ReplyMessage } from './reply-message'

const IDS = {
  reply: '3f1a6d0e-2b7c-4a19-9c5e-8d41b0a7c6f2',
  review: '9b2e4c71-5d08-4f63-a1ba-6c3f8e2d9074',
  organization: 'c7d15a92-0e4b-4b8a-8f26-1a9d3c5e7b40',
  author: '5a8c2f16-9d3e-4c70-b4a5-2e6f1d8b0c39',
}
const AT = new Date('2026-09-11T09:00:00.000Z')
const draft = pendingReplyFixture(IDS, 'Thank you for staying with us.', AT, {
  status: 'draft',
})

/** The server's leave to approve the waiting reply, as the next read brings it. */
const APPROVAL: ReviewedAction = {
  reviewId: draft.reviewId,
  expectedReply: { id: draft.id, stateRevision: draft.stateRevision },
  expectedInputVersion: 'e2b7c90a-4f1d-4a6b-9c38-7d5e0a1f2b64',
  observedCycle: 0,
  decision: { kind: 'approve' },
  origin: 'manual',
  warnings: [],
  shorter: false,
  staleSelection: false,
}

const OTHER_FIELD = 'Private note'
const READ_AGAIN = 'Read the reply again'

type HostProps = Readonly<{ inSheet?: boolean; reviewed?: boolean }>

function SentReplyHost({ inSheet = false, reviewed = false }: HostProps): ReactNode {
  const [reply, setReply] = useState(draft)
  const [action, setAction] = useState<ReviewedAction | null>(null)
  const thread = (
    <div className="flex flex-col gap-3">
      <Input aria-label={OTHER_FIELD} />
      <ReplyMessage
        reply={reply}
        propertyName="Seaside Rooms"
        isSaving={false}
        isEditing={false}
        onApprove={fn(async () => undefined)}
        onReject={fn(async () => undefined)}
        onCheck={fn(async () => {
          throw new Error('not used')
        })}
        onRetry={fn(async () => undefined)}
        onDeleteReply={fn(async () => undefined)}
        onEditPublished={fn()}
        onEditRejected={fn()}
        reviewed={
          reviewed
            ? { action, invalidated: false, onReturn: fn(async () => undefined) }
            : undefined
        }
      />
      {reply.status === 'draft' && (
        <Button onClick={() => setReply({ ...draft, status: 'pending_approval' })}>
          Send for approval
        </Button>
      )}
      {reviewed && <Button onClick={() => setAction(APPROVAL)}>{READ_AGAIN}</Button>}
    </div>
  )
  if (!inSheet) return thread
  return (
    <Sheet open>
      <SheetContent aria-describedby={undefined}>
        <SheetTitle>Review</SheetTitle>
        {thread}
      </SheetContent>
    </Sheet>
  )
}

const meta: Meta<typeof SentReplyHost> = {
  title: 'Inbox/ReplyMessage/Sent reply focus',
  component: SentReplyHost,
}
export default meta
type Story = StoryObj<typeof SentReplyHost>

async function sendAndExpectReviewFocused(root: HTMLElement): Promise<void> {
  const canvas = within(root)
  await userEvent.click(canvas.getByRole('button', { name: 'Send for approval' }))
  const review = await canvas.findByRole('button', { name: 'Review & publish' })
  await waitFor(() => expect(review).toHaveFocus())
}

export const SentReplyFocusesReviewAndPublish: Story = {
  play: ({ canvasElement }) => sendAndExpectReviewFocused(canvasElement),
}

/** A sheet takes the focus itself when the button under it disappears. */
export const SentReplyInTheSheetFocusesReviewAndPublish: Story = {
  args: { inSheet: true },
  play: () => sendAndExpectReviewFocused(document.body),
}

export const SentReplyLeavesAnotherFieldAlone: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('textbox', { name: OTHER_FIELD })
    field.focus()
    // Without moving the focus, as a reply that changes on its own does.
    fireEvent.click(canvas.getByRole('button', { name: 'Send for approval' }))
    await expect(
      await canvas.findByRole('button', { name: 'Review & publish' }),
    ).toBeVisible()
    await expect(field).toHaveFocus()
  },
}

export const SentReplyWaitsForReviewAndPublish: Story = {
  args: { reviewed: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Send for approval' }))
    const reject = await canvas.findByRole('button', { name: 'Reject' })
    await expect(canvas.queryByRole('button', { name: 'Review & publish' })).toBeNull()
    await expect(reject).not.toHaveFocus()
    // Pressed without focusing it, so the focus stays lost.
    fireEvent.click(canvas.getByRole('button', { name: READ_AGAIN }))
    const review = await canvas.findByRole('button', { name: 'Review & publish' })
    await waitFor(() => expect(review).toHaveFocus())
  },
}
