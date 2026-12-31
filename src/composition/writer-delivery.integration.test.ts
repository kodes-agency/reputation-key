import { connectDraftProperty } from '#/shared/db/testing/draft-property'
import { randomBytes, randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { vi, describe, it, expect } from 'vitest'
import {
  replyAiFrameReservations,
  replyVoiceDetails,
  reviewSourceContents as contents,
  replies,
  aiOperations,
  replyPublicationAuthorizations,
  aiDraftMeasurements,
} from '#/shared/db/schema'
import { publicationFixture } from '#/contexts/reputation/replies/reviewed-publication.test-fixtures'
import { createGoogleReplyObservationStore } from '#/contexts/reputation/publication/google-reply-observation-store.server'
import { contentExpiresAtFromFetch } from '#/shared/domain/source-content-policy'
import { sha256Hex } from '#/shared/domain/sha256'
import { replyFromRow } from '#/contexts/reputation/replies/reply-mapper.server'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { readDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import { createReplyRepository } from '#/contexts/reputation/replies/reply-repository.server'
import { createReplyWebCredentials } from '#/shared/reply/reply-web-credential.server'
import { aiReplyBrandProfile } from '#/shared/reply/ai-reply-brand-profile.server'
import {
  trialPublicKeys,
  trialService,
} from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import {
  stageRequest,
  moneyDecision,
  moneyOutput,
} from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { createReserveWrittenReplyFrame } from '#/contexts/reputation/library/scenario-frame.server'
import { createReserveAiFrame } from '#/contexts/reputation/library/ai-frame-reservation.server'
import { createDraftDelivery } from '#/contexts/reputation/replies/draft-delivery.server'
import { managerDeliverySnapshot } from '#/contexts/reputation/replies/reply-delivery-snapshot.server'
import { stageDatabaseFixture } from '#/contexts/ai/execution/reply-stage.test-fixtures'
import { createAiInProcessInference } from '#/contexts/ai/execution/ai-inprocess.adapter.server'
import { runWrittenReply } from '#/contexts/ai/reply/written-reply.server'
import { createReplyWriterAuthority } from '#/contexts/ai/reply/reply-writer-authority.server'
import { createReplyUrgentConflictCheck } from '#/contexts/ai/analysis/reply-urgent-conflict.server'
import { createWriterPreviewIssuer } from '#/contexts/ai/reply/writer-preview.server'
import { inProcessAdmissionClient } from './ai-egress-runtime'

async function writtenFixture(repair = false) {
  const env = await stageDatabaseFixture('save' + randomUUID(), 24 * 3600_000)
  const {
    db,
    policy,
    property: propertyId,
    org: organizationId,
    actor: userId,
    review: reviewId,
    start,
    now,
    nowDate: clock,
  } = env
  const scope = { organizationId, propertyId }
  const ctx = { organizationId, userId, role: 'AccountAdmin' } as const
  const authority = {
    authorize: vi.fn(async () => true),
    readBrand: vi.fn(async () =>
      aiReplyBrandProfile({ version: 7, displayName: 'Example Hotel' }),
    ),
    confirmationKey: randomBytes(32),
  }
  const { source } = stageRequest()
  const { googleConnectionId, signer, disconnect, replyInputVersion } =
    await connectDraftProperty(env, source)
  const displayed = { reviewId, propertyId, replyInputVersion, expectedReply: null }
  let rollback: undefined | (() => Promise<void>)
  const close = async () => {
    await rollback?.()
    await disconnect()
  }
  try {
    const { facts } = await db.transaction((tx) =>
      managerDeliverySnapshot(tx, { authority, clock }, displayed, ctx),
    )
    const delivery = {
      googleConnectionId,
      baseReply: null,
      targetKind: 'review_language' as const,
    }
    const key = randomUUID()
    const actor = { ...scope, actorUserId: userId }
    const base = {
      ...actor,
      baseReplyStateRevision: facts.replyStateRevision,
      replyInputVersion,
      voiceVersion: 'b'.repeat(64),
      delivery,
    }
    const request = {
      ...base,
      requestKey: key,
      sourceEpoch: 1,
      sourceRevision: 1,
      reviewId,
      languageTag: 'en-Latn',
      admission: 'interactive' as const,
    }
    const answers = repair
      ? [
          moneyDecision,
          {
            ...moneyOutput,
            replyText: 'Hello, ' + moneyOutput.replyText.replace(/^We/u, 'we'),
          },
          moneyOutput,
        ]
      : [moneyDecision, moneyOutput]
    const inference = createAiInProcessInference({
      caller: 'web',
      runtimePolicy: policy,
      nowEpochMillis: now,
      gateway: async () =>
        trialService({
          answer: answers.shift(),
          now,
          admission: inProcessAdmissionClient(env.authorityForVersion(replyInputVersion)),
        }).gateway,
    })
    const claims = env.claim().binding
    const result = await runWrittenReply(
      {
        now,
        policy,
        id: randomUUID,
        inference,
        operations: env.operations,
        wait: async () => {},
        onDecision: async () => true,
        detector: { detect: () => ({ language: 'en', probability: 1, reliable: true }) },
        admission: {
          acquire: async () => ({
            ok: true as const,
            admissionId: randomUUID(),
            expiresAtEpochMillis: now() + 90_000,
          }),
          release: async () => {},
        },
        read: async () => ({
          ...base,
          access: 'granted',
          urgentConflict: false,
          accessExpiresAtEpochMillis: env.expires,
          brand: await authority.readBrand(),
          knownIdentities: [],
          googlePrimaryCategory: null,
          reviewerDisplayName: null,
          voiceVersions: facts.versions,
          voice: facts.voice,
          state: facts.state,
          observation: {
            ...scope,
            kind: 'review',
            reviewId,
            text: source.text,
            sentences: source.sentences,
            rating: 5,
            languageCode: source.languageCode,
            reviewedAtEpochMillis: start,
            contentExpiresAtEpochMillis: env.expires,
            sourceEpoch: 1,
            sourceRevision: 1,
            analysisSequence: 0,
            originalStatus: 'original_present',
          },
          authorization: {
            ...scope,
            authorizationLineageId: env.fixture.authorizationLineageId,
            state: 'enabled',
            capabilities: ['reply_drafting'],
            authorizedSourceEpoch: 1,
            replyDraftingEpoch: 1,
            noticeVersion: claims.noticeVersion,
            noticeDigest: claims.noticeDigest,
            redactionProfileFamily: 'gbp-review-global-v1',
            sourcePolicyId: claims.sourcePolicyId,
            sourceCanonicalizerDigest: claims.sourceCanonicalizerDigest,
          },
          profile: {
            ...scope,
            lifecycleState: 'active',
            sourceEpoch: 1,
            profileVersion: 1,
            processingRegion: 'global',
            routingPolicyVersion: 1,
            countryCode: 'US',
            timezone: 'America/New_York',
          },
          stopFence: claims.stopFence,
        }),
        reserveFrame: createReserveWrittenReplyFrame(
          createReserveAiFrame(db),
          authority.confirmationKey,
        ),
        provenanceKeys: trialPublicKeys,
      },
      request,
      new AbortController().signal,
    )
    if (result.status !== 'checked' || !result.innerProof)
      throw Error('Missing writer result')
    const rows = await db
      .select()
      .from(aiOperations)
      .where(eq(aiOperations.draftRequestKey, key))
    const writer = rows.find((row) => row.draftStage === 'write')!
    const root = rows.find((row) => row.draftStage === 'classify')!
    const held = await holdTransaction()
    rollback = held.rollBack
    const txdb = held.db
    const generation = await recordDraftWriterGeneration(txdb, {
      ...actor,
      reviewId,
      writerOperationId: writer.id,
      action: { intent: 'explicit', trigger: 'draft' },
      outcome: 'ready',
      refusalCode: null,
      latencyMs: 45,
    })
    const keys = {
      hmacKeys: 'k1:' + randomBytes(32).toString('hex'),
      sealKeys: 's1:' + randomBytes(32).toString('hex'),
      now: clock,
    }
    const authorize = vi.fn(async () => true)
    const urgent = createReplyUrgentConflictCheck({
      db: txdb,
      nowEpochMillis: now,
      propertyAccessFor: () => async () => null,
    })
    function replica() {
      const credentials = createReplyWebCredentials(keys)
      const writerAuthority = createReplyWriterAuthority({
        policy,
        now: clock,
        authorize,
        urgent,
      })
      const deps = {
        db: txdb,
        idGen: randomUUID,
        clock,
        credentials,
        authority,
        writerAuthority,
        provenanceKeys: trialPublicKeys,
      }
      const api = createDraftDelivery(deps)
      const issue = createWriterPreviewIssuer({ credentials, prepare: api.prepareWriter })
      return { api, deps, issue }
    }
    const a = replica(),
      b = replica()
    const preview = await a.issue(
      { ...displayed, requestKey: key, innerProof: result.innerProof, text: result.text },
      ctx,
    )
    if (preview.status !== 'writer_preview') throw Error('Missing issued proof')
    const accept = {
      ...displayed,
      requestKey: key,
      kind: 'accept_provider' as const,
      text: preview.text,
      credential: preview.credential,
    }
    const saved = async () =>
      (await txdb.select().from(replies).where(eq(replies.reviewId, reviewId)))[0]
    const row = async (id: string) =>
      (await txdb.select().from(aiOperations).where(eq(aiOperations.id, id)))[0]!
    return {
      env,
      ctx,
      close,
      preview,
      a,
      b,
      signer,
      urgent,
      accept,
      authority,
      authorize,
      writer,
      root,
      db: txdb,
      generation,
      result,
      saved,
      row,
    }
  } catch (error) {
    await close()
    throw error
  }
}

describe.sequential('a checked provider draft survives a web replica handoff', () => {
  async function submitted() {
    const f = await writtenFixture(true)
    try {
      const { ctx, env, accept, db } = f
      const uuid = accept.replyInputVersion
      const p = await publicationFixture(db, ctx, env.property, env.review, f.a.deps)
      const ack = await f.a.api.command(accept, ctx)
      if (ack.status !== 'saved') throw Error('Missing writer acknowledgement')
      const row = (await f.saved())!
      const pending = await p.submit(replyFromRow(row), uuid)
      if (!pending) throw Error('Submission was refused')
      expect(
        await db
          .select({ revision: aiDraftMeasurements.submittedRevision })
          .from(aiDraftMeasurements)
          .where(eq(aiDraftMeasurements.id, f.generation!)),
      ).toMatchObject([{ revision: pending.stateRevision }])
      return { f, p, uuid, row, pending }
    } catch (error) {
      await f.close()
      throw error
    }
  }
  it.each(['current', 'consent changed', 'expired'])(
    'restoring an unchanged provider reply after Google removal checks its adoption (%s)',
    async (state) => {
      const { f, p, row, pending, uuid } = await submitted()
      try {
        const approved = await p.approve(pending, uuid)
        if (!approved || !(await p.claim(approved))) throw Error('First claim refused')
        const { clock } = f.a.deps
        const { propertyId, reviewId } = f.accept
        const target = { organizationId: f.ctx.organizationId, propertyId, reviewId }
        const scope = { ...target, sourceEpoch: 1, materialReviewRevision: 1 }
        const observations = createGoogleReplyObservationStore(f.db, f.a.deps)
        const observe = async (observedText: string | null) =>
          observations.record({
            ...scope,
            source: 'provider_snapshot',
            observationKey: sha256Hex(randomUUID()),
            readGeneration: await observations.allocateReadGeneration(),
            observedText,
            providerUpdatedAt: observedText ? clock() : null,
            observedAt: clock(),
            contentExpiresAt: contentExpiresAtFromFetch(clock()),
          })
        let head = await observe(row.text)
        expect(head.resolution).toBe('confirmed_on_google')
        const published = replyFromRow((await f.saved())!)
        const compare = async (text: string) => {
          const screen = {
            reviewId,
            expectedReply: { id: published.id, stateRevision: published.stateRevision },
            expectedInputVersion: uuid,
            observedCycle: 1,
            text,
          }
          const { preview, removalRevision } = await f.b.api.inspectPublishedEdit(
            { ...screen, kind: 'preview_edit' },
            f.ctx,
          )
          if (preview.status !== 'ready' || preview.groups.length)
            throw Error('Unexpected published comparison')
          const revision = head.observationRevision
          return () =>
            p.edit(
              published,
              {
                ...screen,
                kind: 'edit_text',
                removals: [],
                reviewedResult: preview.resultText,
                ...(removalRevision === undefined
                  ? {}
                  : { expectedRemovalRevision: removalRevision }),
              },
              revision,
            )
        }
        const live = await compare(row.text)
        expect(await live()).toEqual(published)
        head = await observe(null)
        expect(head.resolution).toBe('absent')
        const restore = await compare(row.text)
        if (state === 'consent changed')
          await f.env.fixture.changeConsent('move_reply_drafting_epoch', f.db)
        if (state === 'expired') f.env.advance(601000)
        if (state !== 'current') {
          expect(await restore()).toBeNull()
          await expect(compare(row.text)).rejects.toMatchObject({
            code: 'ai_suggestion_stale',
            message: expect.stringContaining('Edit the wording'),
          })
          expect(await p.cycles()).toHaveLength(1)
          expect(await f.saved()).toMatchObject({
            status: 'published',
            adoptionId: row.adoptionId,
            aiGenerated: true,
          })
          const rewrite = await compare('Thank you for reaching out.\n\n' + row.text)
          expect(await rewrite()).toMatchObject({
            aiGenerated: false,
          })
          expect(await f.saved()).toMatchObject({
            originKind: 'manual',
            adoptionId: null,
            originWriter: null,
          })
          return
        }
        const restored = await restore()
        if (!restored) throw Error('Restoring a current adoption was refused')
        const proof = {
          adoptionId: row.adoptionId,
          adoptionExpiresAt: row.aiDraftExpiresAt,
          reviewedInputVersion: uuid,
        }
        expect(await p.cycles()).toMatchObject([proof, { ...proof, publicationCycle: 2 }])
        expect(await f.saved()).toMatchObject({
          originKind: 'provider',
          authorship: 'ai_assisted',
          originOperationId: row.originOperationId,
          originWriter: row.originWriter,
          detailBlocks: row.detailBlocks,
        })
        expect(await p.claim(restored, head.observationRevision)).toMatchObject({
          publicationState: 'sending',
          aiGenerated: true,
        })
      } finally {
        await f.close()
      }
    },
  )

  it.each(['delete', 'withdraw at claim', 'return for review'] as const)(
    'ends the measured draft when disposal retains the reply row (%s)',
    async (disposal) => {
      const { f, p, uuid, pending } = await submitted()
      try {
        const approved = await p.approve(pending, uuid)
        if (!approved) throw Error('Approval refused')
        const assignment = () =>
          f.db.transaction(async (tx) => {
            const [current] = await tx
              .select()
              .from(replies)
              .where(eq(replies.id, approved.id))
            return readDraftMeasurementAssignment(tx, current!)
          })
        expect(await assignment()).toEqual(f.generation)
        if (disposal === 'withdraw at claim') {
          f.env.advance(601000)
          expect(await p.claim(approved)).toBeNull()
        } else {
          const claimed = await p.claim(approved)
          if (!claimed) throw Error('Claim refused')
          const failed = await p.fail(claimed)
          if (!failed) throw Error('Failure was not settled')
          if (disposal === 'delete') {
            const repo = createReplyRepository(f.db, f.a.deps.clock)
            expect(await repo.deleteDraft(failed)).toMatchObject({ id: failed.id })
          } else {
            await f.db
              .update(replyVoiceDetails)
              .set({ revision: 2 })
              .where(eq(replyVoiceDetails.id, f.signer))
            expect(
              await f.a.api.command(
                {
                  kind: 'return_for_review',
                  reviewId: failed.reviewId,
                  expectedReply: { id: failed.id, stateRevision: failed.stateRevision },
                  expectedInputVersion: uuid,
                  observedCycle: failed.publicationCycle,
                },
                f.ctx,
              ),
            ).toMatchObject({ status: 'returned', withdrawn: true })
          }
        }
        expect(await f.saved()).toMatchObject({
          status: 'draft',
          id: approved.id,
          text: '',
          originKind: null,
          detailBlocks: null,
          adoptionId: null,
          originWriter: null,
          aiGenerated: false,
        })
        expect(await assignment()).toBeNull()
        expect(await p.attempts()).toHaveLength(disposal === 'withdraw at claim' ? 0 : 1)
      } finally {
        await f.close()
      }
    },
  )

  it('cannot approve when the adoption expires while actor authorization waits', async () => {
    const { f, uuid, pending } = await submitted()
    try {
      const p = await publicationFixture(
        f.db,
        f.ctx,
        f.env.property,
        f.env.review,
        f.a.deps,
        1,
        async () => {
          f.env.advance(601000)
          return true
        },
      )
      expect(await p.approve(pending, uuid)).toBeNull()
      expect(await p.cycles()).toHaveLength(0)
      expect(await f.saved()).toMatchObject({
        status: 'pending_approval',
        stateRevision: pending.stateRevision,
      })
    } finally {
      await f.close()
    }
  })
  it.each([
    'confirm',
    'claim',
    'retry',
    'other adoption',
    'ambiguous',
    'signer',
  ] as const)('checks the exact adoption and original end at %s', async (stage) => {
    const { f, p, uuid, row, pending } = await submitted()
    try {
      if (stage === 'confirm') {
        f.env.advance(601000)
        expect(await p.approve(pending, uuid)).toBeNull()
        const action = {
          reviewId: pending.reviewId,
          expectedReply: { id: pending.id, stateRevision: pending.stateRevision },
          expectedInputVersion: uuid,
          observedCycle: 0,
        }
        expect(await f.a.api.action(action, f.ctx)).toMatchObject({
          decision: { kind: 'return', cause: 'ai_draft_withdrawn' },
        })
        expect(
          await f.a.api.command({ ...action, kind: 'return_for_review' }, f.ctx),
        ).toMatchObject({ status: 'returned', withdrawn: true, reply: null })
        expect(await f.saved()).toBeUndefined()
        expect(await p.cycles()).toHaveLength(0)
        return
      }
      const approved = await p.approve(pending, uuid)
      if (!approved) throw Error('Approval refused')
      const proof = {
        adoptionId: row.adoptionId,
        adoptionExpiresAt: row.aiDraftExpiresAt,
        reviewedInputVersion: uuid,
      }
      expect(await p.cycles()).toMatchObject([proof])
      if (stage === 'claim') {
        f.env.advance(601000)
        expect(await p.claim(approved)).toBeNull()
        expect(await p.attempts()).toHaveLength(0)
        expect(await f.saved()).toMatchObject({
          status: 'draft',
          text: '',
          aiGenerated: false,
          adoptionId: null,
        })
        return
      }
      const sending = await p.claim(approved)
      if (!sending) throw Error('Timely claim refused')
      const failed = await p.fail(sending, stage === 'ambiguous')
      if (!failed) throw Error('Failure was not settled')
      if (stage === 'other adoption') {
        // Simulate A's prior authority against B's surviving adoption, with
        // the very same reply ID, text digest, input, and deadline.
        await f.db
          .update(replyPublicationAuthorizations)
          .set({ adoptionId: randomUUID() })
          .where(eq(replyPublicationAuthorizations.replyId, row.id))
      }
      f.env.advance(601000)
      const retry = await p.retry(failed, uuid)
      if (stage === 'ambiguous' || stage === 'other adoption') {
        expect(retry).toBeNull()
        expect(await p.attempts()).toHaveLength(1)
        return
      }
      if (!retry) throw Error('Expected timely adoption to qualify')
      expect(await p.cycles()).toMatchObject([proof, proof])
      if (stage === 'signer') {
        await f.db
          .update(replyVoiceDetails)
          .set({ revision: 2 })
          .where(eq(replyVoiceDetails.id, f.signer))
        expect(await p.claim(retry)).toBeNull()
        expect(await f.saved()).toMatchObject({ text: '', aiGenerated: false })
        expect(await p.attempts()).toHaveLength(1)
        return
      }
      expect(await p.claim(retry)).toMatchObject({ publicationState: 'sending' })
      expect(await p.attempts()).toHaveLength(2)
    } finally {
      await f.close()
    }
  })

  it.each([false, true])(
    'accepts the exact writer and retry once, repair %s',
    async (repair) => {
      const f = await writtenFixture(repair)
      try {
        const { preview, accept, ctx, b } = f
        expect(preview).toMatchObject({
          scenario: 'money',
          languageTag: 'en-Latn',
          text: expect.stringContaining('Marta Blake'),
        })
        expect(JSON.stringify(preview)).not.toContain('rk_ai_reply_v5')
        expect(preview.credential).not.toContain(f.result.operationId)
        const result = await b.api.command(accept, ctx)
        if (result.status !== 'saved') throw Error('unacknowledged writer')
        const first = (await f.saved())!
        expect(first).toMatchObject({
          originKind: 'provider',
          originOperationId: f.result.operationId,
          originAiProfileVersion: 'reply-draft-v5',
          stateRevision: 1,
          authorship: 'ai_assisted',
          originInputVersion: accept.replyInputVersion,
        })
        expect(first.adoptionId).toMatch(/^[a-f0-9-]{36}$/u)
        expect(first.adoptionId).not.toBe(f.result.operationId)
        expect(JSON.stringify(result)).not.toContain(first.adoptionId)
        for (const patch of [
          { adoptionId: randomUUID() },
          { aiDraftExpiresAt: new Date(first.aiDraftExpiresAt!.getTime() + 1) },
        ]) {
          await expect(
            f.db.transaction((tx) =>
              tx.update(replies).set(patch).where(eq(replies.id, first.id)),
            ),
          ).rejects.toMatchObject({
            cause: expect.objectContaining({ message: 'Provider adoption is immutable' }),
          })
        }
        expect(first.detailBlocks).toHaveLength(2)
        expect(JSON.stringify(first.originWriter)).not.toMatch(
          /Marta|@example|parking charge|rk_ai|sentences/u,
        )
        expect(JSON.stringify(result)).not.toContain(f.result.operationId)
        expect(f.generation).toBeTruthy()
        expect(result.reply.measurementGenerationId).toBe(f.generation)
        expect(await f.a.api.command(accept, ctx)).toEqual(result)
        expect(await f.saved()).toEqual(first)
        expect(await f.row(f.root.id)).toMatchObject({ replyAdoptionDisposition: 'none' })
        expect(await f.row(f.result.operationId)).toMatchObject({
          replyAdoptionDisposition: 'adopted',
          adoptedReplyRevision: 1,
        })
        expect(
          (
            await f.db
              .select()
              .from(replyAiFrameReservations)
              .where(eq(replyAiFrameReservations.propertyId, f.env.property))
          )[0]!.adoptedAt,
        ).toBeInstanceOf(Date)
        const edit = {
          kind: 'text' as const,
          propertyId: accept.propertyId,
          reviewId: accept.reviewId,
          replyInputVersion: accept.replyInputVersion,
          expectedReply: { id: first.id, stateRevision: 1 },
          text: '  ' + accept.text + ' ',
          replyLanguageTag: 'en-Latn',
        }
        expect(await b.api.command(edit, ctx)).toMatchObject({
          reply: { stateRevision: 1, origin: 'provider' },
        })
        expect(await f.saved()).toEqual(first)
        const manual = await b.api.command(
          { ...edit, text: 'Please let us check.\n\n' + first.text },
          ctx,
        )
        expect(manual).toMatchObject({
          reply: {
            stateRevision: 2,
            origin: 'manual',
            measurementGenerationId: f.generation,
          },
          restoreReceipt: null,
        })
        expect(await f.row(f.result.operationId)).toMatchObject({
          replyAdoptionDisposition: 'invalidated',
        })
        expect((await f.saved())!.adoptionId).toBeNull()
        expect((await f.saved())!.detailBlocks).toHaveLength(2)
        await expect(b.api.command(accept, ctx)).rejects.toMatchObject({
          code: 'invalid_transition',
        })
      } finally {
        await f.close()
      }
    },
  )
  it('rejects substitutions and source, signer, actor, grant or operation drift before writing', async () => {
    const f = await writtenFixture(true)
    try {
      const { accept, ctx, b, db } = f
      for (const patch of [
        { requestKey: randomUUID() },
        { text: accept.text + '!' },
        { credential: accept.credential + 'x' },
        { replyInputVersion: randomUUID() },
        { kind: 'accept_local' as const },
        { expectedReply: { id: randomUUID(), stateRevision: 1 } },
      ])
        await expect(b.api.command({ ...accept, ...patch }, ctx)).rejects.toMatchObject({
          code: 'invalid_transition',
        })
      await expect(
        b.api.command(accept, { ...ctx, userId: 'different' as typeof ctx.userId }),
      ).rejects.toMatchObject({ code: 'invalid_transition' })
      f.authorize.mockResolvedValueOnce(false)
      await expect(b.api.command(accept, ctx)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
      for (const fault of [
        () =>
          db
            .update(contents)
            .set({ aiSourceByteLength: 19 })
            .where(eq(contents.reviewId, f.env.review)),
        () =>
          db
            .update(replyVoiceDetails)
            .set({ revision: 2 })
            .where(eq(replyVoiceDetails.id, f.signer)),
        () => f.env.fixture.changeConsent('move_reply_drafting_epoch', db),
        () => f.env.fixture.changeConsent('revoke', db),
        () =>
          db
            .update(aiOperations)
            .set({ sourceDigest: 'f'.repeat(64) })
            .where(eq(aiOperations.id, f.root.id)),
        () =>
          db
            .update(aiOperations)
            .set({ sourceDigest: 'e'.repeat(64) })
            .where(eq(aiOperations.id, f.writer.id)),
        () =>
          db
            .update(aiOperations)
            .set({ replyAdoptionDisposition: 'invalidated' })
            .where(eq(aiOperations.id, f.result.operationId)),
      ]) {
        await db.execute(sql.raw('SAVEPOINT fault'))
        await fault()
        await expect(b.api.command(accept, ctx)).rejects.toMatchObject({
          code: 'invalid_transition',
        })
        await db.execute(sql.raw('ROLLBACK TO SAVEPOINT fault'))
      }
      f.env.advance(600001)
      await expect(b.api.command(accept, ctx)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
      expect(
        await db.select().from(replies).where(eq(replies.reviewId, f.env.review)),
      ).toEqual([])
      expect((await f.row(f.result.operationId)).replyAdoptionDisposition).toEqual('none')
    } finally {
      await f.close()
    }
  })
})
