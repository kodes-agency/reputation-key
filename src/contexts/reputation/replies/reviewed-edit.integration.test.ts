import { setup, type Case } from './draft-delivery.test-fixtures'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, it, describe, expect } from 'vitest'
import { replies } from '#/shared/db/schema/review.schema'
import { replyVoiceDetails } from '#/shared/db/schema/reply-scenario-voice.schema'
import { replyFromRow } from './reply-mapper.server'
import { publicationFixture } from './reviewed-publication.test-fixtures'
import { reviewedRemovals, type CommitReplyEdit } from './reviewed-reply.contracts'
import type { Reply } from '../domain/review-types'

describe('a manager reviews each retained attachment on a published reply', () => {
  let f: Case
  let p: Awaited<ReturnType<typeof publicationFixture>>
  let uuid: string
  beforeEach(async () => {
    f = await setup()
    uuid = f.base.replyInputVersion
    p = await publicationFixture(f.db, f.ctx, f.property, f.review, f)
  })
  afterEach(async () => {
    await f?.rollBack()
  })
  async function signed() {
    const signer = await f.setSigner()
    const { accept } = await f.preview({ target: { kind: 'explicit', tag: 'en-Latn' } })
    const saved = await f.perform(accept)
    await f.perform(
      f.manual(
        'We enjoyed your visit.\n\n' + saved.reply.text,
        saved.expectedReply,
        'en-Latn',
      ),
    )
    const draft = replyFromRow((await f.read())!)
    const retire = () =>
      f.db
        .update(replyVoiceDetails)
        .set({ revision: 2 })
        .where(eq(replyVoiceDetails.id, signer))
    return { draft, retire, signer }
  }
  function screen(reply: Reply) {
    return {
      reviewId: f.review,
      expectedInputVersion: uuid,
      expectedReply: { id: reply.id, stateRevision: reply.stateRevision },
      observedCycle: reply.publicationCycle,
    }
  }
  async function published() {
    const { draft, retire, signer } = await signed()
    // Legacy publication with no earlier authority. This explicit edit has
    // to earn its own reviewed input. The older live text remains visible.
    const [before] = await f.db
      .update(replies)
      .set({ status: 'published', publishedAt: f.clock() })
      .where(eq(replies.id, draft.id))
      .returning()
    const prior = replyFromRow(before!)
    const preview = async (text: string) => {
      const action = { ...screen(prior), kind: 'preview_edit' as const, text }
      const { preview } = await f.a.inspectPublishedEdit(action, f.ctx)
      if (preview.status !== 'ready')
        throw Error('Missing published comparison: ' + preview.reason)
      const commit: CommitReplyEdit = {
        ...action,
        kind: 'edit_text',
        removals: reviewedRemovals(preview.groups),
        reviewedResult: preview.resultText,
      }
      return { preview, commit }
    }
    return { prior, retire, signer, preview }
  }
  it.each(['pending', 'failed'] as const)(
    'checks a retired signer on %s and keeps all earlier evidence',
    async (stage) => {
      const { draft, retire, signer } = await signed()
      const pending = (await p.submit(draft, uuid))!
      const held =
        stage === 'pending'
          ? pending
          : (await p.fail((await p.claim((await p.approve(pending, uuid))!))!))!
      const attempts = await p.attempts()
      const shown = screen(held)
      expect(await f.a.action(shown, f.ctx)).toMatchObject({
        decision: { kind: stage === 'pending' ? 'approve' : 'retry' },
      })
      await retire()
      const detail = await f.b.action(shown, f.ctx)
      expect(detail).toMatchObject({
        decision: { kind: 'return', cause: 'policy', reasons: ['details'] },
        warnings: [{ parts: [{ kind: 'signer' }] }],
      })
      expect(JSON.stringify(detail)).not.toContain(signer)
      expect(await (stage === 'pending' ? p.approve : p.retry)(held, uuid)).toBeNull()
      await f.a.command({ ...shown, kind: 'return_for_review' }, f.ctx)
      expect(await p.attempts()).toEqual(attempts)
      const row = (await f.read())!
      expect(row).toMatchObject({
        text: draft.text,
        replyLanguageTag: 'en-Latn',
        status: 'draft',
        detailBlocks: [{ state: 'needs_review' }],
      })
      expect(await p.submit(replyFromRow(row), uuid)).toBeNull()
      const repair = {
        ...f.base,
        expectedReply: screen(replyFromRow(row)).expectedReply,
        decisions: [
          { blockId: detail.warnings[0]!.blockIds[0]!, action: 'remove' as const },
        ],
      }
      const result = await f.b.command(
        { ...repair, kind: 'preview_detail_change' },
        f.ctx,
      )
      if (result.status !== 'detail_preview') throw Error('Missing draft comparison')
      await f.perform({
        ...repair,
        kind: 'resolve_detail_change',
        reviewedResult: result.resultText,
        outcome: result.outcome,
        requestKey: crypto.randomUUID(),
      })
      const after = replyFromRow((await f.read())!)
      expect(after.text).not.toContain('Maya')
      expect(await p.approve((await p.submit(after, uuid))!, uuid)).toMatchObject({
        status: 'approved',
        publicationCycle: held.publicationCycle + 1,
      })
    },
  )
  it('rechecks every action and preserves a simultaneous body correction before the only new cycle', async () => {
    const { prior, preview, retire } = await published()
    await retire()
    const text = prior.text
      .replace('We enjoyed', 'We appreciated')
      .replace(', General Manager', '')
    const { commit } = await preview(text)
    expect(commit.removals).toMatchObject([{ action: 'remove' }])
    expect(commit.reviewedResult).toContain('We appreciated')
    expect(commit.reviewedResult).not.toContain('Maya')
    for (const patch of [
      { removals: [] },
      { reviewedResult: text },
      { observedCycle: 1 },
    ]) {
      await expect(p.edit(prior, { ...commit, ...patch })).rejects.toMatchObject({
        code: 'invalid_transition',
      })
    }
    expect(await p.cycles()).toHaveLength(0)
    expect(await f.read()).toMatchObject({ status: 'published', text: prior.text })
    expect(await p.edit(prior, commit)).toMatchObject({
      status: 'approved',
      text: commit.reviewedResult,
    })
    expect(await p.edit(prior, commit)).toBeNull()
    expect(await f.read()).toMatchObject({ detailBlocks: null, originKind: 'manual' })
    expect(await p.cycles()).toMatchObject([
      { reviewedInputVersion: uuid, publicationCycle: 1 },
    ])
  })
  it('takes an explicit acknowledgement of complete absence, but never republishes an unchanged comparison', async () => {
    const { prior, preview } = await published()
    expect(await p.edit(prior, (await preview(prior.text)).commit)).toEqual(prior)
    expect(await p.cycles()).toHaveLength(0)
    const edited = prior.text.replace('Maya, General Manager', '')
    const { commit } = await preview(edited)
    expect(commit.removals).toMatchObject([{ action: 'confirm_absent' }])
    expect(await p.edit(prior, commit)).toMatchObject({ text: commit.reviewedResult })
    expect(commit.reviewedResult).toBe(edited.trim())
  })
  it('compares the same surviving signer at confirmation', async () => {
    const { prior, preview, retire } = await published()
    const { commit } = await preview(prior.text.replace('enjoyed', 'appreciated'))
    expect(commit.removals).toEqual([])
    await retire()
    await expect(p.edit(prior, commit)).rejects.toMatchObject({
      code: 'invalid_transition',
    })
    expect(await p.cycles()).toHaveLength(0)
  })
  it.each(['signer', 'review'] as const)(
    'cancels the confirmed edit when the %s changes before claim',
    async (reason) => {
      const { prior, preview, retire } = await published()
      const { commit } = await preview(prior.text.replace('enjoyed', 'appreciated'))
      const approved = (await p.edit(prior, commit))!
      if (reason === 'signer') await retire()
      else await f.source({ rating: 3 })
      expect(await p.claim(approved)).toBeNull()
      expect(await p.attempts()).toHaveLength(0)
      const row = await f.read()
      expect(row).toMatchObject({
        status: 'draft',
        text: commit.reviewedResult,
        publicationState: 'cancelled',
        replyLanguageTag: 'en-Latn',
      })
      expect(row?.detailBlocks).toMatchObject([
        { state: reason === 'signer' ? 'needs_review' : 'attached' },
      ])
    },
  )
})
