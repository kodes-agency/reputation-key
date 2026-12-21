// Inbox thread — the reply message under a reviewed decision (Phase D).
//
// `reviewedGate` is unit-tested in reviewed-return.test.ts. These stories gate
// what the gate cannot see: which controls a reader can reach, which reasons
// are on screen, and what the Return to draft confirmation guards.
//
// The rules a later change would otherwise break in silence:
//   · approval and retry appear only for their own matching decision;
//   · no decision, or an observed change, withholds publication AND return
//     and says why, while Reject, Delete reply and Check stay;
//   · a return replaces approval or retry, never Check on an uncertain send;
//   · every independent reason stays visible, in the thread and the dialog;
//   · an unchanged AI suggestion is warned about before it is withdrawn;
//   · Cancel makes no request, a refusal keeps the dialog open, and a change
//     observed while it is open disables the confirm.
import type { Meta, StoryObj } from '@storybook/react'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { userId } from '#/shared/domain/ids'
import type {
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from '../../reply-detail.contracts'
import type { ReviewedAction } from '../../reviewed-reply.contracts'
import type { ReplyData } from '../composer/reply-status-view'
import { pendingReplyFixture } from '../composer/reply-editor.stories.play'
import { ReplyMessage } from './reply-message'
import { RETURN_COPY, type ReviewedThread } from './reviewed-return'

type Reply = Exclude<NonNullable<ReplyData>, { kind: 'google_observation' }>
type Decision = ReviewedAction['decision']
type Return = Extract<Decision, { kind: 'return' }>

const IDS = {
  reply: 'e510c92f-cc4f-408f-9f64-fc06941ca008',
  review: '0189c5e1-0174-41f0-bf41-09fc0d607a72',
  organization: 'b68d5a26-5901-42b9-bae3-f0f751bbbc25',
  author: '7d0d5b8e-2f43-4f0c-9a51-2a3c1b7e9d10',
  input: 'a5358209-41e1-4554-bbc7-fb7d88e0c511',
}
const PROPERTY_NAME = 'Seaside Rooms'
const REPLY_TEXT = 'Thank you for staying with us.\n\nMaya'
const AT = new Date('2026-09-11T09:00:00.000Z')

function makeReply(overrides: Partial<Reply> = {}): Reply {
  return pendingReplyFixture(IDS, REPLY_TEXT, AT, { stateRevision: 4, ...overrides })
}

/** A definitively failed cycle that may be sent again: `Not published`. */
const FAILED = makeReply({
  status: 'publish_failed',
  approvedBy: userId(IDS.author),
  approvedAt: AT,
  publicationState: 'terminal',
  publicationLastErrorClass: 'retryable',
  publicationAttempts: 2,
  publicationCycle: 1,
})
/** An uncertain send whose automatic reads have ended: `Needs a check`. */
const UNCERTAIN = makeReply({
  ...FAILED,
  publicationState: 'ambiguous',
  publicationLastErrorClass: 'ambiguous',
})
const PUBLISHED = makeReply({
  status: 'published',
  publishedAt: AT,
  publicationState: 'published',
  publicationCycle: 1,
})

function part(kind: 'signer' | 'contact'): ReplyDetailWarningPart {
  return {
    blockId:
      kind === 'signer'
        ? '0b8f6a52-6f4e-4d38-9d1f-3c5a8a1f0c11'
        : '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
    kind,
    attachedLanguageTag: 'en-Latn',
    highlights: [],
    absent: false,
    cleanupRequired: false,
    reasons: ['retired'],
    actions: ['remove'],
  }
}
const warning = (kind: 'signer' | 'contact'): ReplyDetailWarningGroup => ({
  blockIds: [part(kind).blockId],
  highlights: [],
  parts: [part(kind)],
})

function decided(
  reply: Reply,
  decision: Decision,
  changes: Partial<ReviewedAction> = {},
): ReviewedAction {
  return {
    reviewId: reply.reviewId,
    expectedReply: { id: reply.id, stateRevision: reply.stateRevision },
    expectedInputVersion: IDS.input,
    observedCycle: reply.publicationCycle,
    warnings: [],
    origin: 'manual',
    decision,
    staleSelection: false,
    shorter: false,
    ...changes,
  }
}
const giveBack = (
  reasons: Return['reasons'],
  cause: Return['cause'] = 'policy',
): Return => ({ kind: 'return', cause, reasons })

const onReturn = fn(async () => undefined)
const onApprove = fn(async () => undefined)
const onRetry = fn(async () => undefined)
const thread = (action: ReviewedAction | null, invalidated = false): ReviewedThread => ({
  action,
  invalidated,
  onReturn,
})
function resetSpies(): void {
  for (const spy of [onReturn, onApprove, onRetry]) spy.mockClear()
}

const message = (canvasElement: HTMLElement) =>
  within(
    within(canvasElement).getByRole('article', { name: `Reply from ${PROPERTY_NAME}` }),
  )
const buttonNames = (canvasElement: HTMLElement) =>
  message(canvasElement)
    .queryAllByRole('button')
    .map((button) => button.textContent)

/** The notice is a live region: it can appear while the reply is on screen. */
function expectNotice(canvasElement: HTMLElement, copy: string): void {
  const notice = message(canvasElement).getByText(copy)
  expect(notice).toBeVisible()
  expect(notice).toHaveAttribute('role', 'status')
}

async function openReturn(canvasElement: HTMLElement): Promise<HTMLElement> {
  await userEvent.click(
    message(canvasElement).getByRole('button', { name: 'Return to draft' }),
  )
  const dialog = await within(document.body).findByRole('alertdialog')
  await waitFor(() =>
    expect(within(dialog).getByText('Return this reply to draft?')).toBeVisible(),
  )
  return dialog
}

/** Turns the decision stale when the window regains focus, as a reread does. */
function InvalidatedOnFocusHost(props: ComponentProps<typeof ReplyMessage>): ReactNode {
  const [invalidated, setInvalidated] = useState(false)
  useEffect(() => {
    const change = () => setInvalidated(true)
    window.addEventListener('focus', change)
    return () => window.removeEventListener('focus', change)
  }, [])
  const reviewed = props.reviewed && { ...props.reviewed, invalidated }
  return <ReplyMessage {...props} reviewed={reviewed} />
}

const meta: Meta<typeof ReplyMessage> = {
  title: 'Inbox/ReplyMessage/Reviewed decision',
  component: ReplyMessage,
  parameters: { layout: 'centered' },
  args: {
    propertyName: PROPERTY_NAME,
    isSaving: false,
    isEditing: false,
    onApprove,
    onReject: fn(async () => undefined),
    onCheck: fn(async () => {
      throw new Error('not used')
    }),
    onRetry,
    onDeleteReply: fn(async () => undefined),
    onEditPublished: fn(() => {}),
    onEditRejected: fn(() => {}),
  },
}
export default meta
type Story = StoryObj<typeof ReplyMessage>

async function cancelReturnDialog(dialog: HTMLElement) {
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(within(document.body).queryByRole('alertdialog')).toBeNull())
}

