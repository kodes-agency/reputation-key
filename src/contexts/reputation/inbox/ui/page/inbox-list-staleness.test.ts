// A revision written into a cached list leaves the list as stale as it was.
//
// A note, and a corrected handling outcome, bring the item's row forward in
// every cached list and re-read none of them (`advanceListRowFence`). A plain
// cache write does more than change the data: it dates the list "read just now"
// and drops a pending invalidation. A queue that is cached but not on screen is
// re-read only when it is shown again, and only if it is stale, so that write
// let it be shown without the read it was owed: escalate an item, say why in a
// note, open Escalated, and the item was not there.
//
// The server is the Storybook in-memory container (the real use cases); the
// client is the real hooks and a real QueryClient with the app's 30-second
// stale time. See `inbox-cache-test-harness.ts`.

import { describe, expect, it, vi } from 'vitest'
import { onlineManager } from '@tanstack/react-query'
import {
  createInboxContainer,
  makeInboxItem,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  APP_STALE_TIME_MS,
  installInboxCacheHarness,
  type ListFilters,
} from './inbox-cache-test-harness'
import type { InboxServerFns } from './types'
import { useAddInboxNote } from '../use-add-inbox-note'
import { useInboxDetail } from '#/contexts/reputation/inbox/ui/use-inbox-detail'
import { useInboxDetailQueries } from '../use-inbox-detail-queries'
import { createInboxItemStatusObserver } from '../inbox-item-status-observer'
import { inboxCachePolicy } from './inbox-cache-policy'
import { watchInboxAccess } from './inbox-access-policy'

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ navigate: vi.fn() }),
  // `server-function-error.ts` builds its wire adapter at module load; only its
  // recogniser is used here.
  createSerializationAdapter: (adapter: unknown) => adapter,
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}))

const COLLEAGUE = 'user-00000000-0000-0000-0000-000000000002'
const ON_SCREEN: ListFilters = { queue: 'open', sort: 'newest' }
/** Queues the manager opened earlier and still has cached. */
const ESCALATED: ListFilters = { queue: 'escalated', sort: 'newest' }
const CLOSED: ListFilters = { queue: 'closed', sort: 'newest' }
const OPEN_REVIEWS: ListFilters = { queue: 'open', sourceType: 'review', sort: 'newest' }

const pane = installInboxCacheHarness()

/** Three open reviews, each on command revision 1, behind the real use cases. */
function seededInboxServer(): InboxServerFns {
  const container = createInboxContainer()
  container.seed(
    ['item-x', 'item-y', 'item-z'].map((id) =>
      makeInboxItem({ id, sourceType: 'review' }),
    ),
  )
  return makeInboxFns(container)
}

const readAt = (filters: ListFilters) =>
  pane.client.getQueryState(inboxKeys.list(filters))?.dataUpdatedAt

/** Open the item, and hand back its commands as the pane issues them. */
async function openItemX(fns: InboxServerFns) {
  pane.showList(fns, ON_SCREEN)
  pane.openItem(fns, 'item-x')
  await pane.settle()
  const addNote = pane.renderHooks(() => useAddInboxNote(fns.addInboxNote))
  const detail = pane.renderHooks(() =>
    useInboxDetail(pane.detail('item-x')?.item ?? null, true, fns, {
      selectedItemId: 'item-x',
    }),
  )
  const fence = () => ({
    inboxItemId: 'item-x',
    expectedCommandRevision: pane.detail('item-x')!.item.commandRevision,
  })
  return {
    addNote: (text: string) => addNote({ data: { ...fence(), text } }),
    escalate: () => detail.escalate({ data: fence() }),
    assignToColleague: () =>
      detail.assign({ data: { ...fence(), assignedToUserId: COLLEAGUE } }),
  }
}

/** Go back to a queue that is cached, counting the reads that showing it costs. */
async function showAgain(fns: InboxServerFns, filters: ListFilters): Promise<number> {
  let reads = 0
  pane.showList(fns, filters, () => {
    reads += 1
  })
  await pane.settle()
  return reads
}

