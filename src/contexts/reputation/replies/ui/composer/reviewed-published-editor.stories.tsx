// The reviewed edit-and-republish editor (property-reply-voice design, "Edit a
// published reply with an attached detail"). Every story mounts the editor on
// frozen references, answers `preview_edit` from a fake and asserts the exact
// commit, or that nothing was committed. Each story owns its mocks.
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { ReplyDetailWarningGroup } from '#/contexts/reputation/replies/reply-detail.contracts'
import type {
  CommitReplyEdit,
  ReviewedCycle,
} from '#/contexts/reputation/replies/reviewed-reply.contracts'
import {
  ReviewedPublishedEditor,
  type PublishedEditPreview,
} from './reviewed-published-editor'
import type { PreviewReplyEdit } from './reviewed-published-editor-state'
import { expectLeavingAsksFirst, LeaveTheReview, OPEN_REVIEW } from './leave-edit-story'
import { Button } from '#/components/ui/button'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'

const SCREEN: ReviewedCycle = {
  reviewId: '71000000-0000-4000-8000-000000000001',
  expectedReply: { id: '72000000-0000-4000-8000-000000000002', stateRevision: 5 },
  expectedInputVersion: '73000000-0000-4000-8000-000000000003',
  observedCycle: 2,
}
const SIGNER = '74000000-0000-4000-8000-000000000004'
const CONTACT = '75000000-0000-4000-8000-000000000005'
const PUBLISHED = 'Thank you for staying with us.\nMaya, General Manager'
const EDITED = 'Thank you for staying with us, we hope to see you soon.\nMaya'
const RESULT = 'Thank you for staying with us, we hope to see you soon.'
// "Maya" in EDITED, in code points.
const MAYA = { start: 56, end: 60 }

const SIGNER_GROUP: ReplyDetailWarningGroup = {
  blockIds: [SIGNER],
  highlights: [MAYA],
  parts: [
    {
      blockId: SIGNER,
      kind: 'signer',
      attachedLanguageTag: 'en',
      highlights: [MAYA],
      absent: false,
      cleanupRequired: false,
      reasons: ['edited', 'retired'],
      actions: ['remove'],
    },
  ],
}
const ABSENT_CONTACT: ReplyDetailWarningGroup = {
  blockIds: [CONTACT],
  highlights: [],
  parts: [
    {
      blockId: CONTACT,
      kind: 'contact',
      attachedLanguageTag: 'en',
      highlights: [],
      absent: true,
      cleanupRequired: false,
      reasons: ['edited'],
      actions: ['remove'],
    },
  ],
}

function answer(
  input: PreviewReplyEdit,
  preview: PublishedEditPreview['preview'],
): PublishedEditPreview {
  return {
    kind: 'edit_preview',
    reviewId: input.reviewId,
    expectedReply: input.expectedReply,
    expectedInputVersion: input.expectedInputVersion,
    observedCycle: input.observedCycle,
    publishedText: PUBLISHED,
    editedText: input.text,
    preview,
  }
}

function ready(groups: readonly ReplyDetailWarningGroup[], resultText: string) {
  return (input: PreviewReplyEdit) =>
    answer(input, {
      status: 'ready',
      resultText,
      unchanged: resultText === PUBLISHED,
      groups,
      removalBlockIds: groups.flatMap((group) => group.blockIds),
      removed: groups.flatMap((group) => group.highlights),
    })
}

function mocks(
  respond: (input: PreviewReplyEdit) => PublishedEditPreview | Promise<never>,
  commit: () => Promise<void> = async () => undefined,
) {
  return {
    onPreview: fn(async (input: PreviewReplyEdit) => respond(input)),
    onCommit: fn(async (_input: CommitReplyEdit) => commit()),
    onCancel: fn(() => {}),
  }
}

