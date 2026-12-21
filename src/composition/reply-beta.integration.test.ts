// Rehearse a reviewed rollout with a real manager and existing consent. The
// rate limiter and paid transport are local doubles. PostgreSQL still decides
// membership, policy, admission, spend, settlement and adoption.
import { randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createAiExecutionAdmissionAdapter } from '#/contexts/ai/execution/ai-execution-admission.adapter.server'
import { createAiInProcessInference } from '#/contexts/ai/execution/ai-inprocess.adapter.server'
import { trialPolicy } from '#/contexts/ai/execution/ai-lane-admission-trial.test-fixtures'
import { stageDatabaseFixture } from '#/contexts/ai/execution/reply-stage.test-fixtures'
import { currentDraftAttempt } from '#/contexts/ai/reply/draft-attempt-check.server'
import { readDraftAuthority } from '#/contexts/ai/reply/draft-grant.server'
import { acceptance } from '#/contexts/ai/reply/draft-handoff.test-fixtures'
import { moneyDecision, moneyOutput } from '#/shared/ai-gateway/reply-stage.test-fixtures'
import {
  trialPublicKeys,
  trialService,
} from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { getEnv } from '#/shared/config/env'
import {
  aiOperations,
  aiOrganizationCostWindows,
  aiPropertyProcessingProfiles,
  materialReviewRevisions,
  member,
  merchantAiEnablement,
  properties,
  propertyAccessGrant,
  propertyPortalBrandProfiles,
  replies,
  replyPublicationAuthorizations,
  user,
} from '#/shared/db/schema'
import { connectDraftProperty } from '#/shared/db/testing/draft-property'
import { createAiBudgetControl } from '#/shared/db/ai/ai-budget'
import { createDatabase } from '#/shared/db'
import { getPool } from '#/shared/db/pool'
import { dropTestDatabase } from '#/shared/testing/drop-test-database'
import { ensureTestDatabase } from '#/shared/testing/test-db-setup'
import {
  acquireTestLease,
  validateTestDatabaseUrl,
  type TestLease,
} from '#/shared/testing/test-environment-lease'
import { userId } from '#/shared/domain/ids'
import { createOutboxRepository } from '#/shared/outbox/infrastructure/outbox-repository'
import type { DraftStart } from '#/shared/reply/draft-session'
import { GOOGLE_PROVIDER_FIXTURES_V1 } from '#/shared/testing/google-provider-identifiers-v1'
import { createHarnessFakes } from '#/shared/testing/server-function-fakes'
import { inProcessAdmissionClient } from './ai-egress-runtime'
import { wireAi } from './ai-wiring'
import { buildGoogleProviderAuthority } from './google-provider-authority'
import { buildIdentityPorts, wireIdentity } from './identity-wiring'
import { wireIntegration } from './integration-wiring'
import { wirePortal } from './portal-wiring'
import { wireProperty } from './property-wiring'
import { buildReplyDelivery } from './reply-delivery.server'
import { wireReview } from './review-wiring'
import { createCompositionRuntime } from './runtime'

type Fixture = Awaited<ReturnType<typeof stageDatabaseFixture>>

// Removing a pair must invalidate its open preview even with unchanged keys.
const keys = {
  REPLY_WEB_HMAC_KEYS: 'h1:' + randomBytes(32).toString('hex'),
  REPLY_WEB_SEAL_KEYS: 's1:' + randomBytes(32).toString('hex'),
}

// The handoff needs committed evidence and pooled reads. Authorisations are
// immutable, so the two web instances share one disposable migrated database.
let primary: TestLease
let secondary: TestLease
const target = new URL(getEnv().DATABASE_URL)
const databaseName = 'test_reply_' + randomUUID().replaceAll('-', '')
target.pathname = '/' + databaseName
validateTestDatabaseUrl(target.toString())
beforeAll(async () => {
  await ensureTestDatabase(target.toString())
  primary = await acquireTestLease(target.toString(), 5)
  secondary = await acquireTestLease(target.toString(), 3)
}, 90_000)
afterAll(async () => {
  await secondary?.release()
  await primary?.release()
  await dropTestDatabase(getPool(), databaseName)
}, 30_000)

