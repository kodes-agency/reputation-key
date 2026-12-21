// The saved-draft detail repair: a warning per group, the reviewed comparison,
// and the states a manager meets (refusal, a stale answer, a disabled composer,
// removal that leaves nothing). The harness stands in for the composer: it owns
// the text and warnings and applies a resolved preview as a save would.
import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import type {
  ReplyDetailDecision,
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from '#/contexts/reputation/replies/reply-detail.contracts'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { ReplyDetailRepair, type DetailRepairPreview } from './reply-detail-repair'

const SIGNER = '0b8f6a52-6f4e-4d38-9d1f-3c5a8a1f0c11'
const CONTACT = '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const BODY = 'Thank you for staying with us.'
/** The manager deleted "General Manager" and kept the name. */
const EDITED = `${BODY}\n\nMaya`

const signer = (
  overrides: Partial<ReplyDetailWarningPart> = {},
): ReplyDetailWarningPart => ({
  blockId: SIGNER,
  kind: 'signer',
  attachedLanguageTag: 'en-Latn',
  highlights: [{ start: 32, end: 36 }],
  absent: false,
  cleanupRequired: false,
  reasons: ['edited'],
  actions: ['remove', 'reapply'],
  ...overrides,
})

const groupOf = (...parts: ReplyDetailWarningPart[]): ReplyDetailWarningGroup => ({
  blockIds: parts.map((part) => part.blockId),
  highlights: parts.flatMap((part) => part.highlights),
  parts,
})

const REAPPLIED: DetailRepairPreview = {
  status: 'detail_preview',
  outcome: 'text',
  resultText: `${BODY}\n\nMaya\nGeneral Manager`,
  removed: [{ start: 32, end: 36 }],
  inserted: [{ start: 32, end: 52 }],
  resolvedBlockIds: [SIGNER],
}

const REMOVED: DetailRepairPreview = {
  status: 'detail_preview',
  outcome: 'text',
  resultText: BODY,
  removed: [{ start: 32, end: 36 }],
  inserted: [],
  resolvedBlockIds: [SIGNER],
}

const previewFor =
  (byAction: Readonly<Partial<Record<'remove' | 'reapply', DetailRepairPreview>>>) =>
  async (decisions: ReplyDetailDecision[]): Promise<DetailRepairPreview> => {
    const preview = byAction[decisions[0]?.action ?? 'remove']
    if (!preview) throw new Error('No preview in this story.')
    return preview
  }

type HarnessProps = Readonly<{
  text: string
  warnings: readonly ReplyDetailWarningGroup[]
  disabled?: boolean
  onPreview: (decisions: ReplyDetailDecision[]) => Promise<DetailRepairPreview>
  onResolve: (
    decisions: ReplyDetailDecision[],
    preview: DetailRepairPreview,
  ) => Promise<void>
}>

/** Applies a resolved preview the way the composer's acknowledged save does. */
function Harness({
  text: initialText,
  warnings: initial,
  disabled = false,
  ...calls
}: HarnessProps) {
  const [text, setText] = useState(initialText)
  const [warnings, setWarnings] = useState(initial)
  return (
    <div className="grid w-[min(100%,36rem)] gap-4">
      <ReplyDetailRepair
        text={text}
        warnings={warnings}
        disabled={disabled}
        onPreview={calls.onPreview}
        onResolve={async (decisions, preview) => {
          await calls.onResolve(decisions, preview)
          setText(preview.resultText)
          setWarnings([])
        }}
      />
      <p
        className="whitespace-pre-wrap rounded-md border p-3 text-sm"
        data-testid="draft"
      >
        {text === '' ? '(no draft)' : text}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setText(`${text}!`)}
      >
        Edit the draft
      </Button>
    </div>
  )
}

const meta: Meta<typeof Harness> = {
  title: 'Inbox/Composer/Detail repair',
  component: Harness,
  parameters: { layout: 'centered' },
  args: {
    text: EDITED,
    warnings: [groupOf(signer())],
    onPreview: fn(previewFor({ reapply: REAPPLIED, remove: REMOVED })),
    onResolve: fn(async () => undefined),
  },
}
export default meta
type Story = StoryObj<typeof Harness>

const page = () => within(document.body)

/** Reapply: the comparison shows both versions and confirming sends the exact group. */
export const ReapplySignature: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Signature needs review')).toBeVisible()
    await expect(canvasElement.textContent).not.toContain(SIGNER)
    await userEvent.click(canvas.getByRole('button', { name: 'Review change' }))
    const dialog = await page().findByRole('alertdialog')
    await expect(within(dialog).getByText('Review the change')).toBeVisible()
    await expect(within(dialog).getByRole('region', { name: 'Now' })).toBeVisible()
    await expect(
      within(dialog).getByRole('region', { name: 'After the change' }).textContent,
    ).toContain('General Manager')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply change' }))
    await waitFor(() =>
      expect(args.onResolve).toHaveBeenCalledWith(
        [{ blockId: SIGNER, action: 'reapply' }],
        REAPPLIED,
      ),
    )
    await waitFor(() => expect(canvas.queryByText('Signature needs review')).toBeNull())
  },
}

/** Cancel leaves the draft exactly as it was. */
export const CancelRemoval: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('radio', { name: 'Remove' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Review change' }))
    const dialog = await page().findByRole('alertdialog')
    await expect(
      within(dialog).getByText(
        'The highlighted text is removed. Nothing else in the draft changes.',
      ),
    ).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(page().queryByRole('alertdialog')).toBeNull())
    await expect(args.onResolve).not.toHaveBeenCalled()
    await expect(canvas.getByTestId('draft').textContent).toBe(EDITED)
  },
}

