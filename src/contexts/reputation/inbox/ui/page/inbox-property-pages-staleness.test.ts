// Overview and the property list name and count open Inbox work, and both keep their
// read for a minute. A command that moves such work marks them old, so going back to
// one reads it again. Neither is on screen beside the Inbox, so nothing is sent now.

import { describe, expect, it, vi } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import type { InboxItem } from '#/contexts/reputation/public-api'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { inboxCachePolicy } from './inbox-cache-policy'
import { installInboxCacheHarness } from './inbox-cache-test-harness'

const pane = installInboxCacheHarness()

const OVERVIEW = dashboardKeys.property({ propertyId: 'hotel', timeRange: 'all' })
const PROPERTY_LIST = dashboardKeys.fleet('all')
/** Names no Inbox work, so it stays as it was read. */
const RATINGS = dashboardKeys.ratingsCheckIn({ propertyId: 'hotel', period: '28d' })
const PAGES = [OVERVIEW, PROPERTY_LIST, RATINGS]

/** What one change in the Inbox leaves old, and how many reads it sends. */
async function after(change: (client: QueryClient) => unknown) {
  const read = vi.fn(async () => ({}))
  for (const queryKey of PAGES) {
    pane.mount({ queryKey, queryFn: read, staleTime: Infinity })
  }
  await pane.settle()
  read.mockClear()
  void change(pane.client)
  await pane.settle()
  return {
    old: PAGES.filter((key) => pane.client.getQueryState(key)?.isInvalidated),
    reads: read.mock.calls.length,
  }
}

const item = { id: 'item-x', sourceId: 'review-x', commandRevision: 2 } as InboxItem
const handled = { item, feedbackHandling: null } as never
const reply = { reply: null, reviewId: 'review-x' } as const

describe('Overview and the property list after work in the Inbox', () => {
  it.each<[string, (client: QueryClient) => unknown]>([
    [
      'a reply was sent',
      (qc) => inboxCachePolicy.onReplyChanged(qc, { ...reply, kind: 'state_changed' }),
    ],
    [
      'an item was closed or escalated',
      (qc) => inboxCachePolicy.onItemStatusChanged(qc, item),
    ],
    [
      'private feedback was handled',
      (qc) => inboxCachePolicy.onFeedbackHandlingChanged(qc, handled, true),
    ],
    ['several items were changed', (qc) => inboxCachePolicy.onBulkCommandSettled(qc)],
    [
      'Google confirmed a reply on the open item',
      (qc) => inboxCachePolicy.onPolledReplyChanged(qc),
    ],
    [
      'Google confirmed a reply in the list',
      (qc) => inboxCachePolicy.onListReplySettled(qc),
    ],
  ])('are old, and not read at once, when %s', async (_change, change) => {
    expect(await after(change)).toEqual({ old: [OVERVIEW, PROPERTY_LIST], reads: 0 })
  })

  it.each<[string, (client: QueryClient) => unknown]>([
    [
      'a draft was saved',
      (qc) => inboxCachePolicy.onReplyChanged(qc, { ...reply, kind: 'draft_saved' }),
    ],
    ['a note was added', (qc) => inboxCachePolicy.onNoteAdded(qc, 'item-x', 3)],
    [
      'the outcome of handled feedback was corrected',
      (qc) => inboxCachePolicy.onFeedbackHandlingChanged(qc, handled, false),
    ],
  ])('stay as read when %s', async (_change, change) => {
    expect(await after(change)).toEqual({ old: [], reads: 0 })
  })
})
