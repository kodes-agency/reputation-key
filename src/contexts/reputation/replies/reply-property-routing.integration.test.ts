import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  aiDraftMeasurements,
  aiDraftMeasurementLinks,
} from '#/shared/db/schema/ai-draft-measurements.schema'
import { parseReplyBeta } from '#/shared/merchant-ai-notice/reply-beta.server'
import { sha256Hex } from '#/shared/domain/sha256'
import { createGoogleReplyObservationStore } from '../publication/google-reply-observation-store.server'
import { properties } from '#/shared/db/schema/property.schema'
import { materialReviewRevisions, reviews } from '#/shared/db/schema/review.schema'
import { propertyId, replyId, reviewId, type PropertyId } from '#/shared/domain/ids'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import {
  reviewReplyApproved,
  reviewReplyPublicationRequested,
  reviewReplySubmitted,
} from '../domain/review-events'
import { executeScenarioCommand } from '../library/scenario-voice-store.server'
import type { Reply } from '../domain/review-types'
import { setup, type Case } from './draft-delivery.test-fixtures'
import { createDraftDelivery } from './draft-delivery.server'
import { createReplyEditorRead } from './reply-editor-inputs.server'
import { replyFromRow } from './reply-mapper.server'
import { makeReply } from './reply-operations.test-fixtures'
import { createReplyRepository } from './reply-repository.server'
import { seedReply } from './reply-seed.test-fixtures'
import { publicationFixture } from './reviewed-publication.test-fixtures'

const words = 'Thank you for taking the time to let us know.'
const fence = {
  sourceEpoch: 1,
  materialReviewRevision: 1,
  baseObservationRevision: 0,
}
const stale = { code: 'invalid_transition' }

