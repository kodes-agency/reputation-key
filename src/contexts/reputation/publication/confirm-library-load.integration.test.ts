import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { it, expect, vi, describe, afterEach, beforeEach } from 'vitest'
import '#/shared/auth/permissions'
import {
  properties,
  replies,
  replyLocalSelections,
  replyLibraryRotation,
  replyPublicationAuthorizations,
  reviewSourceContents as contents,
} from '#/shared/db/schema'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { installAiOperationFixture } from '#/shared/db/testing/ai-operation-fixture'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import { sha256Hex } from '#/shared/domain/sha256'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import { testReviewRepository } from '../reviews/review-stores.test-fixtures'
import { publicationFixture } from '../replies/reviewed-publication.test-fixtures'
import { replyFromRow } from '../replies/reply-mapper.server'
import type { Reply } from '../domain/review-types'
import { createReplyLibraryRepository } from '../library/reply-library-repository.server'
import {
  listReplyTemplates,
  previewReplyTemplate,
  loadReplyTemplate,
} from '../library/layered-reply-template-operations.server'
import { createLibraryLoad } from '../library/library-load.server'
import { createGoogleReplyObservationStore } from './google-reply-observation-store.server'

const DAY = 86_400_000

async function setup() {
  const held = await holdTransaction()
  const { db } = held
  try {
    const org = organizationId(randomUUID()),
      property = propertyId(randomUUID()),
      user = userId(randomUUID())
    const ctx = { organizationId: org, userId: user, role: 'AccountAdmin' } as const
    const now = new Date()
    let at = now
    const clock = () => at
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
    const [source] = await db
      .update(contents)
      .set({
        rating: 5,
        text: 'A lovely room but the parking fee was charged twice.',
        translatedText: null,
        languageCode: null,
      })
      .where(eq(contents.reviewId, review))
      .returning()
    const replyInputVersion = source!.replyInputVersion!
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
    const checks = { authority, clock }
    const service = {
      db,
      clock,
      idGen: randomUUID,
      credentials,
      authority,
      appliesTo: authority.appliesTo,
    }
    const deps = {
      repository: createReplyLibraryRepository(db, clock, authority),
      clock,
      reviewRepo: testReviewRepository(db),
      confirmationKey: authority.confirmationKey,
      staffPublicApi: {
        getAccessiblePropertyIds: vi.fn(async () => [property]),
        getAssignedPortals: vi.fn(async () => []),
      } as StaffPublicApi,
      draftReply: vi.fn(async () => {
        throw Error('legacy draft path')
      }),
      resolveReplyLanguage: vi.fn(async () => ({
        status: 'policy_unavailable' as const,
      })),
      libraryDelivery: createLibraryLoad(service),
    }
    const request = {
      reviewId: review,
      targetLanguage: { kind: 'property_default' } as const,
      replyInputVersion,
    }
    /** A deliberate, reviewed load of `builtin:MIX`: three wordings, so it rotates. */
    let loaded: Reply
    const loadLibrary = async () => {
      const info = await listReplyTemplates(deps)(request, ctx)
      const common = { ...request, expectedReply: null, ref: 'builtin:MIX' as const }
      const shown = await previewReplyTemplate(deps)(
        { ...common, inputVersion: info.inputVersion! },
        ctx,
      )
      loaded = await loadReplyTemplate(deps)({ ...common, reviewed: shown.reviewed }, ctx)
    }
    const current = async () =>
      (await db.select().from(replies).where(eq(replies.reviewId, review)))[0]!
    const choices = () =>
      db
        .select()
        .from(replyLocalSelections)
        .where(eq(replyLocalSelections.reviewId, review))
    const order = () =>
      db
        .select({ keys: replyLibraryRotation.orderedKeys })
        .from(replyLibraryRotation)
        .where(eq(replyLibraryRotation.propertyId, property))
    const workflow = await publicationFixture(
      db,
      ctx,
      property,
      review,
      checks,
      source!.sourceEpoch,
    )
    const commands = workflow.store
    const publish = async (reviewedInputVersion: string | null = replyInputVersion) => {
      const pending = await workflow.submit(loaded, replyInputVersion)
      if (!pending) throw Error('Submission was refused')
      const approved = await workflow.approve(pending, replyInputVersion)
      if (!approved) throw Error('Publication was refused')
      const claimed = await workflow.claim(approved)
      if (!claimed) throw Error('Claim was refused')
      const fence = {
        sourceEpoch: source!.sourceEpoch,
        materialReviewRevision: source!.sourceRevision,
      }
      // Rehearse a legacy attempt that had already been claimed before cutover.
      if (reviewedInputVersion !== replyInputVersion)
        await db
          .update(replyPublicationAuthorizations)
          .set({ reviewedInputVersion })
          .where(
            and(
              eq(replyPublicationAuthorizations.replyId, pending.id),
              eq(replyPublicationAuthorizations.publicationCycle, 1),
            ),
          )
      const accepted = await commands.markProviderOutcomePendingObservation(
        claimed!,
        { providerCorrelationId: 'provider-correlation-1', providerRespondedAt: now },
        now,
      )
      expect(accepted?.publicationState).toBe('pending_observation')
      return { ...fence, text: accepted!.text }
    }
    let readGeneration = 0
    const observation = (
      published: Awaited<ReturnType<typeof publish>>,
      key = 'confirming-read',
    ) => ({
      organizationId: org,
      propertyId: property,
      reviewId: review,
      sourceEpoch: published.sourceEpoch,
      materialReviewRevision: published.materialReviewRevision,
      readGeneration: ++readGeneration,
      observationKey: sha256Hex(key),
      source: 'provider_snapshot' as const,
      observedText: published.text,
      providerUpdatedAt: now,
      observedAt: now,
      contentExpiresAt: new Date(now.getTime() + DAY),
    })
    const expire = async () => {
      const [row] = await db
        .select({ expiresAt: contents.contentExpiresAt })
        .from(contents)
        .where(eq(contents.reviewId, review))
      at = new Date(row!.expiresAt.getTime() + 1_000)
    }
    return {
      ...held,
      checks,
      workflow,
      replyInputVersion,
      loadLibrary,
      publish,
      observation,
      current,
      choices,
      order,
      expire,
    }
  } catch (error) {
    await held.rollBack()
    throw error
  }
}