export const ApprovalForAMatchingDecision: Story = {
  args: {
    reply: makeReply(),
    reviewed: thread(decided(makeReply(), { kind: 'approve' })),
  },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual(['Confirm & publish', 'Reject'])
  },
}

export const RetryForAMatchingDecision: Story = {
  args: { reply: FAILED, reviewed: thread(decided(FAILED, { kind: 'retry' })) },
  play: async ({ canvasElement }) => {
    resetSpies()
    expect(buttonNames(canvasElement)).toEqual(['Try publishing again', 'Delete reply'])
    await userEvent.click(
      message(canvasElement).getByRole('button', { name: 'Try publishing again' }),
    )
    expect(onRetry).toHaveBeenCalledOnce()
  },
}

export const NoDecisionWithholdsPublication: Story = {
  args: { reply: makeReply(), reviewed: thread(null) },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual(['Reject'])
    expectNotice(canvasElement, RETURN_COPY.unavailable)
  },
}

export const ARetryDecisionDoesNotApprove: Story = {
  args: { reply: makeReply(), reviewed: thread(decided(makeReply(), { kind: 'retry' })) },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual(['Reject'])
  },
}

export const ObservedChangeWithholdsReturn: Story = {
  args: {
    reply: FAILED,
    reviewed: thread(decided(FAILED, giveBack(['changed'], 'source_changed')), true),
  },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual(['Delete reply'])
    expectNotice(canvasElement, RETURN_COPY.invalidated)
  },
}

