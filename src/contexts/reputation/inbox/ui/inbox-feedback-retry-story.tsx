import { useQueryClient } from '@tanstack/react-query'
import { inboxKeys } from '#/shared/queries/query-keys'
import { useEffect, useState, type ComponentProps } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { InboxDetailContent as Detail } from './inbox-detail-content'
import { withInboxDetailPaneEnv } from './inbox-detail-pane-story'
import type { InboxDetailState } from './use-inbox-detail'

const InboxDetailContent = withInboxDetailPaneEnv(Detail)

export async function openMarkDialog(canvas: ReturnType<typeof within>) {
  await userEvent.click(canvas.getByRole('button', { name: 'Mark as handled' }))
  const name = 'Mark feedback as handled'
  const dialog = within(await within(document.body).findByRole('dialog', { name }))
  await waitFor(() => {
    expect(dialog.getByRole('heading', { name })).toBeVisible()
    expect(dialog.getByText(/never shown to the customer/i)).toBeVisible()
  })
  return {
    outcome: dialog.getByRole('combobox'),
    note: dialog.getByPlaceholderText('Add context that will help other managers'),
  }
}

export async function fillMarkDialog(canvas: ReturnType<typeof within>, note: string) {
  const body = within(document.body)
  const first = await openMarkDialog(canvas)
  await userEvent.click(first.outcome)
  await userEvent.click(await body.findByRole('option', { name: 'Follow-up completed' }))
  await userEvent.type(first.note, note)
  await expect(first.note).toHaveValue(note)
}

const DECISION_ACCESS = 'feedback-pane-story:access'

export function FeedbackAccessChange({
  newNote,
  ...args
}: ComponentProps<typeof InboxDetailContent> & {
  newNote: InboxDetailState['notes'][number]
}) {
  const [unavailable, setUnavailable] = useState(false)
  const [updated, setUpdated] = useState(false)
  const [attempted, setAttempted] = useState<number>()
  const client = useQueryClient()
  useEffect(() => {
    const change = (event: Event) => {
      const code = (event as CustomEvent<string>).detail
      if (code) {
        const key = inboxKeys.detail(args.currentItem.id)
        client.setQueryData(key, args.detailState.detail)
        const error = Object.assign(new Error('Access check'), { code, status: 403 })
        client
          .getQueryCache()
          .find({ queryKey: key, exact: true })
          ?.setState({ status: 'error', error, data: undefined })
      }
      setUnavailable(!!code)
      if (!code) setUpdated(true)
    }
    window.addEventListener(DECISION_ACCESS, change)
    return () => window.removeEventListener(DECISION_ACCESS, change)
  }, [args, client])
  const item = { ...args.currentItem, commandRevision: updated ? 2 : 1 }
  const submit = async ({
    data,
  }: Parameters<InboxDetailState['markFeedbackHandled']>[0]) => {
    setAttempted(data.expectedCommandRevision)
    if (data.expectedCommandRevision !== item.commandRevision)
      throw Object.assign(new Error('Item changed.'), {
        ok: false,
        code: 'revision_conflict',
        currentCommandRevision: item.commandRevision,
        currentStatus: 'open',
      })
    return { item, feedbackHandling: args.detailState.detail?.feedbackHandling }
  }
  const state = unavailable
    ? {
        ...args.detailState,
        detail: null,
        error: 'Access check failed',
        keepNoteOnRetry: false,
      }
    : {
        ...args.detailState,
        detail: args.detailState.detail && { ...args.detailState.detail, item },
        currentItem: item,
        notes: updated ? [newNote] : [],
        markFeedbackHandled: Object.assign(submit, {
          isPending: false,
          error: null,
          isSuccess: false,
          data: null,
        }) as InboxDetailState['markFeedbackHandled'],
      }
  return (
    <>
      <output>{attempted}</output>
      <InboxDetailContent {...args} currentItem={item} detailState={state} />
    </>
  )
}