const meta: Meta<typeof ReviewedPublishedEditor> = {
  title: 'Inbox/ReviewedPublishedEditor',
  component: ReviewedPublishedEditor,
  decorators: [withRole('PropertyManager')],
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj<typeof ReviewedPublishedEditor>

function story(
  m: ReturnType<typeof mocks>,
  play: NonNullable<Story['play']>,
  overrides: Partial<Story['args']> = {},
): Story {
  return {
    args: {
      screen: SCREEN,
      text: PUBLISHED,
      invalidated: false,
      isSaving: false,
      ...m,
      ...overrides,
    },
    play,
  }
}

const field = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('textbox', { name: 'Edit published reply' })
const reviewButton = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('button', { name: 'Review changes' })

/** Replaces the words in one paste (a typed line feed would be an Enter key), then reviews. */
async function writeAndReview(canvasElement: HTMLElement, text = EDITED) {
  await userEvent.clear(field(canvasElement))
  await userEvent.paste(text)
  await userEvent.click(reviewButton(canvasElement))
}

async function reviewDialog(): Promise<HTMLElement> {
  return within(document.body).findByRole('alertdialog')
}

const noDialog = () =>
  waitFor(() => expect(within(document.body).queryByRole('alertdialog')).toBeNull())

// --- Ordinary edit ------------------------------------------------------------

const ordinary = mocks(ready([], EDITED))

/** With no affected detail the comparison is the ordinary update confirmation. */
export const OrdinaryEditConfirms: Story = story(ordinary, async ({ canvasElement }) => {
  ordinary.onPreview.mockClear()
  ordinary.onCommit.mockClear()
  await expect(field(canvasElement)).toHaveFocus()
  await writeAndReview(canvasElement)
  await expect(ordinary.onPreview).toHaveBeenCalledTimes(1)
  await expect(ordinary.onPreview).toHaveBeenCalledWith({
    kind: 'preview_edit',
    ...SCREEN,
    text: EDITED,
  })
  const dialog = await reviewDialog()
  await expect(
    within(dialog).getByText('Confirm and update this Google reply?'),
  ).toBeVisible()
  await expect(within(dialog).queryByText('Your edit')).toBeNull()
  await expect(within(dialog).queryByRole('checkbox')).toBeNull()
  await expect(ordinary.onCommit).not.toHaveBeenCalled()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm & update' }))
  await expect(ordinary.onCommit).toHaveBeenCalledTimes(1)
  await expect(ordinary.onCommit).toHaveBeenCalledWith({
    kind: 'edit_text',
    ...SCREEN,
    text: EDITED,
    removals: [],
    reviewedResult: EDITED,
  })
})

// The editor opened on a live reply. The preview saw a later Google removal.
const republish = mocks((input) => ({
  ...answer(input, {
    status: 'ready',
    resultText: PUBLISHED,
    unchanged: false,
    groups: [],
    removalBlockIds: [],
    removed: [],
  }),
  removalRevision: 9,
}))

export const RemovedReplyRequiresConfirmation: Story = story(
  republish,
  async ({ canvasElement }) => {
    republish.onCommit.mockClear()
    await userEvent.click(reviewButton(canvasElement))
    const dialog = within(await reviewDialog())
    expect(dialog.getByText('Publish this reply again on Google?')).toBeInTheDocument()
    expect(dialog.queryByText('On Google now')).toBeNull()
    expect(dialog.getByText('Previously published')).toBeInTheDocument()
    expect(republish.onCommit).not.toHaveBeenCalled()
    await userEvent.click(dialog.getByRole('button', { name: 'Confirm & publish' }))
    expect(republish.onCommit).toHaveBeenCalledWith({
      kind: 'edit_text',
      ...SCREEN,
      text: PUBLISHED,
      removals: [],
      reviewedResult: PUBLISHED,
      expectedRemovalRevision: 9,
    })
  },
)

// --- Partial signature ----------------------------------------------------------

const partial = mocks(ready([SIGNER_GROUP], RESULT))

/**
 * "General Manager" removed, "Maya" left, a sentence corrected: the dialog
 * shows the original, the edit with the name highlighted and the exact result,
 * and holds the update back until the removal is chosen.
 */
export const PartialSignatureNeedsRemoval: Story = story(
  partial,
  async ({ canvasElement }) => {
    partial.onCommit.mockClear()
    await writeAndReview(canvasElement)
    const dialog = await reviewDialog()
    const body = within(dialog)
    await expect(
      body.getByText('Remove old details and update this Google reply?'),
    ).toBeVisible()
    await expect(body.getByText('On Google now')).toBeVisible()
    await expect(body.getByText('Your edit')).toBeVisible()
    await expect(dialog.querySelector('mark')).toHaveTextContent('Maya')
    await expect(body.getByText(RESULT, { selector: 'dd' })).toBeVisible()
    const confirm = body.getByRole('button', { name: 'Confirm & update' })
    await expect(confirm).toBeDisabled()
    await userEvent.click(
      body.getByRole('checkbox', { name: 'Remove remaining signature' }),
    )
    await expect(confirm).toBeEnabled()
    await userEvent.click(confirm)
    await expect(partial.onCommit).toHaveBeenCalledTimes(1)
    await expect(partial.onCommit).toHaveBeenCalledWith({
      kind: 'edit_text',
      ...SCREEN,
      text: EDITED,
      removals: [{ blockIds: [SIGNER], action: 'remove' }],
      reviewedResult: RESULT,
    })
  },
)

/** The same review on a 320 px phone: the dialog scrolls, nothing spills sideways. */
export const PartialSignatureOnAPhone: Story = {
  ...PartialSignatureNeedsRemoval,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    await writeAndReview(canvasElement)
    const dialog = await reviewDialog()
    await waitFor(() =>
      expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth),
    )
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      window.innerWidth,
    )
  },
}