function web(f: Fixture, pairs: string, pool = primary.pool) {
  const { nowDate: clock, now } = f
  const db = createDatabase(pool)
  const fakes = createHarnessFakes(clock)
  const bind = vi.fn(async () => 1)
  const runtime = createCompositionRuntime({
    db,
    pool,
    clock,
    env: {
      ...getEnv(),
      REPLY_DRAFTING_V3_PROPERTIES: pairs,
      ...keys,
    },
    redis: {
      eval: async (_script: string, count: number) =>
        count === 5 ? bind() : count === 4 ? 1 : [1, now(), ''],
    } as unknown as Redis,
    queue: fakes.queues.default,
    opsDomainEventsQueue: fakes.queues.opsDomainEvents,
    providers: { storage: fakes.storage, googleOAuth: fakes.googleOAuth },
    email: fakes.email.send,
  })
  const input = { ...runtime, outboxRepo: createOutboxRepository(db, clock) }
  const unused = (): never => {
    throw new Error('Unexpected non-drafting action')
  }
  const identity = wireIdentity(
    input,
    buildIdentityPorts(runtime),
    unused,
    unused,
    unused,
  )
  const property = wireProperty(input, identity)
  const portal = wirePortal(input, identity, property, unused)
  const google = buildGoogleProviderAuthority({
    ...runtime,
    identity: identity.authority,
    mode: 'refusing',
  })
  const integration = wireIntegration(input, property, portal, google, unused)
  const runtimePolicy = runtime.replyBeta.policyFor
  const budget = createAiBudgetControl({ idGen: randomUUID, now: clock })
  const reserved = vi.fn<(micros: number) => void>()
  const admission = inProcessAdmissionClient(
    createAiExecutionAdmissionAdapter({
      pool: runtime.pool,
      now: clock,
      runtimePolicy,
      currentReplyStage: currentDraftAttempt,
      budgetControl: {
        ...budget,
        async admitAiOperation(tx, request) {
          const result = await budget.admitAiOperation(tx, request)
          if (result.ok) reserved(result.reservedMicros)
          return result
        },
      },
    }),
  )
  const sent = vi.fn(async () => {})
  const answers = [moneyDecision, moneyOutput]
  const providers = {
    provenancePublicKeys: trialPublicKeys,
    inference: createAiInProcessInference({
      caller: 'web',
      nowEpochMillis: now,
      runtimePolicy,
      gateway: async () =>
        trialService({
          now,
          admission,
          runtimePolicy: runtimePolicy({ organizationId: f.org, propertyId: f.property }),
          answer: answers.shift(),
          afterSend: sent,
        }).gateway,
    }),
  }
  const delivery = buildReplyDelivery(
    runtime,
    identity,
    providers,
    trialPolicy({
      account: {
        ...trialPolicy({ usable: 4_000_000 }).account,
        interactiveReserveTokens: 850_000,
      },
    }),
  )
  const aiRuntime = { ...providers, delivery }
  const review = wireReview(input, identity, property, portal, integration, aiRuntime)
  const ai = wireAi(input, identity, property, portal, review, aiRuntime)
  return {
    api: ai.publicApi,
    policy: identity.policy.executionPolicy,
    editor: review.lookups.reply.readReplyEditor,
    reply: review.publicApi.reply,
    queue: fakes.queues.default,
    access: delivery?.ai.access,
    reserved,
    bind,
    sent,
    close: () => runtime.replyWebCredentials?.dispose(),
  }
}