describe('the detail read after a Google check finds a different answer', () => {
  const id = 'item-x'
  const key = inboxKeys.detail(id)

  async function openReview() {
    const fns = seededInboxServer()
    const getDetail = fns.getInboxItemDetail
    const read = vi.spyOn(fns, 'getInboxItemDetail')
    const commands = await openItemX(fns)
    read.mockClear()
    const { item } = pane.detail(id)!
    pane.client.setQueryData(inboxKeys.notes(id), [])
    const check = () =>
      inboxCachePolicy.onReplyChanged(pane.client, {
        kind: 'state_changed',
        googleCheckOutcome: 'different_reply_on_google',
        reviewId: item.sourceId,
        reply: null,
      })
    // The mounted observer owns fetching. Snapshot it without starting
    // another read on every server render.
    const snapshot = () =>
      pane.renderHooks(() => useInboxDetailQueries(fns, id, false, item))
    return { fns, commands, check, snapshot, read, getDetail }
  }

  it.each([{ code: 'stale_client', status: 409 }, new Error('Unknown server function')])(
    'offers the retained note before reloading after %o',
    async (error) => {
      const { read, check, snapshot, commands } = await openReview()
      read.mockRejectedValueOnce(error)
      check()
      await pane.settle()
      const recovery = { keepNoteOnRetry: true, canCopyNote: true }
      expect(snapshot()).toMatchObject(recovery)
      await commands.assignToColleague()
      await pane.settle()
      expect(snapshot()).toMatchObject(recovery)
      await commands.addNote('Past the desk')
      await pane.settle()
      expect(snapshot()).toMatchObject(recovery)
      snapshot().refetch()
      await pane.settle()
      expect(snapshot().canCopyNote).toBe(false)
    },
  )

  it('lets a manager copy their draft after a temporary failure even if another read discovers an update', async () => {
    const { snapshot, read, check } = await openReview()
    read.mockRejectedValueOnce({ status: 503 })
    check()
    await pane.settle()
    expect(snapshot()).toMatchObject({ keepNoteOnRetry: true, canCopyNote: true })
    snapshot().refetch()
    await pane.settle()
    expect(snapshot().canCopyNote).toBe(false)
  })

  it.each(['note', 'assignment'])(
    'keeps Retry when a late %s advances the item after a 503',
    async (command) => {
      const { commands, check, snapshot, read, getDetail } = await openReview()
      read.mockRejectedValueOnce({ status: 503 })
      check()
      await pane.settle()
      expect(snapshot().error).toBeTruthy()
      if (command === 'note') await commands.addNote('Spoke to the guest')
      else await commands.assignToColleague()
      await pane.settle()
      expect(pane.detail(id)?.item.commandRevision).toBe(2)
      expect(read).toHaveBeenCalledTimes(1)
      const interrupted = snapshot()
      expect(interrupted.error).toBeTruthy()
      expect(interrupted).toMatchObject({
        isLoading: false,
        detail: null,
        keepNoteOnRetry: true,
      })
      const retry = Promise.withResolvers<Awaited<ReturnType<typeof getDetail>>>()
      read.mockReturnValueOnce(retry.promise)
      interrupted.refetch()
      await pane.settle()
      expect(read).toHaveBeenCalledTimes(2)
      expect(snapshot()).toMatchObject({
        isLoading: false,
        error: interrupted.error,
        retrying: true,
      })
      retry.resolve(await getDetail({ data: { inboxItemId: id } }))
      await pane.settle()
      expect(snapshot().detail?.item.commandRevision).toBe(2)
    },
  )

  it('keeps an ordinary editor paused only during a recoverable failure on this item', async () => {
    const { snapshot, read, check } = await openReview()
    read.mockRejectedValueOnce({ status: 503 })
    await pane.client.invalidateQueries({ queryKey: key })
    expect(snapshot()).toMatchObject({ detail: null, pausedReply: { item: { id } } })
    read.mockRejectedValueOnce({ status: 403 })
    await pane.client.invalidateQueries({ queryKey: key })
    expect(snapshot().pausedReply).toBeNull()
    await pane.client.invalidateQueries({ queryKey: key })
    expect(snapshot().pausedReply).toBeNull()
    check()
    expect(snapshot().pausedReply).toBeNull()
    await pane.settle()
  })

  it('does not show an earlier error during a new lookup', async () => {
    const { check, snapshot, read } = await openReview()
    read.mockRejectedValueOnce({ status: 503 })
    await pane.client.invalidateQueries({ queryKey: key })
    await pane.client.invalidateQueries({ queryKey: key })
    check()
    expect(snapshot()).toMatchObject({ isLoading: true, error: null, retrying: false })
    await pane.settle()
  })

  it('drops the note and status after a refusal even if a note commit follows', async () => {
    const { check, snapshot, read } = await openReview()
    const stop = watchInboxAccess(
      pane.client,
      inboxKeys.list(ON_SCREEN),
      undefined,
      undefined,
      id,
    )
    try {
      read.mockRejectedValueOnce({ status: 403 })
      check()
      await pane.settle()
      inboxCachePolicy.onNoteAdded(pane.client, id, 2)
      expect(snapshot()).toMatchObject({
        detail: null,
        keepNoteOnRetry: false,
        pausedReply: null,
        polledStatus: undefined,
      })
    } finally {
      stop()
    }
  })

  it('keeps an open decision while a failed notes read retries offline', async () => {
    const { snapshot } = await openReview()
    const queryKey = inboxKeys.notes(id)
    pane.client.removeQueries({ queryKey })
    await pane.client.prefetchQuery({
      queryKey,
      queryFn: () => Promise.reject(new Error('Offline')),
      retry: false,
    })
    expect(snapshot().notesRefresh).toBe('failed')
    try {
      onlineManager.setOnline(false)
      snapshot().refetch()
      await pane.settle()
      expect(pane.client.getQueryState(queryKey)?.fetchStatus).toBe('paused')
      expect(snapshot()).toMatchObject({
        keepNoteOnRetry: true,
        notesRefresh: 'reading',
        isLoading: true,
      })
    } finally {
      onlineManager.setOnline(true)
      await pane.settle()
    }
    expect(snapshot().isLoading).toBe(false)
  })

  it('offers Retry while the detail read is paused offline', async () => {
    const { check, snapshot } = await openReview()
    try {
      onlineManager.setOnline(false)
      check()
      await pane.settle()
      expect(pane.client.getQueryState(key)?.fetchStatus).toBe('paused')
      expect(snapshot().error).toBeTruthy()
      expect(snapshot().canCopyNote).toBe(true)
      expect(snapshot().isLoading).toBe(false)
    } finally {
      onlineManager.setOnline(true)
      await pane.settle()
    }
  })

  it('refreshes history and folders when the list response arrives before closure', async () => {
    const { fns, check, snapshot, read } = await openReview()
    const history = vi.spyOn(fns, 'getInboxItemHistory')
    pane.mount({
      queryKey: inboxKeys.history(id),
      queryFn: () => fns.getInboxItemHistory({ data: { inboxItemId: id } }),
    })
    const observer = createInboxItemStatusObserver()
    const observe = () => {
      if (observer.observe({ itemId: id, status: snapshot().polledStatus }))
        inboxCachePolicy.onItemFolderChanged(pane.client, id)
    }
    observe()
    const release =
      Promise.withResolvers<Awaited<ReturnType<typeof fns.getInboxItemDetail>>>()
    read.mockReturnValueOnce(release.promise)
    check()
    await pane.settle()
    expect(snapshot().detail).toBeNull()
    expect(snapshot().isLoading).toBe(true)
    expect(snapshot().polledStatus).toBe('open')
    observe()
    expect(pane.rows(ON_SCREEN).some((row) => row.id === id)).toBe(true)
    expect(history).toHaveBeenCalledTimes(1)
    const closed = createInboxContainer()
    closed.seed([{ ...pane.detail(id)!.item, status: 'closed' }])
    const after = makeInboxFns(closed)
    vi.spyOn(fns, 'getInboxItems').mockImplementation(after.getInboxItems)
    release.resolve(await after.getInboxItemDetail({ data: { inboxItemId: id } }))
    await pane.settle()
    expect(snapshot().polledStatus).toBe('closed')
    observe()
    await pane.settle()
    expect(history).toHaveBeenCalledTimes(2)
    expect(pane.rows(ON_SCREEN).some((row) => row.id === id)).toBe(false)
  })
})

