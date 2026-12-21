import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { inboxKeys } from '#/shared/queries/query-keys'
import { inboxCachePolicy } from '../../../inbox/ui/page/inbox-cache-policy'
import { editorRead, scope, savedReply, pair } from './reviewed-editor-fixtures'
import { afterDraftChange } from './reviewed-screen'
import { savedReplyFields } from '../../saved-reply.contracts'

const before = savedReply()
const after = {
  ...before,
  origin: 'local' as const,
  stateRevision: 8,
  text: 'Selected wording',
  restoreReceipt: 'rv1.reply-restore-v1.private',
  reviewed: { confirmation: 'private' },
  credential: 'private',
  measurementGenerationId: 'private',
  originWriter: { secret: 'private' },
}
const screen = editorRead(before)
const key = inboxKeys.detail('item')
const detail = {
  item: {
    sourceId: scope.reviewId,
    propertyId: scope.propertyId,
    sourceType: 'review',
    id: 'item',
  },
  reply: savedReplyFields(before),
  replyEditor: screen,
  replyInputVersion: scope.replyInputVersion,
}
function client(changes: Partial<InboxItemDetailResult> = {}) {
  const qc = new QueryClient()
  qc.setQueryData(key, { ...detail, ...changes })
  const read = () => qc.getQueryData<InboxItemDetailResult>(key)
  const change = {
    kind: 'draft_saved' as const,
    reply: after,
    reviewId: scope.reviewId,
    reviewed: { before: pair, after: afterDraftChange(screen, after) },
  }
  return { qc, change, read, notify: () => inboxCachePolicy.onReplyChanged(qc, change) }
}
describe('reviewed Inbox detail in the shared query client', () => {
  it('exposes only the exact public successor and marks its next action for verification', () => {
    const t = client()
    t.notify()
    expect(t.read()?.reply).toEqual(savedReplyFields(after))
    expect(t.read()?.replyEditor).toMatchObject({
      expectedReply: { id: pair.id, stateRevision: 8 },
      action: { decision: { kind: 'blocked' }, origin: 'local' },
    })
    expect(t.qc.getQueryState(key)?.isInvalidated).toBe(true)
    expect(JSON.stringify(t.qc.getQueriesData({}))).not.toContain('private')
    expect(t.qc.getMutationCache().getAll()).toEqual([])
  })
  it.each([
    { replyInputVersion: 'a9fd14b0-6a1a-4af6-8537-5f0174f997ec' },
    { reply: savedReply({ stateRevision: 9 }) },
    { replyEditor: editorRead(before, { voiceVersion: '5'.repeat(64) }) },
    { replyEditor: editorRead(null) },
    { reply: null },
  ])('refuses to patch another base even on the same review %o', (change) => {
    const t = client(change)
    const seen = t.read()
    t.notify()
    expect(t.read()).toBe(seen)
    expect(t.qc.getQueryState(key)?.isInvalidated).toBe(true)
  })
  it('does not patch a draft with an inconsistent successor or another property', () => {
    const t = client()
    const seen = t.read()
    inboxCachePolicy.onReplyChanged(t.qc, {
      ...t.change,
      reply: { ...after, stateRevision: 10 },
    })
    expect(t.read()).toBe(seen)
    inboxCachePolicy.onReplyChanged(t.qc, {
      ...t.change,
      reviewed: {
        ...t.change.reviewed,
        after: { ...t.change.reviewed.after, propertyId: 'other' },
      },
    })
    expect(t.read()).toBe(seen)
  })
})