async function setup(sample?: Parameters<typeof stageDatabaseFixture>[2]) {
  const f = await stageDatabaseFixture(
    'pilot-' + randomUUID(),
    86_400_000,
    sample,
    primary.pool,
  )
  const { db, org: organizationId, property: propertyId, review: reviewId } = f
  const scope = { organizationId, propertyId }
  const source = await connectDraftProperty(f, f.source)
  const actor = {
    organizationId,
    userId: userId(randomUUID()),
    role: 'PropertyManager',
  } as const
  const listed = web(f, organizationId + ':' + propertyId)
  const unlisted = web(f, organizationId + ':' + randomUUID())
  const close = async () => {
    listed.close()
    unlisted.close()
  }
  try {
    // A connection ID alone leaves the Property unbound. Identity requires
    // the same active Google binding the import workflow would establish.
    const binding =
      GOOGLE_PROVIDER_FIXTURES_V1['google-location-primary'].expectedSegments
    await db
      .update(properties)
      .set({
        googleBindingState: 'active',
        gbpAccountId: binding.accountId,
        gbpLocationId: binding.locationId,
      })
      .where(eq(properties.id, propertyId))
    await db.insert(user).values({
      id: actor.userId,
      name: 'Test Manager',
      email: actor.userId + '@example.test',
      emailVerified: true,
    })
    await db.insert(member).values({
      id: randomUUID(),
      userId: actor.userId,
      organizationId,
      role: 'admin',
      createdAt: f.nowDate(),
    })
    await db.insert(propertyPortalBrandProfiles).values({
      ...scope,
      id: randomUUID(),
      displayName: 'Example Hotel',
      version: 7,
      updatedBy: actor.userId,
      primaryColor: '#1D4ED8',
      backgroundColor: '#FFFFFF',
      textColor: '#111827',
    })
    const grant = (expiresAt?: Date) =>
      db.insert(propertyAccessGrant).values({
        ...scope,
        userId: actor.userId,
        createdBy: f.actor,
        expiresAt,
        createdAt: f.nowDate(),
        source: 'invitation',
      })
    const authority = (app: typeof listed) =>
      db.transaction((tx) =>
        readDraftAuthority(tx, app.access!, {
          actor,
          facts: { ...scope, sourceEpoch: 1 },
        }),
      )
    const request = async (): Promise<DraftStart> => {
      const shown = {
        propertyId,
        reviewId,
        replyInputVersion: source.replyInputVersion,
        expectedReply: null,
        observedCycle: null,
      }
      const screen = await listed.editor!(shown, actor)
      expect(screen.route).toBe('written')
      return {
        ...shown,
        v: 3,
        kind: 'start',
        nonce: randomUUID(),
        generation: 1,
        requestKey: randomUUID(),
        preparation: 'explicit',
        trigger: 'draft',
        voiceVersion: screen.voiceVersion,
        profileVersion: screen.profileVersion,
        catalogueVersion: screen.catalogueVersion,
        target: screen.defaultTarget,
        targetTag: screen.guestLanguage,
      }
    }
    const operations = () =>
      db
        .select()
        .from(aiOperations)
        .where(eq(aiOperations.propertyId, propertyId))
        .orderBy(aiOperations.draftStage)
    const saved = () => db.select().from(replies).where(eq(replies.reviewId, reviewId))
    const head = () =>
      db
        .select()
        .from(merchantAiEnablement)
        .where(eq(merchantAiEnablement.propertyId, propertyId))
    return {
      f,
      scope,
      actor,
      listed,
      unlisted,
      grant,
      authority,
      request,
      operations,
      saved,
      head,
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}

describe.sequential('Reply pilot through Identity, Review and AI', () => {
  it.each([
    [
      'bg-Cyrl',
      'Детето стъпи на парче стъкло до леглото и си поряза петата. Като светнахме с телефоните, отдолу се виждаха още парченца, явно е чупена чаша. Наложи се да ходим в спешното да му обработят крака. Проверете и под мебелите, преди да настаните следващите хора.',
    ],
    [
      'en-Latn',
      'Everyone at the desk was lovely. I cut my hand on the broken shower door in our room and needed stitches at the emergency room.',
    ],
  ])(
    'leaves a reported injury with emergency care to the manager before any call (%s)',
    async (languageCode, text) => {
      const t = await setup({ text, languageCode, rating: 5 })
      try {
        await t.grant()
        const request = await t.request()
        expect(
          await t.listed.api.draftSessions!.ordinary(request, t.actor),
        ).toMatchObject({ status: 'unavailable' })
        expect(t.listed.sent).not.toHaveBeenCalled()
        expect(t.listed.reserved).not.toHaveBeenCalled()
        expect(await t.operations()).toEqual([])
        expect(await t.saved()).toEqual([])
        expect(t.listed.queue.enqueuedJobs).toEqual([])
      } finally {
        await t.close()
      }
    },
  )

  it('uses the existing v2 grant only for an authorised manager with a current processing profile', async () => {
    const t = await setup()
    const { f, actor, scope, listed, unlisted } = t
    try {
      expect(await t.authority(listed)).toBeNull()
      await t.grant()
      const before = await t.head()
      expect(before).toMatchObject([
        {
          state: 'enabled',
          capabilityRuntimeProfileVersions: {
            reply_drafting: 'reply-drafting-runtime-v2',
          },
        },
      ])
      for (const [app, operationProfileVersion] of [
        [listed, 'reply-scenario-v1'],
        [unlisted, 'reply-suggestion-v2'],
      ] as const) {
        const consent = await app.api.readReplyDraftingConsent(scope, actor)
        expect(consent).toMatchObject({
          expectedFence: {
            recordedRuntimeProfileVersion: 'reply-drafting-runtime-v2',
            servedExecution: { operationProfileVersion },
          },
        })
        expect(
          await app.policy.decide({
            ...scope,
            principal: { kind: 'user', ctx: actor },
            action: 'ai.reply.generate',
            executionKind: 'interactive',
            now: f.nowDate(),
            consent: consent!,
          }),
        ).toMatchObject({ allowed: true, reason: 'allowed' })
      }
      expect(await t.authority(listed)).toMatchObject({
        grant: {
          authorizationLineageId: f.fixture.authorizationLineageId,
          replyDraftingEpoch: 1,
        },
        profile: { profileVersion: 1 },
      })
      expect(await t.authority(unlisted)).toBeNull()
      const command = await t.request()
      expect(await unlisted.api.draftSessions!.ordinary(command, actor)).toMatchObject({
        status: 'unavailable',
      })
      await f.db
        .update(aiPropertyProcessingProfiles)
        .set({ timezone: 'America/Chicago' })
        .where(eq(aiPropertyProcessingProfiles.propertyId, f.property))
      expect(await t.authority(listed)).toBeNull()
      expect(
        await listed.api.draftSessions!.ordinary(await t.request(), actor),
      ).toMatchObject({ status: 'unavailable' })
      expect(await t.operations()).toEqual([])
      expect(unlisted.sent).not.toHaveBeenCalled()
      expect(listed.sent).not.toHaveBeenCalled()
      expect(await t.head()).toEqual(before)
    } finally {
      await t.close()
    }
  })

  it('withholds classification when the manager has only five seconds of access', async () => {
    const t = await setup()
    const { f, actor, listed } = t
    try {
      await t.grant(new Date(f.start + 5_000))
      expect(await t.authority(listed)).not.toBeNull()
      const result = await listed.api.draftSessions!.ordinary(await t.request(), actor)
      expect(listed.sent).not.toHaveBeenCalled()
      expect(result).toMatchObject({ status: 'unavailable' })
      expect(
        await f.db
          .select()
          .from(aiOrganizationCostWindows)
          .where(eq(aiOrganizationCostWindows.organizationId, f.org)),
      ).toEqual([])
    } finally {
      await t.close()
    }
  })

  it.each([45_000, 44_999])(
    'requires 40 seconds of the %i ms manager grant after a five-second budget wait',
    async (lifetime) => {
      const t = await setup()
      const { f, actor, listed } = t
      try {
        await t.grant(new Date(f.start + lifetime))
        expect(await t.authority(listed)).not.toBeNull()
        // Move only the clock as the real SQL reservation returns. The grant
        // is still locked and unchanged, and the request has 65 seconds left.
        listed.reserved.mockImplementationOnce(() => f.advance(5_000))
        const result = await listed.api.draftSessions!.ordinary(await t.request(), actor)
        expect(listed.reserved.mock.calls[0]?.[0]).toBeGreaterThan(0)
        if (lifetime === 45_000) {
          expect(result).toMatchObject({ status: 'writer_preview' })
          expect(listed.sent).toHaveBeenCalledTimes(2)
          return
        }
        expect(await t.authority(listed)).not.toBeNull()
        expect(listed.sent).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'unavailable' })
        expect(await t.operations()).toMatchObject([
          {
            draftStage: 'classify',
            costWindowId: null,
            budgetReservedAt: null,
            budgetSettledAt: null,
            reservedMicros: 0,
            actualMicros: null,
          },
        ])
        expect(
          await f.db
            .select()
            .from(aiOrganizationCostWindows)
            .where(eq(aiOrganizationCostWindows.organizationId, f.org)),
        ).toEqual([])
      } finally {
        await t.close()
      }
    },
  )

  it.each([
    { lifetime: 45_000, elapsed: 5_000, allowed: true },
    { lifetime: 44_999, elapsed: 5_000, allowed: false },
    { lifetime: 40_001, elapsed: 40_001, allowed: false },
  ])(
    'requires 40 seconds of the $lifetime ms manager grant after a $elapsed ms admission commit',
    async ({ lifetime, elapsed, allowed }) => {
      const t = await setup()
      const { f, actor, listed } = t
      const committed = vi.fn(() => f.advance(elapsed))
      try {
        await t.grant(new Date(f.start + lifetime))
        // The reservation is inside the admission transaction. Returning its
        // client to the pool puts the delay after SQL checks but before fetch.
        listed.reserved.mockImplementationOnce(() => {
          primary.pool.once('release', committed)
        })
        const result = await listed.api.draftSessions!.ordinary(await t.request(), actor)
        expect(listed.reserved.mock.calls[0]?.[0]).toBeGreaterThan(0)
        expect(committed).toHaveBeenCalledOnce()
        if (allowed) {
          expect(committed).toHaveBeenCalledBefore(listed.sent)
          expect(listed.sent).toHaveBeenCalledTimes(2)
          expect(result).toMatchObject({ status: 'writer_preview' })
          return
        }
        expect(listed.sent).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'unavailable' })
        expect(await t.operations()).toMatchObject([
          {
            draftStage: 'classify',
            draftSettlement: 'released',
            actualMicros: 0,
            budgetSettledAt: expect.any(Date),
          },
        ])
        expect(
          await f.db
            .select()
            .from(aiOrganizationCostWindows)
            .where(eq(aiOrganizationCostWindows.organizationId, f.org)),
        ).toMatchObject([{ reservedMicros: 0, settledMicros: 0 }])
      } finally {
        primary.pool.off('release', committed)
        await t.close()
      }
    },
  )

  it.each([
    { elapsed: 18_000, allowed: true },
    { elapsed: 18_001, allowed: false },
    { elapsed: 41_000, allowed: false },
  ])(
    'requires 23 seconds of manager access after a $elapsed ms writer admission commit',
    async ({ elapsed, allowed }) => {
      const t = await setup()
      const { f, actor, listed } = t
      const committed = vi.fn(() => f.advance(elapsed))
      try {
        await t.grant(new Date(f.start + 41_000))
        // Let classification finish at the original time. Even at grant expiry
        // the request still has 29 seconds, enough for a writer with access.
        listed.sent.mockImplementationOnce(async () => {
          listed.reserved.mockImplementationOnce(() => {
            primary.pool.once('release', committed)
          })
        })
        const result = await listed.api.draftSessions!.ordinary(await t.request(), actor)
        expect(listed.reserved.mock.calls[1]?.[0]).toBeGreaterThan(0)
        expect(committed).toHaveBeenCalledOnce()
        if (allowed) {
          expect(listed.sent).toHaveBeenCalledTimes(2)
          expect(result).toMatchObject({ status: 'writer_preview' })
          return
        }
        expect(listed.sent).toHaveBeenCalledOnce()
        expect(result).toMatchObject({ status: 'unavailable' })
        const stages = await t.operations()
        expect(stages).toMatchObject([
          { draftStage: 'classify', draftSettlement: 'known_success' },
          {
            draftStage: 'write',
            draftSettlement: 'released',
            actualMicros: 0,
            budgetSettledAt: expect.any(Date),
          },
        ])
        const classifierCost = stages[0]?.actualMicros
        expect(classifierCost).toBeGreaterThan(0)
        expect(
          await f.db
            .select()
            .from(aiOrganizationCostWindows)
            .where(eq(aiOrganizationCostWindows.organizationId, f.org)),
        ).toMatchObject([{ reservedMicros: 0, settledMicros: classifierCost }])
      } finally {
        primary.pool.off('release', committed)
        await t.close()
      }
    },
  )

  it.each([0, 1, 2, 3])(
    'does not authorise a stale hold after %i successful preparation steps',
    async (checks) => {
      const t = await setup()
      const { listed, actor } = t
      try {
        await t.grant()
        for (let i = 0; i < checks; i++) listed.bind.mockResolvedValueOnce(1)
        listed.bind.mockResolvedValueOnce(0)
        const result = await listed.api.draftSessions!.ordinary(await t.request(), actor)
        expect(result).toMatchObject({ status: 'unavailable' })
        const sent = checks < 2 ? 0 : 1
        expect(listed.sent).toHaveBeenCalledTimes(sent)
        expect(listed.bind).toHaveBeenCalledTimes(checks + 1)
        const stages = await t.operations()
        expect(stages).toHaveLength(sent + 1)
        if (sent === 1)
          expect(stages[0]).toMatchObject({
            draftStage: 'classify',
            draftSettlement: 'known_success',
          })
        // Full admission succeeded. The permit exists, but the client failed
        // before spend authorization. Do not retry, repair or offer a template.
        expect(stages[sent]).toMatchObject({
          draftStage: sent === 0 ? 'classify' : 'write',
          executionAttempt: 1,
          failureCode: 'provider_unavailable',
          reservedMicros: 0,
          budgetReservedAt: null,
        })
        expect(await t.saved()).toEqual([])
        expect(t.listed.queue.enqueuedJobs).toEqual([])
      } finally {
        await t.close()
      }
    },
  )

  it('settles both stages on the original grant and fences an open preview on removal or revocation', async () => {
    const t = await setup()
    const { f, actor, listed, unlisted } = t
    try {
      await t.grant()
      const before = await t.head()
      const command = await t.request()
      const preview = await listed.api.draftSessions!.ordinary(command, actor)
      const rows = await t.operations()
      expect(rows).toMatchObject(
        ['reply-scenario-v1', 'reply-suggestion-v3'].map((operationProfileVersion) => ({
          operationProfileVersion,
          state: 'succeeded',
          draftSettlement: 'known_success',
          actorUserId: actor.userId,
          draftRequestKey: command.requestKey,
          authorizationLineageId: f.fixture.authorizationLineageId,
        })),
      )
      expect(preview).toMatchObject({ status: 'writer_preview', scenario: 'money' })
      if (preview.status !== 'writer_preview') throw new Error('Missing writer preview')
      expect(preview.text).toContain(moneyOutput.replyText)
      expect(await t.head()).toEqual(before)
      expect(await t.saved()).toEqual([])
      const accept = acceptance(command, preview)
      await expect(unlisted.reply.deliver(accept, actor)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
      await f.fixture.changeConsent('revoke')
      expect(await t.authority(listed)).toBeNull()
      await expect(listed.reply.deliver(accept, actor)).rejects.toMatchObject({
        code: 'invalid_transition',
      })
      expect(
        await listed.api.draftSessions!.ordinary(await t.request(), actor),
      ).toMatchObject({ status: 'unavailable' })
      expect(await t.saved()).toEqual([])
      expect(await t.operations()).toHaveLength(2)
      expect(listed.sent).toHaveBeenCalledTimes(2)
      expect(listed.bind).toHaveBeenCalledTimes(4)
      const confirmations = listed.bind.mock.invocationCallOrder
      const sends = listed.sent.mock.invocationCallOrder
      expect([...confirmations, ...sends].sort((a, b) => a - b)).toEqual([
        confirmations[0],
        confirmations[1],
        sends[0],
        confirmations[2],
        confirmations[3],
        sends[1],
      ])
    } finally {
      await t.close()
    }
  })

  it.each(['undo', 'approve'] as const)(
    'adopts on another web process before the manager chooses to %s',
    async (choice) => {
      const t = await setup()
      const { f, actor, listed } = t
      try {
        await t.grant()
        const command = await t.request()
        const preview = await listed.api.draftSessions!.ordinary(command, actor)
        if (preview.status !== 'writer_preview') throw new Error('Missing writer preview')
        expect(await t.saved()).toEqual([])
        expect(listed.queue.enqueuedJobs).toEqual([])
        const replica = web(f, f.org + ':' + f.property, secondary.pool)
        const db = createDatabase(secondary.pool)
        try {
          const { reply, queue } = replica
          const reviewId = f.review
          await db.insert(materialReviewRevisions).values({
            ...t.scope,
            reviewId,
            sourceEpoch: 1,
            revision: 1,
            normalizationVersion: 'legacy-unverified-v0',
            rating: f.source.rating,
          })
          const adopt = acceptance(command, preview)
          const ack = await reply.deliver(adopt, actor)
          expect(ack).toMatchObject({
            status: 'saved',
            predecessor: 'absent',
            reply: {
              status: 'draft',
              text: preview.text,
              origin: 'provider',
              stateRevision: 1,
            },
          })
          if (ack.status !== 'saved') throw new Error('Adoption refused')
          expect(await reply.deliver(adopt, actor)).toEqual(ack)
          expect(queue.enqueuedJobs).toEqual([])
          const id = ack.reply.id
          const expectedReply = { id, stateRevision: ack.reply.stateRevision }
          if (choice === 'undo') {
            await reply.delete({ reviewId, expectedReply }, actor)
            expect(await db.select().from(replies).where(eq(replies.id, id))).toEqual([])
            expect(queue.enqueuedJobs).toEqual([])
            return
          }
          const expectedInputVersion = command.replyInputVersion
          const pending = await reply.submit(
            { reviewId, expectedReply, expectedInputVersion },
            actor,
          )
          expect(pending.status).toBe('pending_approval')
          expect(queue.enqueuedJobs).toEqual([])
          const approve = {
            reviewId,
            expectedReply: { id, stateRevision: pending.stateRevision },
            expectedInputVersion,
          }
          await expect(
            reply.approve({ ...approve, expectedInputVersion: randomUUID() }, actor),
          ).rejects.toMatchObject({ code: 'invalid_transition' })
          expect(queue.enqueuedJobs).toEqual([])
          const approved = await reply.approve(approve, actor)
          expect(approved).toMatchObject({
            status: 'approved',
            publicationCycle: 1,
            publishedAt: null,
          })
          expect(
            await db
              .select()
              .from(replyPublicationAuthorizations)
              .where(eq(replyPublicationAuthorizations.replyId, id)),
          ).toMatchObject([
            {
              reviewedInputVersion: expectedInputVersion,
              adoptionId: expect.any(String),
              authorizedByUserId: actor.userId,
              publicationCycle: 1,
            },
          ])
          expect(queue.enqueuedJobs).toMatchObject([
            { name: 'publish-reply', data: { replyId: id, publicationCycle: 1 } },
          ])
        } finally {
          replica.close()
        }
      } finally {
        await t.close()
      }
    },
  )
})
