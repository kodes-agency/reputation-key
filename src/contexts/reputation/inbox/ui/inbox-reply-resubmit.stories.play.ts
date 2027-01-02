import { toast } from 'sonner'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import type { pendingReplyFixture } from '../../replies/ui/composer/reply-editor.stories.play'

type InstallCommand = (
  name: 'draftReplyFn' | 'submitReplyFn' | 'rejectReplyFn',
  answer: (input: unknown) => Promise<unknown>,
) => () => void

export function resubmitAfterFailure(
  original: ReturnType<typeof pendingReplyFixture>,
  install: InstallCommand,
  failure: 'retry' | 'lostResponse',
) {
  let reply = original
  const saves: unknown[] = []
  const submits: unknown[] = []
  const extra = ' Thank you for letting us know.'
  function beforeEach() {
    reply = original
    saves.length = submits.length = 0
    const resetSubmit = install('submitReplyFn', async (input) => {
      submits.push(input)
      if (submits.length === 1 && failure === 'retry')
        throw new ServerFunctionError('ReviewError', 'Unavailable', 'unavailable', 503)
      reply = {
        ...reply,
        status: 'pending_approval',
        submittedAt: new Date(),
        stateRevision: reply.stateRevision + 1,
      }
      if (submits.length === 1) throw new TypeError('Failed to fetch')
      return reply
    })
    const resetReject = install('rejectReplyFn', async () => {
      reply = { ...reply, status: 'rejected', stateRevision: reply.stateRevision + 1 }
      return reply
    })
    const resetSave = install('draftReplyFn', async (input) => {
      saves.push(input)
      const { data } = input as { data: { text: string } }
      reply = {
        ...original,
        text: data.text,
        stateRevision: reply.stateRevision + 1,
      }
      return reply
    })
    return () => {
      resetSave()
      resetReject()
      resetSubmit()
      toast.dismiss()
    }
  }

  async function play(root: HTMLElement) {
    const canvas = within(root)
    const field = () => canvas.findByRole('textbox', { name: 'Public reply' })
    const click = async (name: string) =>
      userEvent.click(await canvas.findByRole('button', { name }))
    const submit = 'Send for approval'
    expect(await field()).toHaveValue(original.text)
    await click(submit)
    if (failure === 'retry') {
      await waitFor(() => expect(submits).toHaveLength(1))
      await waitFor(() =>
        expect(canvas.getByRole('button', { name: submit })).toBeEnabled(),
      )
      await click(submit)
    }
    await click('Reject')
    await click('Confirm rejection')
    await click('Edit & resubmit')
    const editor = await field()
    expect(editor).toHaveValue(original.text)
    await userEvent.type(editor, extra)
    await userEvent.tab()
    await waitFor(() =>
      expect(saves).toMatchObject([
        { data: { text: original.text } },
        { data: { text: original.text + extra } },
      ]),
    )
    expect(await canvas.findByText('Saved')).toBeVisible()
    const expectedReply = { id: reply.id, stateRevision: reply.stateRevision }
    const phone = failure === 'retry'
    const toReview = { name: 'Back to review' }
    if (phone) expect(canvas.getByRole('button', toReview)).toBeVisible()
    await click(submit)
    expect(await canvas.findByRole('button', { name: 'Reject' })).toBeEnabled()
    if (phone) {
      expect(canvas.getByRole('button', { name: 'Back to list' })).toBeVisible()
      expect(canvas.queryByRole('button', toReview)).toBeNull()
    }
    expect(submits.at(-1)).toMatchObject({ data: { expectedReply } })
    const review = await canvas.findByRole('button', { name: 'Review & publish' })
    await waitFor(() => expect(review).toHaveFocus())
  }
  return { beforeEach, readReply: async () => reply, play, reviewLanguage: null }
}