// --- Whole block deleted ---------------------------------------------------------

const absent = mocks(ready([SIGNER_GROUP, ABSENT_CONTACT], RESULT))

/** A detail with nothing left is confirmed gone, and says why nothing is highlighted. */
export const DeletedContactIsConfirmedAbsent: Story = story(
  absent,
  async ({ canvasElement }) => {
    absent.onCommit.mockClear()
    await writeAndReview(canvasElement)
    const dialog = await reviewDialog()
    const body = within(dialog)
    const gone = body.getByRole('checkbox', {
      name: 'Confirm the contact details are gone',
    })
    await expect(gone).toHaveAccessibleDescription(/nothing of it is left/i)
    const confirm = body.getByRole('button', { name: 'Confirm & update' })
    await userEvent.click(gone)
    await expect(confirm).toBeDisabled()
    await userEvent.click(
      body.getByRole('checkbox', { name: 'Remove remaining signature' }),
    )
    await userEvent.click(confirm)
    await expect(absent.onCommit).toHaveBeenCalledTimes(1)
    await expect(absent.onCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        removals: [
          { blockIds: [SIGNER], action: 'remove' },
          { blockIds: [CONTACT], action: 'confirm_absent' },
        ],
      }),
    )
  },
)

// --- Keep editing -----------------------------------------------------------------

const keep = mocks(ready([SIGNER_GROUP], RESULT))

/** Keep editing closes the review, keeps the words and commits nothing. */
export const KeepEditingCommitsNothing: Story = story(keep, async ({ canvasElement }) => {
  keep.onCommit.mockClear()
  keep.onCancel.mockClear()
  await writeAndReview(canvasElement)
  const dialog = await reviewDialog()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
  await noDialog()
  await expect(field(canvasElement)).toHaveValue(EDITED)
  await waitFor(() => expect(reviewButton(canvasElement)).toHaveFocus())
  await expect(keep.onCommit).not.toHaveBeenCalled()
  await expect(keep.onCancel).not.toHaveBeenCalled()
})

// --- Refusals ----------------------------------------------------------------------

const refused = mocks(ready([], EDITED), async () => {
  throw new ServerFunctionError(
    'ConflictError',
    'Reply status changed concurrently',
    'conflict',
    409,
  )
})

/** A refused update stays in the dialog and says so; the editor stays open. */
export const RefusedUpdateStaysInTheDialog: Story = story(
  refused,
  async ({ canvasElement }) => {
    await writeAndReview(canvasElement)
    const dialog = await reviewDialog()
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm & update' }),
    )
    await expect(
      await within(dialog).findByText(/reply status changed concurrently/i),
    ).toBeVisible()
    await expect(within(document.body).getByRole('alertdialog')).toBeVisible()
  },
)

const previewRefused = mocks(() =>
  Promise.reject(
    new ServerFunctionError(
      'ForbiddenError',
      'You no longer manage this property',
      'forbidden',
      403,
    ),
  ),
)

async function expectReviewRefusal(canvasElement: HTMLElement, message: RegExp) {
  await writeAndReview(canvasElement)
  await expect(await within(canvasElement).findByText(message)).toBeVisible()
  await expect(within(document.body).queryByRole('alertdialog')).toBeNull()
}

/** A refused comparison is a banner under the actions; nothing is committed. */
export const RefusedReviewShowsWhy: Story = story(
  previewRefused,
  async ({ canvasElement }) => {
    previewRefused.onCommit.mockClear()
    await expectReviewRefusal(canvasElement, /no longer manage this property/i)
    await waitFor(() => expect(reviewButton(canvasElement)).toHaveFocus())
    await expect(previewRefused.onCommit).not.toHaveBeenCalled()
  },
)

let lateAnswer = Promise.withResolvers<never>()
const answeredLate = mocks(() => lateAnswer.promise)

/** A manager who moved on while the comparison ran keeps the focus where it is. */
export const ALateRefusalLeavesTheFocusAlone: Story = {
  ...story(answeredLate, async ({ canvasElement }) => {
    await writeAndReview(canvasElement)
    const elsewhere = within(canvasElement).getByRole('button', { name: 'Elsewhere' })
    await userEvent.click(elsewhere)
    lateAnswer.reject(new Error('refused'))
    await waitFor(() => expect(reviewButton(canvasElement)).toBeEnabled())
    // The focus is given back after the button is drawn.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    await expect(elsewhere).toHaveFocus()
  }),
  beforeEach: () => {
    lateAnswer = Promise.withResolvers<never>()
  },
  render: (args) => (
    <>
      <ReviewedPublishedEditor {...args} />
      <Button>Elsewhere</Button>
    </>
  ),
}