type Case = Awaited<ReturnType<typeof setup>>

describe.sequential('an exact Google confirmation counts a library load once and keeps only the order', () => {
  let f: Case
  beforeEach(async () => {
    f = await setup()
  })
  afterEach(async () => {
    await f.rollBack()
  })

  it('moves the loaded wording once, retires the selection and ignores replays and re-reads', async () => {
    await f.loadLibrary()
    const published = await f.publish()
    expect(await f.order()).toEqual([])
    expect(await f.choices()).toHaveLength(1)
    const store = createGoogleReplyObservationStore(f.db, f.checks)
    const input = f.observation(published)

    expect(await store.record(input)).toMatchObject({
      duplicate: false,
      resolution: 'confirmed_on_google',
    })
    expect(await f.current()).toMatchObject({
      status: 'published',
      publicationState: 'published',
      originKind: 'local',
      templateRef: null,
      templateWordingKey: null,
    })
    expect(await f.choices()).toEqual([])
    const counted = await f.order()
    expect(counted).toHaveLength(1)
    expect(counted[0]!.keys).toHaveLength(1)
    expect(counted[0]!.keys[0]).toMatch(/^[a-f0-9]{64}$/u)

    expect(await store.record(input)).toMatchObject({ duplicate: true })
    expect(
      await store.record(f.observation(published, 'confirmation-scan')),
    ).toMatchObject({ duplicate: true })
    expect(await f.order()).toEqual(counted)
  })

  it('can restore the same reviewed words without reviving or counting the retired selection', async () => {
    await f.loadLibrary()
    const published = await f.publish()
    const store = createGoogleReplyObservationStore(f.db, f.checks)
    await store.record(f.observation(published))
    const counted = await f.order()
    expect(counted).toHaveLength(1)
    expect(await f.choices()).toEqual([])
    const absent = await store.record({
      ...f.observation(published, 'removed'),
      observedText: null,
      providerUpdatedAt: null,
    })
    const reply = replyFromRow(await f.current())
    const restored = await f.workflow.edit(reply, {
      kind: 'edit_text',
      reviewId: reply.reviewId,
      expectedInputVersion: f.replyInputVersion,
      expectedReply: { id: reply.id, stateRevision: reply.stateRevision },
      observedCycle: reply.publicationCycle,
      expectedRemovalRevision: absent.observationRevision,
      text: reply.text,
      reviewedResult: reply.text,
      removals: [],
    })
    expect(restored).toMatchObject({ status: 'approved', publicationCycle: 2 })
    const claimed = await f.workflow.claim(restored!, absent.observationRevision)
    expect(claimed).toMatchObject({ text: reply.text, publicationCycle: 2 })
    expect(await store.record(f.observation(published, 'restored'))).toMatchObject({
      resolution: 'confirmed_on_google',
    })
    expect(await f.choices()).toEqual([])
    expect(await f.order()).toEqual(counted)
  })

  it.each([
    ['a changed input', randomUUID()],
    ['no reviewed input', null],
  ])('settles the publication with %s but advances nothing', async (_name, reviewed) => {
    await f.loadLibrary()
    const published = await f.publish(reviewed)
    const store = createGoogleReplyObservationStore(f.db, f.checks)
    expect(await store.record(f.observation(published))).toMatchObject({
      resolution: 'confirmed_on_google',
    })
    expect(await f.current()).toMatchObject({ status: 'published' })
    expect(await f.order()).toEqual([])
    expect(await f.choices()).toEqual([])
  })

  it('settles a late confirmation after the source expired without reconstructing the choice', async () => {
    await f.loadLibrary()
    const published = await f.publish()
    await f.expire()
    const store = createGoogleReplyObservationStore(f.db, f.checks)
    expect(await store.record(f.observation(published))).toMatchObject({
      resolution: 'confirmed_on_google',
    })
    expect(await f.current()).toMatchObject({ status: 'published' })
    expect(await f.order()).toEqual([])
    expect(await f.choices()).toEqual([])
  })

  it('never counts a selection whose wording no longer matches the published words', async () => {
    await f.loadLibrary()
    const published = await f.publish()
    const [selection] = await f.choices()
    const choice = selection!.choice as { wordingKey: string }
    // Selections are immutable. Rehearse a mismatched persisted choice while
    // retaining the exact selection ID and live source fence on the reply.
    await f.db
      .delete(replyLocalSelections)
      .where(eq(replyLocalSelections.selectionId, selection!.selectionId))
    await f.db.insert(replyLocalSelections).values({
      ...selection!,
      choice: { ...choice, wordingKey: choice.wordingKey === '1' ? '2' : '1' },
    })
    const store = createGoogleReplyObservationStore(f.db, f.checks)
    expect(await store.record(f.observation(published))).toMatchObject({
      resolution: 'confirmed_on_google',
    })
    expect(await f.order()).toEqual([])
    expect(await f.choices()).toEqual([])
  })

  it.each(['removed', 'unwired'])(
    'retires a confirmed selection without rotating after delivery is %s',
    async (mode) => {
      await f.loadLibrary()
      const published = await f.publish()
      expect(await f.choices()).toHaveLength(1)
      const checks =
        mode === 'removed' ? { ...f.checks, appliesTo: () => false } : undefined
      const store = createGoogleReplyObservationStore(f.db, checks)
      const input = f.observation(published)
      expect(await store.record(input)).toMatchObject({
        resolution: 'confirmed_on_google',
        duplicate: false,
      })
      expect(await f.current()).toMatchObject({
        status: 'published',
        text: published.text,
      })
      expect(await f.order()).toEqual([])
      expect(await f.choices()).toEqual([])
      expect(await store.record(input)).toMatchObject({ duplicate: true })
      expect(
        await store.record(f.observation(published, 'repeat-after-removal')),
      ).toMatchObject({ duplicate: true })
      expect(await f.choices()).toEqual([])
      expect(await f.order()).toEqual([])
    },
  )

  it('advances nothing when the confirming transaction fails', async () => {
    await f.loadLibrary()
    const published = await f.publish()
    const failing = {
      ...f.checks,
      authority: {
        ...f.checks.authority,
        readBrand: async () => {
          throw Error('brand read failed')
        },
      },
    }
    const store = createGoogleReplyObservationStore(f.db, failing)
    await expect(store.record(f.observation(published))).rejects.toThrow(
      'brand read failed',
    )
    expect(await f.current()).toMatchObject({
      publicationState: 'pending_observation',
    })
    expect(await f.order()).toEqual([])
    expect(await f.choices()).toHaveLength(1)
  })
})