describe('a note on an item, and the queues that are cached but not on screen', () => {
  it('still re-reads a queue a status command had marked stale', async () => {
    const fns = seededInboxServer()
    // The manager looked at Escalated (nothing there yet), then went back.
    await pane.cacheList(fns, ESCALATED)
    const item = await openItemX(fns)

    await item.escalate()
    await pane.settle()
    await item.addNote('Escalated: the guest asked for the owner')
    await pane.settle()

    expect(await showAgain(fns, ESCALATED)).toBe(1)
    expect(pane.rows(ESCALATED).map((row) => row.id)).toEqual(['item-x'])
  })

  it('still re-reads a stale queue whose row the note wrote', async () => {
    const fns = seededInboxServer()
    // This queue holds the item, so the note writes its row. The write must
    // not stand in for the read the assignment ordered: only the revision was
    // written, and the row would go on showing nobody assigned.
    await pane.cacheList(fns, OPEN_REVIEWS)
    const item = await openItemX(fns)

    await item.assignToColleague()
    await pane.settle()
    await item.addNote('Passed to the night manager')
    await pane.settle()

    expect(pane.rowRevision(OPEN_REVIEWS, 'item-x')).toBe(3)
    expect(await showAgain(fns, OPEN_REVIEWS)).toBe(1)
    expect(pane.rows(OPEN_REVIEWS).find((row) => row.id === 'item-x')?.assignedTo).toBe(
      COLLEAGUE,
    )
  })

  it('keeps the date of every cached list, written or not', async () => {
    const fns = seededInboxServer()
    await pane.cacheList(fns, OPEN_REVIEWS)
    await pane.cacheList(fns, CLOSED)
    const cachedAt = { withTheItem: readAt(OPEN_REVIEWS), withoutIt: readAt(CLOSED) }
    // Both reads are now older than the app keeps a read fresh.
    await vi.advanceTimersByTimeAsync(APP_STALE_TIME_MS + 1_000)
    const item = await openItemX(fns)

    await item.addNote('Called the guest back')
    await pane.settle()

    expect(pane.rowRevision(OPEN_REVIEWS, 'item-x')).toBe(2)
    expect({ withTheItem: readAt(OPEN_REVIEWS), withoutIt: readAt(CLOSED) }).toEqual(
      cachedAt,
    )
    // So each is re-read when the manager goes back to it.
    expect({
      openReviews: await showAgain(fns, OPEN_REVIEWS),
      closed: await showAgain(fns, CLOSED),
    }).toEqual({ openReviews: 1, closed: 1 })
  })
})