/** A retired entry can only be removed; removing the last text deletes a never-sent draft. */
export const RemoveEmptyDraft: Story = {
  args: {
    text: 'Maya',
    warnings: [
      groupOf(
        signer({
          highlights: [{ start: 0, end: 4 }],
          reasons: ['retired'],
          actions: ['remove'],
        }),
      ),
    ],
    onPreview: fn(
      previewFor({
        remove: {
          ...REMOVED,
          outcome: 'removed',
          resultText: '',
          removed: [{ start: 0, end: 4 }],
        },
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('radiogroup')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Review removal' }))
    const dialog = await page().findByRole('alertdialog')
    await expect(within(dialog).getByText('Remove this empty draft')).toBeVisible()
    await expect(within(dialog).getByText('Nothing is left.')).toBeVisible()
    await expect(
      within(dialog).getByRole('button', { name: 'Delete draft' }),
    ).toBeEnabled()
    await expect(within(dialog).getByRole('button', { name: 'Keep draft' })).toBeEnabled()
  },
}

/** A returned draft after a cancellation is emptied, its publication record kept. */
export const ClearReturnedDraft: Story = {
  args: {
    ...RemoveEmptyDraft.args,
    onPreview: fn(
      previewFor({
        remove: {
          ...REMOVED,
          outcome: 'cleared',
          resultText: '',
          removed: [{ start: 0, end: 4 }],
        },
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Review removal' }),
    )
    const dialog = await page().findByRole('alertdialog')
    await expect(
      within(dialog).getByText('Clear this draft and keep its publication record'),
    ).toBeVisible()
    await expect(
      within(dialog).getByRole('button', { name: 'Clear draft' }),
    ).toBeVisible()
  },
}

/** A detail that is wholly gone: confirming its absence changes no words. */
export const ConfirmAbsent: Story = {
  args: {
    text: BODY,
    warnings: [groupOf(signer({ highlights: [], absent: true, actions: ['remove'] }))],
    onPreview: fn(previewFor({ remove: { ...REMOVED, removed: [] } })),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Nothing of it is left in the reply.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Review removal' }))
    const dialog = await page().findByRole('alertdialog')
    await expect(
      within(dialog).getByText('The words stay as they are. The warning is cleared.'),
    ).toBeVisible()
    await expect(within(dialog).queryByRole('region')).toBeNull()
  },
}

/** Overlapping contact and signature are decided together, each with its own choice. */
export const OverlappingGroup: Story = {
  args: {
    text: `${BODY}\n\nMaya, stay@seabreeze.example`,
    warnings: [
      groupOf(
        signer({ reasons: ['overlap'] }),
        signer({
          blockId: CONTACT,
          kind: 'contact',
          highlights: [{ start: 38, end: 60 }],
          reasons: ['overlap', 'language_changed'],
          cleanupRequired: true,
          actions: ['remove'],
        }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('Contact details and signature need review'),
    ).toBeVisible()
    await expect(canvas.getAllByRole('radiogroup')).toHaveLength(1)
    await expect(
      canvas.getByText(
        'Some highlighted text may be your own words. Check it before removing.',
      ),
    ).toBeVisible()
  },
}

/** A refused preview is said once, under its group, and can be asked again. */
export const PreviewRefused: Story = {
  args: {
    onPreview: fn(async () => {
      throw new ServerFunctionError(
        'ReviewError',
        'Review the affected reply details again.',
        'invalid_reply',
        409,
      )
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Review change' }))
    await expect(
      await canvas.findByText('Review the affected reply details again.'),
    ).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Review change' })).toBeEnabled()
    await expect(page().queryByRole('alertdialog')).toBeNull()
  },
}

/** A refused confirmation keeps the dialog open and the draft untouched. */
export const ResolveRefused: Story = {
  args: {
    onResolve: fn(async () => {
      throw new ServerFunctionError(
        'ReviewError',
        'This draft changed. Review it again.',
        'changed',
        409,
      )
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Review change' }))
    const dialog = await page().findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply change' }))
    await expect(
      await within(dialog).findByText('This draft changed. Review it again.'),
    ).toBeVisible()
    await expect(canvas.getByTestId('draft').textContent).toBe(EDITED)
  },
}

/** An answer that arrives after the draft changed is dropped, never shown. */
function StaleAnswer() {
  const release = useRef<(preview: DetailRepairPreview) => void>(() => undefined)
  return (
    <div className="grid gap-2">
      <Harness
        text={EDITED}
        warnings={[groupOf(signer())]}
        onPreview={() => new Promise((resolve) => (release.current = resolve))}
        onResolve={async () => undefined}
      />
      <Button type="button" size="sm" onClick={() => release.current(REAPPLIED)}>
        Answer the preview
      </Button>
    </div>
  )
}

export const StaleAnswerDropped: Story = {
  render: () => <StaleAnswer />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Review change' }))
    await expect(await canvas.findByRole('button', { name: /Checking/ })).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Edit the draft' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Answer the preview' }))
    await expect(page().queryByRole('alertdialog')).toBeNull()
    await expect(canvas.getByRole('button', { name: 'Review change' })).toBeEnabled()
  },
}

/** While a save is dirty or the repair is unavailable, nothing can be asked. */
export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Review change' })).toBeDisabled()
    for (const radio of canvas.getAllByRole('radio')) await expect(radio).toBeDisabled()
  },
}