describe.sequential('property-specific reviewed delivery and withdrawal', () => {
  let f: Case
  let p: Awaited<ReturnType<typeof publicationFixture>>
  let installed = true
  let selected: ReturnType<typeof parseReplyBeta>
  const appliesTo = (scope: { organizationId: string; propertyId: string }) =>
    installed && selected.includes(scope)

  beforeEach(async () => {
    f = await setup()
    selected = parseReplyBeta(`${f.org}:${f.property}`)
    installed = true
    p = await publicationFixture(f.db, f.ctx, f.property, f.review, {
      ...f,
      appliesTo,
    })
  })
  afterEach(async () => {
    await f?.rollBack()
  })
  function named(reply: Reply, property: PropertyId) {
    return {
      replyId: reply.id,
      organizationId: f.org,
      propertyId: property,
      reviewId: reply.reviewId,
      userId: f.actor,
      occurredAt: f.clock(),
    }
  }
  const ordinarySubmit = (reply: Reply, property: PropertyId) =>
    p.store.submitReply(
      reply,
      {
        status: 'pending_approval',
        submittedAt: f.clock(),
        submittedBy: f.actor,
      },
      reviewReplySubmitted(named(reply, property)),
      f.clock(),
    )
  function ordinaryApprove(reply: Reply, property: PropertyId) {
    const event = named(reply, property)
    return p.store.markPublicationAuthorized(
      reply,
      { status: 'approved' },
      {
        lifecycleEvent: reviewReplyApproved({ ...event, authorId: f.actor }),
        publicationIntent: reviewReplyPublicationRequested({
          ...event,
          ...fence,
          publicationCycle: 1,
        }),
      },
      f.clock(),
    )
  }
  const manual = (propertyReview: Case['review']) =>
    seedReply(
      f.db,
      makeReply({
        id: replyId(randomUUID()),
        reviewId: propertyReview,
        organizationId: f.org,
        createdBy: f.actor,
        text: words,
      }),
      f.clock(),
    )

  it('claims and requeues the original manual approval when its property joins the pilot', async () => {
    installed = false
    const draft = await manual(f.review)
    const pending = await ordinarySubmit(draft, f.property)
    const approved = await ordinaryApprove(pending!, f.property)
    expect(await p.cycles()).toMatchObject([{ reviewedInputVersion: null }])
    installed = true
    const claimed = await p.claim(approved!)
    expect(claimed).toMatchObject({ text: words, publicationState: 'sending' })
    const queued = await p.store.markPublicationRetryQueued(claimed!)
    expect(await p.claim(queued!)).toMatchObject({
      text: words,
      publicationState: 'sending',
      publicationAttempts: 2,
      publicationCycle: 1,
    })
    expect(await p.cycles()).toHaveLength(1)
    expect((await p.attempts()).map((a) => a.outcome).sort()).toEqual([
      'retryable_failure',
      'sending',
    ])
    expect(f.authority.readBrand).not.toHaveBeenCalled()
  })

  async function sent(draft: Reply) {
    const uuid = f.base.replyInputVersion
    const pending = await p.submit(draft, uuid)
    const approved = await p.approve(pending!, uuid)
    const sending = await p.claim(approved!)
    expect(sending?.publicationState).toBe('sending')
    return {
      approved: approved!,
      observation: {
        organizationId: f.org,
        propertyId: f.property,
        reviewId: f.review,
        sourceEpoch: 1,
        materialReviewRevision: 1,
        readGeneration: 1,
        observationKey: sha256Hex(randomUUID()),
        source: 'provider_snapshot' as const,
        observedText: draft.text,
        providerUpdatedAt: f.clock(),
        observedAt: f.clock(),
        contentExpiresAt: new Date(f.now + 86_400_000),
      },
    }
  }

  it('retires a rating selection once on confirmed delivery after removal without advancing its order again', async () => {
    const { p: preview, accept } = await f.preview()
    expect(preview.reason).toBe('rating')
    await f.perform(accept)
    const { observation } = await sent(replyFromRow((await f.read())!))
    const order = await f.orders()
    expect(await f.selections()).toHaveLength(1)
    installed = false
    const store = createGoogleReplyObservationStore(f.db, { ...f, appliesTo })
    expect(await store.record(observation)).toMatchObject({
      resolution: 'confirmed_on_google',
      duplicate: false,
    })
    expect(await f.selections()).toEqual([])
    expect(await store.record(observation)).toMatchObject({ duplicate: true })
    expect(await f.orders()).toEqual(order)
    expect(await p.attempts()).toHaveLength(1)
    expect(await f.read()).toMatchObject({ status: 'published', text: preview.text })
  })

  it('does not requeue a reviewed claim or overwrite the first failure after removal', async () => {
    await f.perform(f.manual(words))
    await sent(replyFromRow((await f.read())!))
    const sending = replyFromRow((await f.read())!)
    const queued = await p.store.markPublicationRetryQueued(sending)
    const evidence = await p.attempts()
    expect(evidence).toMatchObject([{ outcome: 'retryable_failure' }])
    installed = false
    expect(await p.claim(queued!)).toBeNull()
    expect(await f.read()).toMatchObject({
      text: words,
      publicationState: 'cancelled',
      status: 'draft',
    })
    expect(await p.attempts()).toEqual(evidence)
  })

  it('counts the assignment at the authorised revision even when it ends before the late confirmation', async () => {
    await f.perform(f.manual(words))
    const draft = replyFromRow((await f.read())!)
    // A manually edited suggestion carries the assignment of its predecessor.
    const id = randomUUID()
    await f.db.insert(aiDraftMeasurements).values({
      id,
      operationId: await f.seedOperation({ reviewId: f.review }),
      organizationId: f.org,
      propertyId: f.property,
      reviewId: f.review,
      actorUserId: f.actor,
      requestKey: randomUUID(),
      contract: 'v2',
      intent: 'explicit',
      trigger: 'draft',
      tone: 'professional',
      language: 'en-Latn',
      ratingBand: 'high',
      outcome: 'ready',
      providerAttempts: 1,
      latencyMs: 200,
      baseReplyRevision: 0,
      adoptedReplyId: draft.id,
      adoptedRevision: draft.stateRevision,
      adoptedAt: f.clock(),
      createdAt: f.clock(),
    })
    await f.db.insert(aiDraftMeasurementLinks).values({
      replyId: draft.id,
      replyRevision: draft.stateRevision,
      generationId: id,
    })
    const { approved, observation } = await sent(draft)
    await f.db
      .update(aiDraftMeasurementLinks)
      .set({ endsBeforeRevision: approved.stateRevision + 1 })
      .where(eq(aiDraftMeasurementLinks.generationId, id))
    const measurement = async () =>
      (
        await f.db
          .select()
          .from(aiDraftMeasurements)
          .where(eq(aiDraftMeasurements.id, id))
      )[0]!
    expect(await measurement()).toMatchObject({
      submittedAt: expect.any(Date),
      publishedAt: null,
    })
    installed = false
    const store = createGoogleReplyObservationStore(f.db, { ...f, appliesTo })
    expect(await store.record(observation)).toMatchObject({
      resolution: 'confirmed_on_google',
    })
    const confirmed = await measurement()
    expect(confirmed.publishedAt).toBeInstanceOf(Date)
    expect(await store.record(observation)).toMatchObject({ duplicate: true })
    expect(await measurement()).toEqual(confirmed)
  })

  it('only admits the original contract on another property, even if a submit event swaps scopes', async () => {
    const other = propertyId(randomUUID())
    const id = reviewId(randomUUID())
    await f.db.insert(properties).values({
      id: other,
      organizationId: f.org,
      name: 'Other property',
      slug: 'other-property',
      timezone: 'UTC',
      sourceEpoch: 1,
    })
    await f.db.insert(reviews).values({
      id,
      organizationId: f.org,
      propertyId: other,
      platform: 'google',
      firstFetchedAt: f.clock(),
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: 0,
    })
    await f.db.insert(materialReviewRevisions).values({
      organizationId: f.org,
      propertyId: other,
      reviewId: id,
      sourceEpoch: 1,
      revision: 1,
      normalizationVersion: 'legacy-unverified-v0',
      rating: 5,
    })
    const enrolled = await manual(f.review)
    const ordinary = await manual(id)
    const delivery = createDraftDelivery({ ...f, appliesTo })
    const direct = {
      ...f.manual('A different reply.', {
        id: ordinary.id,
        stateRevision: ordinary.stateRevision,
      }),
      reviewId: id,
      propertyId: other,
    }
    await expect(delivery.command(direct, f.ctx)).rejects.toMatchObject(stale)
    await expect(
      delivery.command({ ...direct, propertyId: f.property }, f.ctx),
    ).rejects.toMatchObject(stale)
    await expect(
      delivery.command(
        {
          kind: 'return_for_review',
          reviewId: id,
          expectedReply: { id: ordinary.id, stateRevision: ordinary.stateRevision },
          observedCycle: ordinary.publicationCycle,
          expectedInputVersion: f.base.replyInputVersion,
        },
        f.ctx,
      ),
    ).rejects.toMatchObject(stale)
    expect(f.authority.authorize).toHaveBeenCalledTimes(3)
    expect(f.authority.readBrand).not.toHaveBeenCalled()
    expect(await ordinarySubmit(enrolled, other)).toBeNull()
    expect(await ordinarySubmit(enrolled, f.property)).toBeNull()
    expect(await ordinarySubmit(ordinary, f.property)).toBeNull()
    const pending = await ordinarySubmit(ordinary, other)
    expect(pending?.status).toBe('pending_approval')
    const approved = await ordinaryApprove(pending!, other)
    expect(approved?.status).toBe('approved')
    const claimed = await p.store.markPublicationSending(approved!, {
      ...fence,
      propertyId: other,
      providerOperationKey: randomUUID(),
    })
    expect(claimed?.publicationState).toBe('sending')
    const held = await p.submit(enrolled, f.base.replyInputVersion)
    expect(held?.status).toBe('pending_approval')
    installed = false
    expect(await ordinaryApprove(held!, f.property)).toBeNull()
    expect(await p.approve(held!, f.base.replyInputVersion)).toBeNull()
    expect(await p.cycles()).toHaveLength(0)
    expect(await f.read()).toMatchObject({
      status: 'pending_approval',
      submittedInputVersion: f.base.replyInputVersion,
    })
  })

  it('requires web keys for the pilot and denies situation changes after removal', async () => {
    const preview = (property = f.property) =>
      executeScenarioCommand(
        f.db,
        f.clock,
        { ...f.authority, settingsCredentials: null, appliesTo },
        {
          organizationId: f.org,
          propertyId: property,
          actorId: f.actor,
          command: {
            kind: 'preview',
            propertyId: property,
            scope: 'property',
            expectedAccountVersion: 0,
            expectedPropertyVersion: 0,
            changes: {
              rows: [
                {
                  scenario: 'money',
                  language: 'all',
                  topic: 'base',
                  set: { register: 'conversational' },
                  reset: [],
                },
              ],
              details: [],
            },
          },
        },
      )
    expect(await preview()).toMatchObject({ status: 'conflict' })
    expect(await preview(propertyId(f.property.toUpperCase()))).toMatchObject({
      status: 'conflict',
    })
    installed = false
    f.authority.readBrand.mockClear()
    await expect(preview()).rejects.toMatchObject({ code: 'invalid_input' })
    expect(f.authority.readBrand).not.toHaveBeenCalled()
  })

  it('refuses the same signed local preview and editor after removal without changing the saved draft', async () => {
    const credentials = createReplyWebCredentials({
      hmacKeys: 'a:' + randomBytes(32).toString('hex'),
      sealKeys: 'b:' + randomBytes(32).toString('hex'),
      now: f.clock,
    })
    try {
      const deps = { ...f, appliesTo, credentials }
      const delivery = createDraftDelivery(deps)
      const editor = createReplyEditorRead(deps)
      const request = { ...f.base, expectedReply: null, observedCycle: null }
      expect(await editor(request, f.ctx)).toMatchObject({
        status: 'current',
      })
      const preview = await delivery.localPreview(f.initialRequest, f.ctx)
      if (preview.status !== 'local_preview') throw new Error('Expected local preview')
      installed = false
      f.authority.readBrand.mockClear()
      await expect(editor(request, f.ctx)).rejects.toMatchObject(stale)
      await expect(delivery.localPreview(f.initialRequest, f.ctx)).rejects.toMatchObject(
        stale,
      )
      await expect(
        delivery.command(
          {
            ...f.base,
            expectedReply: null,
            kind: 'accept_local',
            requestKey: f.initialRequest.requestKey,
            text: preview.text,
            credential: preview.credential,
          },
          f.ctx,
        ),
      ).rejects.toMatchObject(stale)
      await expect(delivery.command(f.manual(words), f.ctx)).rejects.toMatchObject(stale)
      expect(await f.read()).toBeUndefined()
      expect(await f.selections()).toHaveLength(0)
      expect(f.authority.readBrand).not.toHaveBeenCalled()
      f.authority.authorize.mockResolvedValue(false)
      await expect(delivery.command(f.manual(words), f.ctx)).rejects.toMatchObject({
        code: 'forbidden',
      })
      await expect(editor(request, f.ctx)).rejects.toMatchObject({ code: 'forbidden' })
    } finally {
      credentials.dispose()
    }
  })

  it('cancels a reviewed but unclaimed cycle on removal and keeps its evidence and text', async () => {
    const uuid = f.base.replyInputVersion
    await f.perform(f.manual(words))
    const draft = replyFromRow((await f.read())!)
    const pending = await p.submit(draft, uuid)
    const approved = await p.approve(pending!, uuid)
    expect(approved?.publicationState).toBe('authorized')
    installed = false
    expect(await p.claim(approved!)).toBeNull()
    expect(await p.claim(approved!)).toBeNull()
    expect(await p.attempts()).toHaveLength(0)
    expect(await p.cycles()).toMatchObject([{ reviewedInputVersion: uuid }])
    const held = (await f.read())!
    expect(held).toMatchObject({
      text: words,
      status: 'draft',
      publicationState: 'cancelled',
    })
    expect(await ordinarySubmit(replyFromRow(held), f.property)).toBeNull()
  })

  it('requires new manual wording before a cancelled, formerly legacy draft can be submitted again', async () => {
    const uuid = f.base.replyInputVersion
    const legacy = await manual(f.review)
    const pending = await p.submit(legacy, uuid)
    const approved = await p.approve(pending!, uuid)
    installed = false
    expect(await p.claim(approved!)).toBeNull()
    const returned = replyFromRow((await f.read())!)
    expect(returned).toMatchObject({ status: 'draft', text: words })
    expect(await ordinarySubmit(returned, f.property)).toBeNull()
    const changed = await createReplyRepository(f.db, f.clock).saveDraft(returned, {
      text: 'Thank you for sharing your experience with us.',
      fenceStateRevision: true,
    })
    expect(changed?.status).toBe('draft')
    expect((await ordinarySubmit(changed!, f.property))?.status).toBe('pending_approval')
    expect(await p.cycles()).toMatchObject([{ reviewedInputVersion: uuid }])
    expect(await p.attempts()).toHaveLength(0)
  })

  it.each([false, true])(
    'keeps an existing attempt separate from removal (ambiguous %s)',
    async (ambiguous) => {
      const uuid = f.base.replyInputVersion
      const legacy = await manual(f.review)
      const pending = await p.submit(legacy, uuid)
      const approved = await p.approve(pending!, uuid)
      const sending = await p.claim(approved!)
      expect(sending?.publicationState).toBe('sending')
      installed = false
      expect(await p.claim(approved!)).toBeNull()
      expect(await p.attempts()).toMatchObject([{ outcome: 'sending' }])
      const failed = await p.fail(sending!, ambiguous)
      expect(failed?.status).toBe('publish_failed')
      const attempts = await p.attempts()
      expect(attempts).toMatchObject([
        { outcome: ambiguous ? 'ambiguous' : 'retryable_failure' },
      ])
      expect(await p.retry(failed!, uuid)).toBeNull()
      expect(
        await p.store.markPublicationAuthorized(
          failed!,
          { status: 'approved' },
          {
            lifecycleEvent: null,
            publicationIntent: reviewReplyPublicationRequested({
              ...named(failed!, f.property),
              ...fence,
              publicationCycle: 2,
            }),
          },
          f.clock(),
        ),
      ).toBeNull()
      expect(await p.cycles()).toHaveLength(1)
      expect(await p.attempts()).toEqual(attempts)
      expect(await f.read()).toMatchObject({ text: words, status: 'publish_failed' })
    },
  )
})
