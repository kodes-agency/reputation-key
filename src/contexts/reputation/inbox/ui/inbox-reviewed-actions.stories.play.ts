import { expect, userEvent, waitFor, within } from 'storybook/test'
import { toast } from 'sonner'
import { inboxItemId } from '#/shared/domain/ids'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import {
  editorRead,
  scope,
  savedReply,
  pair,
} from '../../replies/ui/composer/reviewed-editor-fixtures'
import type { ReviewedAction } from '../../replies/reviewed-reply.contracts'
import type { SavedReply } from '../../replies/saved-reply.contracts'
import type { KitStory, StoryKit } from './inbox-detail-content.stories.play'

type Test = 'reopen' | 'stale' | 'refusal' | 'approve' | 'edit' | 'return' | 'retry'
const path = (test: Test) =>
  test === 'approve' || test === 'edit'
    ? 'approveReplyFn'
    : test === 'retry'
      ? 'retryPublishFn'
      : 'draftReplyFn'
const conflict = 'e30a740c-0d7b-4c36-8dbb-c03793501be2'
const original = 'Thank you for your feedback. We will review the charge.'
const changed = 'I was charged twice for one night.'

export function reviewedActionStory<A, D>(
  kit: StoryKit<A, D>,
  test: Test,
): KitStory<A, D> {
  const reopen = test === 'reopen' || test === 'stale' || test === 'refusal'
  const retry = test === 'retry'
  const first = savedReply({
    text: original,
    origin: 'local',
    status: reopen ? 'rejected' : retry ? 'publish_failed' : 'pending_approval',
    rejectionReason: reopen ? 'Please check the wording.' : null,
    publicationCycle: retry ? 2 : 0,
    publicationState: retry ? 'terminal' : null,
    publicationLastErrorClass: retry ? 'terminal_rejection' : null,
    submittedAt: new Date(1),
  })
  const next: SavedReply = {
    ...first,
    stateRevision: 8,
    status: 'draft',
    rejectionReason: null,
  }
  const item = {
    ...kit.base.item,
    id: inboxItemId('2c7a6ab8-f40d-419c-9655-3d5fd61d224c'),
    propertyId: scope.propertyId,
    sourceId: scope.reviewId,
    organizationId: first.organizationId,
  }
  function detail(
    row: SavedReply,
    decision: ReviewedAction['decision'],
    input = scope.replyInputVersion,
  ): InboxItemDetailResult {
    const read = editorRead(row)
    return {
      ...kit.base.detail,
      item,
      reply: row,
      replyInputVersion: input,
      replyDraftingAvailable: false,
      reviewText: input === conflict ? changed : kit.base.detail.reviewText,
      replyEditor: {
        ...read,
        replyInputVersion: input,
        action: {
          ...read.action!,
          decision,
          expectedInputVersion: input,
          staleSelection: test === 'stale',
        },
      },
    }
  }
  const before = detail(
    first,
    reopen
      ? { kind: 'blocked' }
      : retry
        ? { kind: 'retry' }
        : test === 'return'
          ? { kind: 'return', cause: 'policy', reasons: ['wording'] }
          : { kind: 'approve' },
  )
  const after = detail(
    next,
    test === 'stale' ? { kind: 'blocked' } : { kind: 'submit' },
    test === 'edit' ? conflict : scope.replyInputVersion,
  )
  const issued: unknown[] = []
  const submitted: unknown[] = []
  let read = before
  const proof = {
    reviewId: scope.reviewId,
    expectedReply: pair,
    expectedInputVersion: scope.replyInputVersion,
  }
  return {
    decorators: kit.decorators,
    args: kit.args(item, null, () => read),
    render: kit.acrossReads([
      { item, detail: before, label: 'The reply when opened' },
      { item, detail: after, label: 'Current review and draft' },
    ]),
    beforeEach: () => {
      toast.dismiss()
      issued.length = submitted.length = 0
      read = before
      const resetCommand = kit.scriptReplyCommand(path(test), async (input) => {
        issued.push(input)
        if (test === 'refusal' && issued.length === 1) throw Error('offline')
        if (reopen)
          return {
            status: 'saved',
            reply: next,
            predecessor: 'unchanged',
            restoreReceipt: null,
          }
        if (test === 'return')
          return { status: 'returned', reply: next, withdrawn: false }
        return { ...next, status: 'approved' }
      })
      const resetSubmit = kit.scriptReplyCommand('submitReplyFn', async (input) => {
        submitted.push(input)
        return { ...next, status: 'pending_approval', stateRevision: 9 }
      })
      return () => {
        resetCommand()
        resetSubmit()
        toast.dismiss()
      }
    },
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const advance = async () => {
        read = after
        kit.nextRead()
        await canvas.findByText('Current review and draft')
      }
      const click = async (name: string) =>
        userEvent.click(await canvas.findByRole('button', { name }))
      if (reopen) {
        await click('Edit & resubmit')
        await waitFor(() => expect(issued).toHaveLength(1))
        if (test === 'refusal') {
          expect(canvas.getByText(original)).toBeVisible()
          await click('Edit & resubmit')
          await waitFor(() => expect(issued).toHaveLength(2))
          expect(issued[1]).toEqual(issued[0])
        }
        expect(issued[0]).toEqual({
          data: {
            ...scope,
            kind: 'text',
            text: original,
            replyLanguageTag: 'en-Latn',
            expectedReply: pair,
          },
        })
        await advance()
        const field = await canvas.findByRole('textbox', { name: 'Public reply' })
        expect(field).toHaveValue(original)
        const submit = canvas.getByRole('button', { name: 'Send for approval' })
        if (test === 'stale') {
          expect(submit).toBeDisabled()
          expect(submitted).toEqual([])
        } else {
          await userEvent.click(submit)
          await waitFor(() =>
            expect(submitted).toEqual([
              { data: { ...proof, expectedReply: { ...pair, stateRevision: 8 } } },
            ]),
          )
        }
        return
      }
      if (retry) {
        await click('Try publishing again')
        await waitFor(() => expect(issued).toEqual([{ data: proof }]))
        return
      }
      const returning = test === 'return'
      await click(returning ? 'Return to draft' : 'Review & publish')
      const dialog = await within(document.body).findByRole('alertdialog')
      if (test === 'edit') {
        await advance()
        await waitFor(() =>
          expect(within(document.body).queryByRole('alertdialog')).toBeNull(),
        )
        expect(await canvas.findByText(changed)).toBeVisible()
        expect(issued).toEqual([])
        return
      }
      const name = returning ? 'Return to draft' : 'Confirm & publish'
      await userEvent.click(within(dialog).getByRole('button', { name }))
      await waitFor(() =>
        expect(issued).toEqual([
          {
            data:
              test === 'return'
                ? { ...proof, kind: 'return_for_review', observedCycle: 0 }
                : proof,
          },
        ]),
      )
    },
  }
}
