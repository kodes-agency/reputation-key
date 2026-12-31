import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { inboxKeys } from '#/shared/queries/query-keys'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { toast } from 'sonner'
import { Toaster } from '#/components/ui/sonner'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import {
  createInboxContainer,
  inboxTestIds,
  makeInboxItem,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { inboxPageFrame, InboxPageHarness } from './inbox-page.stories.decorators'
import type { InboxServerFns } from './types'

const meta: Meta<typeof InboxPageHarness> = {
  title: 'Pages/Inbox/Saving a note',
  component: InboxPageHarness,
  ...inboxPageFrame(SidebarStoryProvider),
}
export default meta
type Story = StoryObj<typeof InboxPageHarness>

const first = '20000000-0000-4000-8000-000000000101'
const second = '20000000-0000-4000-8000-000000000102'

function scenario(cached: boolean) {
  const container = createInboxContainer()
  container.seed(
    [first, second].map((id) => ({
      ...makeInboxItem({ id, sourceType: 'review' }),
      reviewerName: id === first ? 'First guest' : 'Second guest',
    })),
  )
  const base = makeInboxFns(container)
  const detail = Promise.withResolvers<void>()
  const save = Promise.withResolvers<void>()
  let retried = false
  let stale = false
  let retry: Promise<void> | undefined
  const add = fn(async (input: Parameters<typeof base.addInboxNote>[0]) => {
    if (!retried) {
      retried = true
      await save.promise
    }
    return base.addInboxNote(input)
  })
  const inboxFns: InboxServerFns = {
    ...base,
    addInboxNote: add as unknown as InboxServerFns['addInboxNote'],
    getInboxItemDetail: (async (input: Parameters<typeof base.getInboxItemDetail>[0]) => {
      if (!cached && input.data.inboxItemId === second) await detail.promise
      if (stale && input.data.inboxItemId === first) {
        if (retry) {
          await retry
          throw new ServerFunctionError('Unavailable', 'Offline', 'unavailable', 503)
        }
        throw new ServerFunctionError('StaleClient', 'Reload', 'stale_client', 409)
      }
      return base.getInboxItemDetail(input)
    }) as typeof base.getInboxItemDetail,
  }
  return {
    inboxFns,
    add,
    save,
    detail,
    holdRead: (pending: Promise<void>) => {
      retry = pending
    },
    deploy: () => {
      stale = true
    },
  }
}

const FAILURE =
  'Couldn’t confirm adding the note. Check the original item before trying again.'

const firstReads = [
  inboxKeys.detail(first),
  inboxKeys.notes(first),
  inboxKeys.history(first),
]

async function reopenOffline(client: QueryClient, select: () => Promise<void>) {
  onlineManager.setOnline(false)
  try {
    await select()
    await waitFor(() =>
      expect(client.getQueryState(inboxKeys.detail(first))?.fetchStatus).toBe('paused'),
    )
    expect(document.getElementById('inbox-note-text')).toBeNull()
  } finally {
    onlineManager.setOnline(true)
  }
}

function noteSave(
  cached: boolean,
  end:
    | 'offline'
    | 'denied'
    | 'success'
    | 'hidden'
    | 'expired'
    | 'deployed'
    | 'withdrawn'
    | 'visible'
    | 'outage',
): Story {
  const refreshCode = end === 'outage' ? 'policy_unavailable' : 'forbidden'
  const refresh = end === 'withdrawn' || end === 'outage'
  const evict = refresh || end === 'expired' || end === 'deployed'
  let client: QueryClient
  let test: ReturnType<typeof scenario>
  return {
    beforeEach: () => {
      test = scenario(cached)
      client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      if (evict)
        for (const key of firstReads) client.setQueryDefaults(key, { gcTime: 20 })
      return () => {
        client.clear()
        toast.dismiss()
      }
    },
    render: () => (
      <QueryClientProvider client={client}>
        <InboxPageHarness
          ctx={{ activeOrganization: { id: String(inboxTestIds.ORG) } }}
          inboxFns={test.inboxFns}
          initialSearch={{ queue: 'open', itemId: cached ? second : first }}
          recordInboxVisit={false}
        />
        <Toaster />
      </QueryClientProvider>
    ),
    play: async ({ canvasElement }) => {
      const canvas = within(canvasElement)
      const page = within(document.body)
      const select = async (name: RegExp) => {
        const row = await canvas.findByRole('button', { name })
        await userEvent.click(row)
        await waitFor(() => expect(row).toHaveAttribute('aria-current', 'true'))
      }
      const note = async () => {
        await userEvent.click(await canvas.findByRole('tab', { name: 'Internal note' }))
        return canvas.findByRole('textbox', { name: 'Add a note' })
      }
      const submit = () => canvas.getByRole('button', { name: 'Add note' })
      const firstRow = /Open review from First guest/
      const secondRow = /Open review from Second guest/
      if (cached) {
        await canvas.findByRole('tab', { name: 'Internal note' })
        await select(firstRow)
      }
      const original = await note()
      await userEvent.type(original, 'Check the bill')
      await userEvent.click(submit())
      await waitFor(() => expect(test.add).toHaveBeenCalledOnce())
      if (end === 'visible') {
        test.save.reject(new Error('Offline'))
        await canvas.findByRole('alert')
        expect(page.queryByText(FAILURE)).toBeNull()
        expect(original).toHaveValue('Check the bill')
        await userEvent.click(submit())
        await waitFor(() => expect(original).toHaveValue(''))
        expect(canvas.queryByRole('alert')).toBeNull()
        expect(test.add).toHaveBeenCalledTimes(2)
        return
      }
      if (end === 'hidden') {
        await userEvent.click(canvas.getByRole('tab', { name: 'Public reply' }))
        expect(original.closest('[hidden]')).not.toBeNull()
        test.save.reject(new Error('Offline'))
        await page.findByText(FAILURE)
        expect(page.getAllByText(FAILURE)).toHaveLength(1)
        expect(await note()).toHaveValue('Check the bill')
        expect(canvas.queryByRole('alert')).toBeNull()
        return
      }
      if (end === 'expired')
        expect(client.getQueryData(inboxKeys.detail(first))).toBeDefined()
      await select(secondRow)
      await waitFor(() => expect(original).not.toBeInTheDocument())
      test.detail.resolve()
      const other = await note()
      expect(other).toHaveValue('')
      await userEvent.type(other, 'Ask the desk')
      expect(submit()).toBeEnabled()
      if (end === 'success') {
        await select(firstRow)
        const reopened = await note()
        expect(reopened).toHaveValue('Check the bill')
        expect(reopened).toBeDisabled()
        expect(submit()).toBeDisabled()
        test.save.resolve()
        await within(canvas.getByRole('region', { name: 'Conversation' })).findByText(
          'Check the bill',
        )
        await waitFor(() => expect(reopened).toHaveValue(''))
        expect(test.add).toHaveBeenCalledOnce()
        await select(secondRow)
        expect(await note()).toHaveValue('Ask the desk')
        return
      }
      if (evict)
        await waitFor(() => {
          for (const key of firstReads) expect(client.getQueryState(key)).toBeUndefined()
        })
      test.save.reject(
        end !== 'denied'
          ? new Error('Offline')
          : new ServerFunctionError('InboxError', 'Access changed', 'forbidden', 403),
      )
      await page.findByText(FAILURE)
      expect(page.getAllByText(FAILURE)).toHaveLength(1)
      expect(other).toHaveValue('Ask the desk')
      expect(canvas.queryByRole('alert')).toBeNull()
      if (refresh) {
        // Both replies withdraw the second review. Only confirmed access
        // loss should discard the first review's draft after eviction.
        const queryFn = () =>
          Promise.reject(
            new ServerFunctionError('AuthError', 'Access check failed', refreshCode, 403),
          )
        await client.prefetchQuery({ queryKey: inboxKeys.notes(second), queryFn })
        await waitFor(() => expect(other).not.toBeInTheDocument())
      }
      if (end === 'deployed') {
        test.deploy()
        await select(firstRow)
        const copy = await canvas.findByRole('textbox', { name: 'Unsaved internal note' })
        expect(copy).toHaveValue('Check the bill')
        expect(copy).toHaveAttribute('readonly')
        const resume = Promise.withResolvers<void>()
        test.holdRead(resume.promise)
        const key = inboxKeys.detail(first)
        const pending = client.refetchQueries({ queryKey: key, exact: true })
        try {
          await waitFor(() => expect(client.getQueryState(key)?.status).toBe('pending'))
          await waitFor(() =>
            expect(canvas.getByRole('button', { name: 'Try again' })).toHaveAttribute(
              'aria-busy',
              'true',
            ),
          )
          expect(copy).toBeVisible()
          expect(copy).toHaveValue('Check the bill')
        } finally {
          resume.resolve()
          await pending
        }
        await waitFor(() => expect(client.getQueryState(key)?.status).toBe('error'))
        await waitFor(() => {
          const retry = canvas.getByRole('button', { name: 'Try again' })
          expect(retry).not.toHaveAttribute('aria-busy')
          expect(retry).not.toHaveAttribute('aria-disabled')
        })
        expect(
          canvas.getByRole('textbox', { name: 'Unsaved internal note' }),
        ).toHaveValue('Check the bill')
        expect(canvas.queryByRole('button', { name: 'Add note' })).toBeNull()
        return
      }
      if (end === 'expired') await reopenOffline(client, () => select(firstRow))
      else await select(firstRow)
      const reopened = await note()
      expect(reopened).toHaveValue(
        end === 'denied' || end === 'withdrawn' ? '' : 'Check the bill',
      )
      expect(reopened).toBeEnabled()
      expect(canvas.queryByRole('alert')).toBeNull()
      expect(test.add).toHaveBeenCalledOnce()
    },
  }
}

export const FailureAfterOpeningNewReview = noteSave(false, 'offline')
export const FailureAfterOpeningCachedReview = noteSave(true, 'offline')
export const AccessRefusedAfterSwitch = noteSave(true, 'denied')
export const ReopenedWhileSaving = noteSave(true, 'success')
export const FailureBehindReplyTab = noteSave(false, 'hidden')
export const DeployAfterDetailEviction = noteSave(false, 'deployed')
export const FailureAfterDetailEviction = noteSave(false, 'expired')
export const PropertyRefusedAfterEviction = noteSave(false, 'withdrawn')
export const PolicyOutageAfterEviction = noteSave(false, 'outage')
export const RetryInVisibleForm = noteSave(false, 'visible')