export async function checkAccessRetry(
  canvasElement: HTMLElement,
  comment: string,
  note: string,
  newNote: string,
) {
  const canvas = within(canvasElement)
  const body = within(document.body)
  const interrupt = async (code: string) => {
    window.dispatchEvent(new CustomEvent(DECISION_ACCESS, { detail: code }))
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
    await expect(canvas.queryByText(comment)).toBeNull()
    window.dispatchEvent(new CustomEvent(DECISION_ACCESS, { detail: '' }))
    await expect(canvas.findByText(comment)).resolves.toBeVisible()
    return openMarkDialog(canvas)
  }
  await fillMarkDialog(canvas, note)
  const restored = await interrupt('policy_unavailable')
  await expect(restored.note).toHaveValue(note)
  await expect(restored.outcome).toHaveTextContent('Follow-up completed')
  const dialog = within(body.getByRole('dialog'))
  await expect(dialog.getByText('New internal notes')).toBeVisible()
  await expect(dialog.getByText(newNote)).toBeVisible()
  await userEvent.click(dialog.getByRole('button', { name: 'Mark as handled' }))
  await waitFor(() =>
    expect(canvasElement.querySelector('output')).toHaveTextContent('1'),
  )
  await expect(restored.note).toBeVisible()
  await userEvent.click(body.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  const cleared = await openMarkDialog(canvas)
  await expect(cleared.note).toHaveValue('')
  await userEvent.type(cleared.note, note)
  const denied = await interrupt('scope_denied')
  await expect(denied.note).toHaveValue('')
  await expect(denied.outcome).toHaveTextContent('Choose an outcome')
}

// The guest and cycle stay the same. A conflict at 1 is followed by a failed
// read, a recovered detail at 2 and a transient write failure on the retry.
export function FeedbackDuringRetry(args: ComponentProps<typeof InboxDetailContent>) {
  const [unavailable, setUnavailable] = useState(false)
  const [revisions, setRevisions] = useState<number[]>([])
  const [checkingAccess, setCheckingAccess] = useState(false)
  useEffect(() => {
    const change = (event: Event) =>
      setCheckingAccess(!!(event as CustomEvent<string>).detail)
    window.addEventListener(DECISION_ACCESS, change)
    return () => window.removeEventListener(DECISION_ACCESS, change)
  }, [])
  const item = { ...args.currentItem, commandRevision: revisions.length === 0 ? 1 : 2 }
  const detail = args.detailState.detail
  if (!detail?.feedbackHandling) throw new Error('Missing open feedback')
  const feedbackHandling = detail.feedbackHandling
  const submit = async ({
    data,
  }: Parameters<InboxDetailState['markFeedbackHandled']>[0]) => {
    setRevisions((previous) => [...previous, data.expectedCommandRevision])
    if (revisions.length === 0) {
      setUnavailable(true)
      throw Object.assign(new Error('Item changed.'), {
        ok: false,
        code: 'revision_conflict',
        currentCommandRevision: 2,
        currentStatus: 'open',
      })
    }
    if (revisions.length === 1) throw new Error('Offline')
    return { item, feedbackHandling }
  }
  return (
    <>
      <output>{revisions.join(',')}</output>
      <InboxDetailContent
        {...args}
        currentItem={item}
        detailState={{
          ...args.detailState,
          currentItem: item,
          detail: unavailable || checkingAccess ? null : { ...detail, item },
          error: unavailable || checkingAccess ? 'Read failed' : null,
          keepNoteOnRetry: unavailable,
          refetch: () => setUnavailable(false),
          markFeedbackHandled: Object.assign(submit, {
            isPending: false,
            error: null,
            isSuccess: false,
            data: null,
          }) as InboxDetailState['markFeedbackHandled'],
        }}
      />
    </>
  )
}

export async function checkFeedbackRetry(canvasElement: HTMLElement) {
  const message = 'Guest confirmed by phone'
  const canvas = within(canvasElement)
  const body = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: 'Mark as handled' }))
  const dialog = within(await body.findByRole('dialog'))
  const outcome = dialog.getByRole('combobox')
  const note = dialog.getByPlaceholderText('Add context that will help other managers')

  await userEvent.click(outcome)
  await userEvent.click(await body.findByRole('option', { name: 'Follow-up completed' }))
  await userEvent.type(note, message)
  const submit = dialog.getByRole('button', { name: 'Mark as handled' })
  await userEvent.click(submit)
  const retry = await dialog.findByRole('button', { name: 'Try again' })
  await expect(note).toHaveValue(message)
  await expect(submit).toBeDisabled()
  await userEvent.click(retry)
  await waitFor(() => expect(submit).toBeEnabled())
  await userEvent.click(submit)
  await waitFor(() => expect(canvas.getByText('1,2')).toBeInTheDocument())
  await expect(note).toHaveValue(message)
  await expect(
    dialog.findByText('Something went wrong. Try again.'),
  ).resolves.toBeVisible()
  window.dispatchEvent(new CustomEvent(DECISION_ACCESS, { detail: 'policy_unavailable' }))
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  window.dispatchEvent(new CustomEvent(DECISION_ACCESS, { detail: '' }))
  await canvas.findByRole('button', { name: 'Mark as handled' })
  const restored = await openMarkDialog(canvas)
  await expect(restored.note).toHaveValue(message)
  await userEvent.click(
    within(body.getByRole('dialog')).getByRole('button', { name: 'Mark as handled' }),
  )
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  await expect(canvas.getByText('1,2,2')).toBeInTheDocument()
  await waitFor(() =>
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(
      true,
    ),
  )
}
