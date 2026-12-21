import { setup, type Case } from './draft-delivery.test-fixtures'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { replies, reviews } from '#/shared/db/schema/review.schema'
import { replyVoiceDetails } from '#/shared/db/schema/reply-scenario-voice.schema'
import { userId } from '#/shared/domain/ids'

describe('delivery and the saved revision on two web replicas', () => {
  let f: Case
  beforeEach(async () => {
    f = await setup()
  })
  afterEach(async () => {
    await f?.rollBack()
  })
  it('projects only the current public fields into the Inbox cache', async () => {
    const first = await f.perform(f.manual('My earlier wording', null, 'en-Latn'))
    const saved = await f.perform(
      (await f.preview({ expectedReply: first.expectedReply })).accept,
    )
    const { savedReplyFields } = await import('./saved-reply.contracts')
    const view = savedReplyFields({ ...saved.reply })
    expect(view).toMatchObject({
      id: first.reply.id,
      reviewId: f.base.reviewId,
      organizationId: f.ctx.organizationId,
      source: 'internal',
      createdBy: f.ctx.userId,
      publicationCycle: 0,
      text: saved.reply.text,
      stateRevision: 2,
    })
    for (const field of [
      'warnings',
      'restoreReceipt',
      'origin',
      'measurementGenerationId',
      'acknowledgement',
      'voiceChoices',
      'templateRef',
      'originSelectionId',
      'detailBlocks',
      'originWriter',
    ])
      expect(view).not.toHaveProperty(field)
    expect(saved.restoreReceipt).toBeTruthy()
  })
  it.each([null, 'Great haircut!'])(
    'accepts an automatic preview of %s just once while its original grant survives',
    async (text) => {
      const base = await f.source({ text })
      const prepared = { ...f.initialRequest, ...base, preparation: 'automatic' as const }
      expect(await f.a.localPreview(prepared, f.ctx)).toMatchObject({
        status: 'unavailable',
      })
      const { p, accept } = await f.preview({
        ...prepared,
        originalGrant: f.initial,
        expectedVersions: await f.versions(base),
      })
      expect(p).toMatchObject({
        languageTag: 'es-Latn',
        guestLanguage: null,
        reason: text ? 'short_phrase' : 'rating',
      })
      expect(await f.read()).toBeUndefined()
      expect(await f.orders()).toEqual([])
      expect(JSON.stringify(p)).not.toContain(f.initial.authorizationLineageId)
      await expect(
        f.b.command({ ...accept, ...base }, { ...f.ctx, userId: userId(randomUUID()) }),
      ).rejects.toMatchObject({ _tag: 'ReviewError' })
      const right = { ...accept, ...base }
      for (const revoked of [
        null,
        { ...f.initial, replyDraftingEpoch: 2 },
        { ...f.initial, authorizationLineageId: randomUUID() },
      ]) {
        f.grant.mockResolvedValueOnce(revoked)
        await expect(f.perform(right)).rejects.toMatchObject({ _tag: 'ReviewError' })
        expect(await f.read()).toBeUndefined()
      }
      const saved = await f.perform(right)
      expect(saved.reply).toMatchObject({
        origin: 'local',
        aiGenerated: false,
        text: p.text,
        replyLanguageTag: 'es-Latn',
        stateRevision: 1,
      })
      expect(saved.predecessor).toBe('absent')
      const row = await f.read()
      const after = await f.orders()
      expect(await f.selections()).toHaveLength(1)
      expect(JSON.stringify(await f.selections())).not.toMatch(
        /authorizationLineage|replyDrafting|preparation|classifier|operationId/u,
      )
      f.grant.mockResolvedValue(null)
      expect(await f.perform(right)).toEqual(saved)
      expect(await f.read()).toEqual(row)
      expect(await f.orders()).toEqual(after)
      await f.perform({ ...f.manual('My own answer', saved.expectedReply), ...base })
      await expect(f.perform(right)).rejects.toMatchObject({ _tag: 'ReviewError' })
      expect(await f.selections()).toEqual([])
    },
  )
  it('refuses tampering, withdrawal of manager authority, stale or expired source, and a replay after deletion', async () => {
    const { accept } = await f.preview()
    for (const mutant of [
      { ...accept, text: accept.text + '!' },
      { ...accept, credential: accept.credential + 'x' },
      { ...accept, requestKey: randomUUID() },
      { ...accept, preparation: 'explicit' },
    ]) {
      await expect(f.perform(mutant)).rejects.toMatchObject({ _tag: 'ReviewError' })
    }
    f.authority.authorize.mockResolvedValueOnce(false)
    await expect(f.perform(accept)).rejects.toMatchObject({ code: 'forbidden' })
    f.clock.mockReturnValue(new Date(f.now + 600_001))
    await expect(f.perform(accept)).rejects.toMatchObject({ _tag: 'ReviewError' })
    f.clock.mockReturnValue(new Date(f.now))
    expect(await f.read()).toBeUndefined()
    const saved = await f.perform(accept)
    await f.db.delete(replies).where(eq(replies.id, saved.reply.id))
    await expect(f.perform(accept)).rejects.toMatchObject({ _tag: 'ReviewError' })
    const second = await f.preview()
    await f.source({ reviewerName: 'Another guest' })
    await expect(f.perform(second.accept)).rejects.toMatchObject({ _tag: 'ReviewError' })
    expect(await f.read()).toBeUndefined()
  })
  it.each([null, 'bg-Cyrl'])(
    'restores a saved manual predecessor with %s exactly, without any AI authority',
    async (priorTag) => {
      f.grant.mockResolvedValue(null)
      const before = await f.perform(f.manual('My earlier wording', null, priorTag))
      const { accept } = await f.preview({ expectedReply: before.expectedReply })
      const saved = await f.perform(accept)
      expect(saved.predecessor).toBe('saved')
      expect(saved.restoreReceipt).toBeTruthy()
      expect(saved.restoreReceipt).not.toContain('earlier')
      const restore = {
        ...f.base,
        kind: 'restore',
        text: before.reply.text,
        expectedReply: saved.expectedReply,
        receipt: saved.restoreReceipt!,
      } as const
      await expect(f.perform({ ...restore, text: 'Other words' })).rejects.toMatchObject({
        _tag: 'ReviewError',
      })
      const restored = await f.perform(restore)
      expect(restored.reply).toMatchObject({
        text: before.reply.text,
        origin: 'manual',
        stateRevision: 3,
        replyLanguageTag: priorTag,
      })
      expect(await f.selections()).toEqual([])
      expect(f.grant).not.toHaveBeenCalled()
      expect((await f.read())?.replyLanguageTag).toBe(priorTag)
      await expect(f.perform(restore)).rejects.toMatchObject({ _tag: 'ReviewError' })
    },
  )
  it('replays a lost acceptance, retains a same-word selection through rejection and restores it under a new ID', async () => {
    const one = await f.perform((await f.preview()).accept)
    const first = await f.read()
    const same = await f.perform(
      f.manual(' ' + one.reply.text + ' ', one.expectedReply, 'es-Latn'),
    )
    expect(same.reply.stateRevision).toBe(1)
    expect((await f.read())?.originSelectionId).toBe(first?.originSelectionId)
    await expect(
      f.perform(f.manual(one.reply.text, one.expectedReply, 'bg-Cyrl')),
    ).rejects.toMatchObject({ _tag: 'ReviewError' })
    const [rejected] = await f.db
      .update(replies)
      .set({
        status: 'rejected',
        rejectedBy: f.actor,
        rejectionReason: 'Make it shorter',
      })
      .where(eq(replies.reviewId, f.review))
      .returning()
    const reopened = await f.perform(
      f.manual(
        one.reply.text,
        { id: one.reply.id, stateRevision: rejected!.stateRevision },
        'es-Latn',
      ),
    )
    expect(reopened.reply).toMatchObject({
      stateRevision: 3,
      status: 'draft',
      origin: 'local',
    })
    const { accept } = await f.preview({
      expectedReply: reopened.expectedReply,
      requestKey: randomUUID(),
    })
    const second = await f.perform(accept)
    expect(second.reply.stateRevision).toBe(4)
    const retry = await f.perform(accept)
    expect(retry.expectedReply).toEqual(second.expectedReply)
    expect(retry.restoreReceipt).toBeTruthy()
    const restored = await f.perform({
      ...f.base,
      kind: 'restore',
      text: one.reply.text,
      expectedReply: retry.expectedReply,
      receipt: retry.restoreReceipt!,
    })
    expect(restored.reply).toMatchObject({
      stateRevision: 5,
      origin: 'local',
      replyLanguageTag: 'es-Latn',
    })
    expect((await f.read())?.originSelectionId).not.toBe(first?.originSelectionId)
    expect(await f.selections()).toHaveLength(1)
  })
  it('cannot issue an already expired preview from a slow web clock', async () => {
    f.clock.mockReturnValue(new Date(f.now - 601000))
    expect(await f.a.localPreview(f.initialRequest, f.ctx)).toMatchObject({
      status: 'unavailable',
    })
    expect(await f.read()).toBeUndefined()
    expect(await f.orders()).toEqual([])
  })

  it('checks a local fallback decision, withdrawal and expiry on both web processes', async () => {
    const base = await f.source({
      text: 'I loved the room but my bank shows two separate charges.',
      languageCode: 'en-US',
    })
    const proof = {
      operationId: randomUUID(),
      decisionId: randomUUID(),
      failedOperationId: randomUUID(),
      deadline: f.now + 60000,
    }
    const fallback = {
      scenario: 'money',
      topic: null,
      languageTag: 'en-Latn-US',
      proof,
    } as const
    const original = {
      ...f.initialRequest,
      ...base,
      target: { kind: 'review_language' },
      fallback,
      originalGrant: f.initial,
      expectedVersions: await f.versions(base),
    } as const
    const offer = await f.checkOffer(original, f.ctx)
    if (!offer) throw Error('Expected the checked offer')
    for (const offered of [undefined, 'a'.repeat(64)]) {
      expect(
        await f.a.localPreview({ ...original, offer: offered }, f.ctx),
      ).toMatchObject({ status: 'unavailable' })
    }
    const { accept, p } = await f.preview({ ...original, offer })
    const request = { ...accept, ...base }
    expect(p).toMatchObject({
      scenario: 'money',
      reason: 'explicit_template',
      languageTag: 'en-Latn-US',
    })
    for (const spy of [f.classifier, f.clear]) {
      spy.mockResolvedValueOnce(false)
      await expect(f.perform(request)).rejects.toMatchObject({ _tag: 'ReviewError' })
    }
    f.grant.mockResolvedValueOnce(null)
    await expect(f.perform(request)).rejects.toMatchObject({ _tag: 'ReviewError' })
    f.clock.mockReturnValue(new Date(proof.deadline))
    await expect(f.perform(request)).rejects.toMatchObject({ _tag: 'ReviewError' })
    f.clock.mockReturnValue(new Date(f.now))
    await f.perform(request)
    expect(JSON.stringify(await f.selections())).not.toContain(proof.operationId)
  })
  it('does not silently detach a signer through an ordinary edit or restore obsolete contacts', async () => {
    const id = await f.setSigner()
    const { accept } = await f.preview({ target: { kind: 'explicit', tag: 'en-Latn' } })
    const first = await f.perform(accept)
    expect(first.reply.text).toContain('Maya, General Manager')
    expect(JSON.stringify(first)).not.toContain(id)
    const edit = await f.perform(
      f.manual(
        first.reply.text.replace(', General Manager', ''),
        first.expectedReply,
        'en-Latn',
      ),
    )
    expect(edit.reply.origin).toBe('manual')
    expect(edit.reply.warnings).toHaveLength(1)
    expect(await f.selections()).toEqual([])
    await f.db
      .update(replyVoiceDetails)
      .set({ revision: 2 })
      .where(eq(replyVoiceDetails.id, id))
    await expect(
      f.perform({
        ...f.base,
        kind: 'restore',
        text: first.reply.text,
        receipt: edit.restoreReceipt!,
        expectedReply: edit.expectedReply,
      }),
    ).rejects.toMatchObject({ _tag: 'ReviewError' })
    const raw = await f.read()
    expect(raw?.detailBlocks).toMatchObject([
      { state: 'needs_review', attachedLanguageTag: 'en-Latn' },
    ])
    const [review] = await f.db.select().from(reviews).where(eq(reviews.id, f.review))
    expect(review?.replyStateRevision).toBe(2)
  })
  it('rechecks the exact repair preview, rejects arbitrary prose and stale replays', async () => {
    await f.setSigner()
    const first = await f.perform(
      (await f.preview({ target: { kind: 'explicit', tag: 'en-Latn' } })).accept,
    )
    const edited = await f.perform(
      f.manual(
        first.reply.text.replace(', General Manager', ''),
        first.expectedReply,
        'en-Latn',
      ),
    )
    const block = edited.reply.warnings[0]!.parts[0]!
    const action = {
      ...f.base,
      expectedReply: edited.expectedReply,
      decisions: [{ blockId: block.blockId, action: 'reapply' as const }],
    }
    const comparison = await f.b.command(
      { ...action, kind: 'preview_detail_change' },
      f.ctx,
    )
    if (comparison.status !== 'detail_preview') throw Error('missing comparison')
    expect(comparison.resultText).toBe(first.reply.text)
    expect((await f.read())?.stateRevision).toBe(2)
    const commit = {
      ...action,
      kind: 'resolve_detail_change',
      reviewedResult: comparison.resultText,
      requestKey: randomUUID(),
      outcome: 'text',
    } as const
    await expect(
      f.perform({ ...commit, reviewedResult: 'Other wording' }),
    ).rejects.toMatchObject({ _tag: 'ReviewError' })
    const fixed = await f.perform(commit)
    expect(fixed.reply).toMatchObject({
      text: first.reply.text,
      origin: 'manual',
      stateRevision: 3,
      warnings: [],
    })
    expect((await f.read())?.detailBlocks).toMatchObject([
      { state: 'attached', id: expect.not.stringMatching(block.blockId) },
    ])
    await expect(f.perform(commit)).rejects.toMatchObject({ _tag: 'ReviewError' })
  })

  it('keeps an absent warning through no-ops until the manager confirms removal', async () => {
    await f.setSigner()
    const first = await f.perform(
      (await f.preview({ target: { kind: 'explicit', tag: 'en-Latn' } })).accept,
    )
    const wording = first.reply.text.replace('Maya, General Manager', '').trim()
    const edited = await f.perform(f.manual(wording, first.expectedReply, 'en-Latn'))
    const same = await f.perform(f.manual(wording, edited.expectedReply, 'en-Latn'))
    const warning = same.reply.warnings[0]!.parts[0]!
    expect(warning).toMatchObject({ absent: true, actions: ['remove'] })
    const fixed = await f.perform({
      ...f.base,
      kind: 'resolve_detail_change',
      reviewedResult: wording,
      outcome: 'text',
      requestKey: randomUUID(),
      expectedReply: same.expectedReply,
      decisions: [{ blockId: warning.blockId, action: 'remove' }],
    })
    expect(fixed.reply).toMatchObject({ text: wording, stateRevision: 3, warnings: [] })
  })

  it.each(['removed', 'cleared'] as const)(
    'compares the exact empty outcome before a draft is %s',
    async (outcome) => {
      const saved = await f.perform(f.manual('Maya', null, 'en-Latn'))
      const blockId = randomUUID()
      const [flagged] = await f.db
        .update(replies)
        .set({
          publicationState: outcome === 'cleared' ? 'cancelled' : null,
          publicationCycle: outcome === 'cleared' ? 1 : 0,
          detailBlocks: [
            {
              id: blockId,
              kind: 'signer',
              source: null,
              attachedLanguageTag: 'en-Latn',
              state: 'needs_review',
              ambiguous: false,
              ranges: [{ start: 0, end: 4 }],
            },
          ],
        })
        .where(eq(replies.id, saved.reply.id))
        .returning()
      const details = {
        ...f.base,
        expectedReply: { id: saved.reply.id, stateRevision: flagged!.stateRevision },
        decisions: [{ blockId, action: 'remove' as const }],
      }
      const compare = await f.b.command(
        { ...details, kind: 'preview_detail_change' },
        f.ctx,
      )
      expect(compare).toMatchObject({ status: 'detail_preview', resultText: '', outcome })
      await expect(f.perform(f.manual(' ', details.expectedReply))).rejects.toMatchObject(
        { _tag: 'ReviewError' },
      )
      const command = {
        ...details,
        kind: 'resolve_detail_change',
        outcome,
        reviewedResult: '',
        requestKey: randomUUID(),
      } as const
      await expect(
        f.b.command(
          { ...command, outcome: outcome === 'cleared' ? 'removed' : 'cleared' },
          f.ctx,
        ),
      ).rejects.toMatchObject({ _tag: 'ReviewError' })
      const done = await f.b.command(command, f.ctx)
      expect(done.status).toBe(outcome)
      await expect(f.b.command(command, f.ctx)).rejects.toMatchObject({
        _tag: 'ReviewError',
      })
      if (done.status === 'cleared') {
        const empty = { id: saved.reply.id, stateRevision: done.reply.stateRevision }
        expect(await f.read()).toMatchObject({
          ...empty,
          text: '',
          replyLanguageTag: null,
          publicationCycle: 1,
          publicationState: 'cancelled',
          detailBlocks: null,
        })
        const replacement = await f.perform(f.manual('A new draft', empty))
        const restoration = await f.perform({
          ...f.base,
          kind: 'restore',
          receipt: replacement.restoreReceipt!,
          text: '',
          expectedReply: replacement.expectedReply,
        })
        expect(restoration.reply).toMatchObject({
          id: empty.id,
          text: '',
          stateRevision: empty.stateRevision + 2,
          publicationCycle: 1,
          publicationState: 'cancelled',
        })
      } else expect(await f.read()).toBeUndefined()
    },
  )

  it('never sends a translation alone or a mismatched review down a local route', async () => {
    const request = {
      ...f.initialRequest,
      ...(await f.source({ translatedText: 'Great haircut!' })),
    }
    expect(await f.a.localPreview(request, f.ctx)).toMatchObject({
      status: 'unavailable',
    })
    await expect(f.perform(f.manual('Stale editor'))).rejects.toMatchObject({
      _tag: 'ReviewError',
    })
    expect(await f.read()).toBeUndefined()
    const [count] = (
      await f.db.execute(
        sql`SELECT count(*)::int AS n FROM ai_operations WHERE organization_id=${f.org}`,
      )
    ).rows
    expect(count?.n).toBe(0)
  })
})
