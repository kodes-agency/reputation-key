import { replyId } from '#/shared/domain/ids'
import { describe, expect, it, vi } from 'vitest'
import { editorRead, savedReply, scope, pair } from './reviewed-editor-fixtures'
import { changeReviewedThread } from './reviewed-thread-changes'
import type { ReviewedEditorActions } from './reviewed-editor-actions'
import type { ReviewedAction } from '../../reviewed-reply.contracts'
import type { SavedReply } from '../../saved-reply.contracts'
import { sameAction } from './reviewed-screen'

function held(reply: SavedReply, decision: ReviewedAction['decision']) {
  const read = editorRead(reply)
  const screen = { ...read, action: { ...read.action!, decision } }
  const send = vi.fn<ReviewedEditorActions['send']>()
  const acknowledge = vi.fn<ReviewedEditorActions['acknowledge']>()
  const change = (kind: 'reopen' | 'return', invalidated = false) =>
    changeReviewedThread({ send, acknowledge }, screen, reply, invalidated, kind)
  return { change, send, acknowledge, screen }
}

describe('Reviewed thread changes', () => {
  it('reopens the exact words without silently adopting new text or language', async () => {
    const reply = savedReply({ status: 'rejected', origin: 'local' })
    const t = held(reply, { kind: 'blocked' })
    const next = { ...reply, status: 'draft' as const, stateRevision: 8 }
    t.send.mockResolvedValue({
      status: 'saved',
      reply: next,
      predecessor: 'unchanged',
      restoreReceipt: null,
    })
    await t.change('reopen')
    expect(t.send).toHaveBeenCalledWith({
      ...scope,
      kind: 'text',
      text: reply.text,
      expectedReply: pair,
      replyLanguageTag: reply.replyLanguageTag,
    })
    expect(t.acknowledge).toHaveBeenCalledWith(t.screen, next, true)
  })
  it.each([
    { origin: 'manual' as const },
    { text: 'other' },
    { stateRevision: 7 },
    { id: replyId('0206df31-fbd4-455f-874d-a7e4f3068ad4') },
    { replyLanguageTag: null },
  ])('keeps the rejection after a mismatched acknowledgement %o', async (change) => {
    const reply = savedReply({ status: 'rejected', origin: 'local' })
    const t = held(reply, { kind: 'blocked' })
    t.send.mockResolvedValue({
      status: 'saved',
      reply: savedReply({ stateRevision: 8, origin: 'local', ...change }),
      predecessor: 'unchanged',
      restoreReceipt: null,
    })
    await expect(t.change('reopen')).rejects.toThrow(/Review the latest saved reply/)
    expect(t.acknowledge).not.toHaveBeenCalled()
  })
  it('returns a failed publication with the cycle the manager reviewed', async () => {
    const reply = savedReply({
      status: 'publish_failed',
      publicationCycle: 3,
      publicationState: 'terminal',
    })
    const t = held(reply, { kind: 'return', cause: 'policy', reasons: ['content'] })
    const next = savedReply({
      stateRevision: 8,
      publicationCycle: 3,
      publicationState: 'cancelled',
    })
    t.send.mockResolvedValue({ status: 'returned', reply: next, withdrawn: false })
    await t.change('return')
    expect(t.send).toHaveBeenCalledWith({
      kind: 'return_for_review',
      reviewId: scope.reviewId,
      expectedReply: pair,
      expectedInputVersion: scope.replyInputVersion,
      observedCycle: 3,
    })
    expect(t.acknowledge).toHaveBeenCalledWith(t.screen, next, true)
  })
  it('accepts removal only for a withdrawal before the first publication', async () => {
    const t = held(
      savedReply({ status: 'pending_approval', origin: 'provider', aiGenerated: true }),
      { kind: 'return', cause: 'ai_draft_withdrawn', reasons: ['writer'] },
    )
    t.send.mockResolvedValueOnce({
      status: 'returned',
      reply: savedReply(),
      withdrawn: true,
    })
    await expect(t.change('return')).rejects.toThrow(/Review the latest saved reply/)
    expect(t.acknowledge).not.toHaveBeenCalled()
    t.send.mockResolvedValueOnce({ status: 'returned', reply: null, withdrawn: true })
    await t.change('return')
    expect(t.acknowledge).toHaveBeenCalledWith(t.screen, null, true)
  })
  it('does not send stale, unavailable or uncertain actions', async () => {
    const t = held(savedReply({ status: 'pending_approval' }), {
      kind: 'return',
      cause: 'policy',
      reasons: ['missing'],
    })
    await expect(t.change('return', true)).rejects.toThrow(
      /Review the latest saved reply/,
    )
    await expect(t.change('reopen')).rejects.toThrow(/Review the latest saved reply/)
    expect(t.send).not.toHaveBeenCalled()
    const other = held(savedReply({ status: 'pending_approval' }), { kind: 'check' })
    await expect(other.change('return')).rejects.toThrow(/Review the latest saved reply/)
    expect(other.send).not.toHaveBeenCalled()
    expect(
      sameAction(t.screen.action, {
        ...t.screen.action,
        decision: { kind: 'return', cause: 'ai_draft_withdrawn', reasons: ['writer'] },
      }),
    ).toBe(false)
  })
})