export const MissingProofAndSignature: Story = {
  args: {
    reply: makeReply(),
    reviewed: thread(
      decided(makeReply(), giveBack(['missing', 'details']), {
        warnings: [warning('signer')],
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    resetSpies()
    const view = message(canvasElement)
    expect(buttonNames(canvasElement)).toEqual(['Return to draft', 'Reject'])
    expect(view.getByText(RETURN_COPY.missing)).toBeVisible()
    expect(view.getByText(RETURN_COPY.signer)).toBeVisible()
    expect(
      view.getByRole('button', { name: 'Return to draft' }),
    ).toHaveAccessibleDescription(`${RETURN_COPY.missing} ${RETURN_COPY.signer}`)

    let dialog = await openReturn(canvasElement)
    expect(within(dialog).getByText(RETURN_COPY.keepsManual)).toBeVisible()
    expect(within(dialog).getByText(RETURN_COPY.missing)).toBeVisible()
    expect(within(dialog).getByText(RETURN_COPY.signer)).toBeVisible()
    await cancelReturnDialog(dialog)
    expect(onReturn).not.toHaveBeenCalled()

    dialog = await openReturn(canvasElement)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return to draft' }))
    expect(onReturn).toHaveBeenCalledOnce()
    expect(onApprove).not.toHaveBeenCalled()
  },
}

export const ExpiredLocalSelection: Story = {
  args: {
    reply: FAILED,
    reviewed: thread(
      decided(FAILED, giveBack(['wording']), { origin: 'local', staleSelection: true }),
    ),
  },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual(['Return to draft', 'Delete reply'])
    expect(message(canvasElement).getByText(RETURN_COPY.wording)).toBeVisible()
    const dialog = await openReturn(canvasElement)
    expect(within(dialog).getByText(RETURN_COPY.keepsLocal)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  },
}

export const ChangedGuestAndContact: Story = {
  args: {
    reply: FAILED,
    reviewed: thread(
      decided(FAILED, giveBack(['changed', 'details'], 'source_changed'), {
        warnings: [warning('contact')],
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    const view = message(canvasElement)
    expect(view.queryByRole('button', { name: 'Try publishing again' })).toBeNull()
    expect(view.getByText(RETURN_COPY.changed)).toBeVisible()
    expect(view.getByText(RETURN_COPY.contact)).toBeVisible()
  },
}

export const AiSuggestionWithdrawalWarning: Story = {
  args: {
    reply: makeReply({ aiGenerated: true }),
    reviewed: thread(
      decided(makeReply(), giveBack(['changed'], 'ai_draft_withdrawn'), {
        origin: 'provider',
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    resetSpies()
    const dialog = await openReturn(canvasElement)
    expect(within(dialog).getByText(RETURN_COPY.withdraws)).toBeVisible()
    expect(within(dialog).getByText(RETURN_COPY.changed)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(onReturn).not.toHaveBeenCalled()
  },
}

const REFUSAL = 'This reply changed. Reload the page to see the latest version.'

export const RefusedReturnStaysOpen: Story = {
  args: {
    reply: makeReply(),
    reviewed: {
      ...thread(decided(makeReply(), giveBack(['missing']))),
      onReturn: fn(async () => {
        throw new ServerFunctionError('ReviewError', REFUSAL, 'invalid_transition', 409)
      }),
    },
  },
  play: async ({ canvasElement, args }) => {
    const dialog = await openReturn(canvasElement)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Return to draft' }))
    await waitFor(() => expect(within(dialog).getByText(REFUSAL)).toBeVisible())
    expect(within(document.body).getByRole('alertdialog')).toBe(dialog)
    expect(args.reviewed?.onReturn).toHaveBeenCalledOnce()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  },
}

export const ChangeWhileOpenDisablesConfirm: Story = {
  args: {
    reply: makeReply(),
    reviewed: thread(decided(makeReply(), giveBack(['missing']))),
  },
  render: (args) => <InvalidatedOnFocusHost {...args} />,
  play: async ({ canvasElement }) => {
    resetSpies()
    const dialog = await openReturn(canvasElement)
    window.dispatchEvent(new Event('focus'))
    await waitFor(() =>
      expect(within(dialog).getByText(RETURN_COPY.changedWhileOpen)).toBeVisible(),
    )
    // The frozen reasons stay; the confirm cannot send them.
    expect(within(dialog).getByText(RETURN_COPY.missing)).toBeVisible()
    expect(within(dialog).getByRole('button', { name: 'Return to draft' })).toBeDisabled()
    expect(onReturn).not.toHaveBeenCalled()
    await cancelReturnDialog(dialog)
    expect(
      message(canvasElement).queryByRole('button', { name: 'Return to draft' }),
    ).toBeNull()
  },
}

export const NoReturnOnAnUncertainSend: Story = {
  args: {
    reply: UNCERTAIN,
    reviewed: thread(decided(UNCERTAIN, giveBack(['missing']))),
  },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual(['Check Google again'])
    expect(message(canvasElement).queryByText(RETURN_COPY.unavailable)).toBeNull()
    expect(message(canvasElement).queryByText(RETURN_COPY.missing)).toBeNull()
  },
}

export const PublishedEditNeedsItsDecision: Story = {
  args: { reply: PUBLISHED, reviewed: thread(null) },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual([])
    expectNotice(canvasElement, RETURN_COPY.unavailable)
  },
}

export const PublishedEditWithItsDecision: Story = {
  args: { reply: PUBLISHED, reviewed: thread(decided(PUBLISHED, { kind: 'edit' })) },
  play: async ({ canvasElement }) => {
    expect(buttonNames(canvasElement)).toEqual(['Edit reply'])
  },
}
