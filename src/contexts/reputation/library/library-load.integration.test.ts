import { randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { it, expect, vi, describe, afterEach, beforeEach } from 'vitest'
import '#/shared/auth/permissions'
import {
  properties,
  replies,
  replyLocalSelections,
  replyLibraryRotation,
  reviewSourceContents as contents,
} from '#/shared/db/schema'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { installAiOperationFixture } from '#/shared/db/testing/ai-operation-fixture'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import { testReviewRepository } from '../reviews/review-stores.test-fixtures'
import { createDraftDelivery } from '../replies/draft-delivery.server'
import { createReplyLibraryRepository } from './reply-library-repository.server'
import {
  listReplyTemplates,
  previewReplyTemplate,
  loadReplyTemplate,
} from './layered-reply-template-operations.server'
import { createLibraryLoad } from './library-load.server'
import type { ReplyLibraryRef } from './contracts'

async function setup() {
  const held = await holdTransaction()
  const { db } = held
  try {
    const org = organizationId(randomUUID()),
      property = propertyId(randomUUID()),
      user = userId(randomUUID())
    const ctx = { organizationId: org, userId: user, role: 'AccountAdmin' } as const
    const now = new Date()
    const clock = () => now
    const fixture = await installAiOperationFixture({
      db,
      organizationId: org,
      propertyId: property,
      actorUserId: user,
      now,
    })
    const review = reviewId(await fixture.seedReview())
    await db
      .update(properties)
      .set({ defaultReplyLanguage: 'en-Latn' })
      .where(eq(properties.id, property))
    async function setSource(
      text: string | null,
      rating: number,
      translatedText: string | null = null,
    ) {
      const [source] = await db
        .update(contents)
        .set({ rating, text, translatedText, languageCode: null })
        .where(eq(contents.reviewId, review))
        .returning()
      return {
        reviewId: review,
        propertyId: property,
        replyInputVersion: source!.replyInputVersion!,
        expectedReply: null,
      }
    }
    const base = await setSource(
      'A lovely room but the parking fee was charged twice.',
      5,
    )
    const credentials = createReplyWebCredentials({
      hmacKeys: 'k1:' + randomBytes(32).toString('hex'),
      sealKeys: 's1:' + randomBytes(32).toString('hex'),
      now: clock,
    })
    const authority = {
      appliesTo: (scope: { organizationId: string; propertyId: string }) =>
        scope.organizationId === ctx.organizationId && scope.propertyId === property,
      authorize: vi.fn(async () => true),
      readBrand: async () => null,
      confirmationKey: randomBytes(32),
    }
    const service = {
      db,
      clock,
      idGen: randomUUID,
      credentials,
      authority,
      appliesTo: authority.appliesTo,
    }
    const repo = createReplyLibraryRepository(db, clock, authority)
    const draftReply = vi.fn(async () => {
      throw Error('legacy draft path')
    })
    const deps = {
      repository: repo,
      clock,
      reviewRepo: testReviewRepository(db),
      confirmationKey: authority.confirmationKey,
      staffPublicApi: {
        getAccessiblePropertyIds: vi.fn(async () => [property]),
        getAssignedPortals: vi.fn(async () => []),
      } as StaffPublicApi,
      draftReply,
      resolveReplyLanguage: vi.fn(async () => ({
        status: 'policy_unavailable' as const,
      })),
      libraryDelivery: createLibraryLoad(service),
    }
    const list = listReplyTemplates(deps),
      preview = previewReplyTemplate(deps),
      load = loadReplyTemplate(deps)
    const targetLanguage = { kind: 'property_default' } as const
    const request = {
      reviewId: review,
      targetLanguage,
      replyInputVersion: base.replyInputVersion,
    }
    const api = createDraftDelivery(service)
    const saveText = async (
      text: string,
      expectedReply: { id: string; stateRevision: number } | null = null,
      replyLanguageTag: string | null = null,
    ) => {
      const ack = await api.command(
        { ...base, kind: 'text', text, replyLanguageTag, expectedReply },
        ctx,
      )
      if (ack.status !== 'saved') throw Error('missing save')
      return { id: ack.reply.id, stateRevision: ack.reply.stateRevision }
    }
    const current = async () =>
      (await db.select().from(replies).where(eq(replies.reviewId, review)))[0]
    const choices = () =>
      db
        .select()
        .from(replyLocalSelections)
        .where(eq(replyLocalSelections.reviewId, review))
    const order = () =>
      db
        .select()
        .from(replyLibraryRotation)
        .where(eq(replyLibraryRotation.propertyId, property))
    const pick = async (
      ref: ReplyLibraryRef,
      expectedReply: { id: string; stateRevision: number } | null = null,
      replyInputVersion = base.replyInputVersion,
    ) => {
      const source = { ...request, replyInputVersion }
      const info = await list(source, ctx)
      const common = {
        ...source,
        expectedReply,
        ref,
        ...(ref === 'builtin:RO3' ? { excludeWordingKeys: ['2', '3'] } : {}),
      }
      const shown = await preview({ ...common, inputVersion: info.inputVersion! }, ctx)
      const reviewed = { ...common, reviewed: shown.reviewed }
      return { shown, reviewed, info, load: () => load(reviewed, ctx) }
    }
    return {
      ...held,
      ctx,
      api,
      base,
      saveText,
      request,
      draftReply,
      authority,
      list,
      preview,
      load,
      setSource,
      pick,
      current,
      choices,
      order,
      review,
      repo,
    }
  } catch (error) {
    await held.rollBack()
    throw error
  }
}
type Case = Awaited<ReturnType<typeof setup>>
describe.sequential('a reviewed library choice is saved exactly once and only the selection can reveal the rating', () => {
  let f: Case
  beforeEach(async () => {
    f = await setup()
  })
  afterEach(async () => {
    await f.rollBack()
  })
  it('preserves the manual base at 7, replaces it at 8, and restores the exact untagged text at 9', async () => {
    let base = await f.saveText('Draft one.')
    for (let n = 2; n <= 7; n++) base = await f.saveText('Draft ' + n + '.', base)
    const p = await f.pick('builtin:MIX', base)
    expect(p.info).toMatchObject({
      recommendedTemplateId: null,
      recommendedReason: null,
    })
    expect(p.shown).toMatchObject({ bodyOnly: true, languageTag: 'en-Latn' })
    expect(p.shown.text).not.toMatch(/\n|Dear|Manager|Team|⭐/u)
    expect(await f.current()).toMatchObject({ text: 'Draft 7.', stateRevision: 7 })
    expect(await f.order()).toEqual([])
    vi.spyOn(f.repo, 'findRecentLiveReplyTexts').mockRejectedValueOnce(
      Error('advisory unavailable'),
    )
    const saved = await p.load()
    expect(saved).toMatchObject({
      id: base.id,
      stateRevision: 8,
      text: p.shown.text,
      duplicateCheck: null,
      acknowledgement: {
        successor: { id: base.id, stateRevision: 8 },
        choiceId: p.shown.choiceId,
        origin: 'library_load',
        predecessor: 'saved',
        restorationReceipt: expect.any(String),
        warnings: [],
      },
    })
    expect(await f.current()).toMatchObject({
      originKind: 'local',
      templateLayer: null,
      templateRef: null,
      templateRevision: null,
      templateWordingKey: null,
      voiceChoices: null,
      voiceDigest: null,
      detailBlocks: null,
      originOperationId: null,
      aiGenerated: false,
    })
    expect(await f.choices()).toMatchObject([
      {
        route: 'library_load',
        choice: { frame: null, identity: { ref: 'builtin:MIX' } },
      },
    ])
    expect(await f.order()).toEqual([])
    await expect(p.load()).rejects.toMatchObject({ _tag: 'ReviewError' })
    const undo = await f.api.command(
      {
        ...f.base,
        expectedReply: saved.acknowledgement!.successor,
        kind: 'restore',
        text: 'Draft 7.',
        receipt: saved.acknowledgement!.restorationReceipt!,
      },
      f.ctx,
    )
    expect(undo).toMatchObject({
      reply: {
        text: 'Draft 7.',
        replyLanguageTag: null,
        origin: 'manual',
        stateRevision: 9,
      },
    })
    expect(await f.choices()).toEqual([])
    expect(f.draftReply).not.toHaveBeenCalled()
  })
  it('preserves an identical binding, exposes editable fields and restores only a still-live prior selection', async () => {
    const p = await f.pick('builtin:P-NAMED')
    expect(p.shown.unfinished.length).toBeGreaterThan(0)
    const loaded = await p.load()
    expect(loaded.acknowledgement).toMatchObject({
      predecessor: 'absent',
      restorationReceipt: null,
    })
    const id = (await f.current())!.originSelectionId
    const base = loaded.acknowledgement!.successor
    const same = await (await f.pick('builtin:P-NAMED', base)).load()
    expect(same.acknowledgement).toMatchObject({
      predecessor: 'unchanged',
      restorationReceipt: null,
      successor: base,
    })
    const other = await (await f.pick('builtin:MIX', base)).load()
    await f.api.command(
      {
        ...f.base,
        expectedReply: other.acknowledgement!.successor,
        kind: 'restore',
        text: loaded.text,
        receipt: other.acknowledgement!.restorationReceipt!,
      },
      f.ctx,
    )
    expect((await f.current())!.originSelectionId).not.toBe(id)
    expect(await f.choices()).toMatchObject([
      { choice: { identity: { ref: 'builtin:P-NAMED' } } },
    ])
    expect(await f.order()).toEqual([])
  })
  it('refuses a legacy direct load, an unavailable original and an input that leaves and returns at the same Inbox revision', async () => {
    const p = await f.pick('builtin:MIX')
    await expect(
      f.load({ ...f.request, ref: 'builtin:MIX', expectedReply: null }, f.ctx),
    ).rejects.toMatchObject({ _tag: 'ReviewError' })
    const noOriginal = await f.setSource(null, 5, 'Clean room.')
    expect(
      (
        await f.list(
          { ...f.request, replyInputVersion: noOriginal.replyInputVersion },
          f.ctx,
        )
      ).groups,
    ).toEqual([])
    await expect(p.load()).rejects.toMatchObject({ _tag: 'ReviewError' })
    const next = await f.setSource(
      'A lovely room but the parking fee was charged twice.',
      5,
    )
    expect(next.replyInputVersion).not.toEqual(f.base.replyInputVersion)
    await expect(p.load()).rejects.toMatchObject({ _tag: 'ReviewError' })
    await expect(
      f.load({ ...p.reviewed, replyInputVersion: next.replyInputVersion }, f.ctx),
    ).rejects.toMatchObject({ _tag: 'ReviewError' })
    expect(await f.current()).toBeUndefined()
    expect(await f.choices()).toEqual([])
  })
  it('invalidates a preview when an identical customization replaces its revision', async () => {
    const ref = 'builtin:MIX' as const
    const scope = {
      organizationId: f.ctx.organizationId,
      propertyId: f.base.propertyId,
      scope: 'property' as const,
      actorId: f.ctx.userId,
    }
    const save = () =>
      f.repo.saveTemplate({
        ...scope,
        base: ref,
        title: 'Follow up',
        starsMin: 4,
        starsMax: 5,
        topic: null,
        reviewKind: 'text',
        wordings: [
          {
            key: 'one',
            languageGroup: 'en-Latn',
            body: 'We will check {thing} with {staff_name}.',
          },
        ],
      })
    await save()
    const previous = await f.pick(ref)
    expect(previous.shown).toMatchObject({
      text: 'We will check {thing} with {staff_name}.',
      bodyOnly: true,
      unfinished: ['{thing}', '{staff_name}'],
    })
    expect(await f.repo.archiveCustomization({ ...scope, ref })).toBe(true)
    await expect(previous.load()).rejects.toMatchObject({ _tag: 'ReviewError' })
    await save()
    await expect(previous.load()).rejects.toMatchObject({ _tag: 'ReviewError' })
    expect(await f.current()).toBeUndefined()
    const refreshed = await f.pick(ref)
    expect(refreshed.shown.text).toBe(previous.shown.text)
    expect(await refreshed.load()).toMatchObject({
      text: refreshed.shown.text,
      voiceDigest: null,
      voiceChoices: null,
    })
  })
  it('uses the verified no-comment route for the neutral three-star option and does not rotate on load', async () => {
    const b = await f.setSource(null, 3)
    const p = await f.pick('builtin:RO3', null, b.replyInputVersion)
    expect(p.shown).toMatchObject({
      bodyOnly: false,
      text: expect.stringContaining('Thank you for your rating.'),
    })
    expect((await p.load()).text).toBe(p.shown.text)
    expect(await f.order()).toEqual([])
    expect((await f.choices())[0]?.choice).not.toHaveProperty('rating')
    expect(await f.current()).toMatchObject({
      originKind: 'local',
      templateRef: null,
      voiceDigest: null,
    })
  })
})