const mismatched = mocks((input) => ({
  ...ready([], EDITED)(input),
  expectedReply: { ...input.expectedReply, stateRevision: 6 },
}))

/** An answer about another revision is never offered for confirmation. */
export const AnswerForAnotherRevisionIsRefused: Story = story(
  mismatched,
  async ({ canvasElement }) => {
    await expectReviewRefusal(canvasElement, /changed while it was being reviewed/i)
  },
)

// --- Blocked and unchanged ----------------------------------------------------------

const cleanup = mocks((input) =>
  answer(input, {
    status: 'blocked',
    reason: 'cleanup_required',
    groups: [
      {
        ...SIGNER_GROUP,
        parts: SIGNER_GROUP.parts.map((part) => ({ ...part, cleanupRequired: true })),
      },
    ],
  }),
)

/** Text that may hold prose is highlighted for cleanup; typing drops the notice. */
export const CleanupRequiredBlocksTheUpdate: Story = story(
  cleanup,
  async ({ canvasElement }) => {
    cleanup.onCommit.mockClear()
    await writeAndReview(canvasElement)
    const canvas = within(canvasElement)
    const notice = await canvas.findByRole('alert')
    await expect(within(notice).getByText('Clean up the highlighted text')).toBeVisible()
    await expect(notice.querySelector('mark')).toHaveTextContent('Maya')
    await expect(within(document.body).queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(reviewButton(canvasElement)).toHaveFocus())
    await userEvent.type(field(canvasElement), '!')
    await expect(canvas.queryByText('Clean up the highlighted text')).toBeNull()
    await expect(cleanup.onCommit).not.toHaveBeenCalled()
  },
)

const unchanged = mocks(ready([], PUBLISHED))

/** A result equal to the reply on Google is not republished: no confirmation at all. */
export const UnchangedResultOffersNoUpdate: Story = story(
  unchanged,
  async ({ canvasElement }) => {
    unchanged.onCommit.mockClear()
    await userEvent.click(reviewButton(canvasElement))
    await expect(
      await within(canvasElement).findByText('Nothing to update'),
    ).toBeVisible()
    await expect(within(document.body).queryByRole('alertdialog')).toBeNull()
    await expect(unchanged.onCommit).not.toHaveBeenCalled()
  },
)

// --- Invalidated, saving ---------------------------------------------------------------

const invalidated = mocks(ready([], EDITED))

/** A refresh that changed the screen keeps the words and allows no review. */
export const InvalidatedAllowsNoReview: Story = story(
  invalidated,
  async ({ canvasElement }) => {
    invalidated.onPreview.mockClear()
    await expect(within(canvasElement).getByText('This reply changed')).toBeVisible()
    const review = reviewButton(canvasElement)
    await expect(review).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(review)
    await expect(invalidated.onPreview).not.toHaveBeenCalled()
    await expect(field(canvasElement)).toHaveValue(PUBLISHED)
  },
  { invalidated: true },
)

const saving = mocks(ready([], EDITED))

/** While the caller saves, nothing can be typed, reviewed or cancelled. */
export const WhileSaving: Story = story(
  saving,
  async ({ canvasElement }) => {
    await expect(field(canvasElement)).toBeDisabled()
    await expect(reviewButton(canvasElement)).toBeDisabled()
    await expect(
      within(canvasElement).getByRole('button', { name: 'Cancel' }),
    ).toBeDisabled()
  },
  { isSaving: true },
)

const unfilled = mocks(ready([], EDITED))

/** An unfilled placeholder is named on the focusable, refused trigger. */
export const UnfilledPlaceholderIsExplained: Story = story(
  unfilled,
  async ({ canvasElement }) => {
    unfilled.onPreview.mockClear()
    const review = reviewButton(canvasElement)
    await expect(review).toHaveAttribute('aria-disabled', 'true')
    await expect(review).toHaveAccessibleDescription(/\{guest_name\}/)
    await userEvent.click(review)
    await expect(unfilled.onPreview).not.toHaveBeenCalled()
  },
  { text: 'Thank you, {guest_name}.' },
)

/** These words live only in the editor, so every way out of the review asks first. */
export const LeavingAnEditAsksFirst: Story = {
  ...story(mocks(ready([], EDITED)), ({ canvasElement }) =>
    expectLeavingAsksFirst(canvasElement),
  ),
  decorators: [withRole('PropertyManager', { at: OPEN_REVIEW })],
  render: (args) => (
    <>
      <ReviewedPublishedEditor {...args} />
      <LeaveTheReview />
    </>
  ),
}
