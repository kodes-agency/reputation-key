import { randomUUID } from 'node:crypto'
import Redis from 'ioredis'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest'
import { createReserveWrittenReplyFrame } from '#/contexts/reputation/library/scenario-frame.server'
import { createReserveAiFrame } from '#/contexts/reputation/library/ai-frame-reservation.server'
import { aiOperations } from '#/shared/db/schema'
import {
  stageRequest,
  moneyDecision,
  moneyOutput,
} from '#/shared/ai-gateway/reply-stage.test-fixtures'
import {
  digestRenderedReply,
  verifyReplyWriter,
} from '#/shared/reply/ai-reply-provenance'
import {
  trialService,
  trialPublicKeys,
} from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { AI_SOURCE_CANONICALIZER_PROFILE_V1 } from '#/shared/ai-review-source/ai-source-profile'
import { resolveVoice, BUILTIN_REPLY_VOICE } from '#/shared/reply-library/reply-voice'
import { EMPTY_SCENARIO_STATE } from '#/shared/reply-library/scenario-settings'
import {
  trialHarness,
  trialPolicy,
} from '#/contexts/ai/execution/ai-lane-admission-trial.test-fixtures'
import { stageDatabaseFixture } from '#/contexts/ai/execution/reply-stage.test-fixtures'
import { buildAiAdmissionTrialPolicy } from '#/contexts/ai/execution/account-token-budget.server'
import { createAiInProcessInference } from '#/contexts/ai/execution/ai-inprocess.adapter.server'
import {
  runWrittenReply,
  type WrittenReplySnapshot,
  type WrittenReplyIntent,
} from '#/contexts/ai/reply/written-reply.server'
import { inProcessAdmissionClient } from './ai-egress-runtime'

type Env = Awaited<ReturnType<typeof stageDatabaseFixture>>
const guestPayload = (raw: string) => JSON.parse(JSON.parse(raw).input[1].content)

function expectOpeningRotation(sent: readonly string[], openings: number[]) {
  const opening = guestPayload(sent[1]!).variation
  expect([0, 1, 2]).toContain(opening)
  expect(opening).not.toBe(openings.at(-1))
  openings.push(opening)
  if (sent.length === 3) expect(guestPayload(sent[2]!).variation).toBe(opening)
}

function snapshot(env: Env): WrittenReplySnapshot {
  const { binding, source } = stageRequest()
  const common = { organizationId: env.org, propertyId: env.property }
  return {
    actorUserId: env.actor,
    access: 'granted',
    accessExpiresAtEpochMillis: env.expires,
    urgentConflict: false,
    replyInputVersion: env.version,
    baseReplyStateRevision: 0,
    voiceVersion: 'b'.repeat(64),
    voiceVersions: { account: 2, property: 5 },
    observation: {
      ...common,
      kind: 'review',
      reviewId: env.review,
      text: source.text,
      sentences: source.sentences,
      rating: 5,
      languageCode: source.languageCode,
      reviewedAtEpochMillis: env.start,
      contentExpiresAtEpochMillis: env.expires,
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: 1,
      originalStatus: 'original_present',
    },
    brand: { version: 7, displayName: source.businessName },
    reviewerDisplayName: 'Camille Dupont',
    knownIdentities: ['Carol Hill'],
    googlePrimaryCategory: null,
    authorization: {
      ...common,
      ...AI_SOURCE_CANONICALIZER_PROFILE_V1,
      authorizationLineageId: env.fixture.authorizationLineageId,
      state: 'enabled',
      capabilities: ['reply_drafting'],
      authorizedSourceEpoch: 1,
      replyDraftingEpoch: 1,
      noticeVersion: binding.noticeVersion,
      noticeDigest: binding.noticeDigest,
      redactionProfileFamily: 'gbp-review-global-v1',
    },
    stopFence: env.claim().binding.stopFence,
    profile: {
      ...common,
      lifecycleState: 'active',
      sourceEpoch: 1,
      profileVersion: 1,
      processingRegion: 'global',
      routingPolicyVersion: 1,
      countryCode: 'US',
      timezone: 'America/New_York',
    },
    voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    state: {
      ...EMPTY_SCENARIO_STATE,
      details: [
        {
          id: '11000000-0000-4000-8100-000000000022',
          kind: 'signer',
          revision: 1,
          label: 'Manager',
          forms: { all: { name: 'Marta Blake', title: 'General Manager' } },
        },
        {
          id: '11000000-0000-4000-8100-000000000023',
          kind: 'contact',
          revision: 2,
          label: 'Desk',
          forms: { all: 'desk@example.test' },
        },
      ],
      rows: [
        {
          scenario: 'money',
          language: 'all',
          topic: 'base',
          settings: {
            register: 'formal',
            opening: 'regret',
            detail: 'specific',
            length: { min: 15, max: 40 },
            variety: true,
            contact: { action: 'use', value: '11000000-0000-4000-8100-000000000023' },
            signature: { action: 'use', value: '11000000-0000-4000-8100-000000000022' },
            closing: { action: 'omit' },
            greeting: { action: 'omit' },
            useFirstName: false,
          },
        },
      ],
    },
  }
}
function intent(env: Env): WrittenReplyIntent {
  return {
    requestKey: randomUUID(),
    organizationId: env.org,
    propertyId: env.property,
    actorUserId: env.actor,
    reviewId: env.review,
    sourceEpoch: 1,
    sourceRevision: 1,
    replyInputVersion: env.version,
    baseReplyStateRevision: 0,
    voiceVersion: 'b'.repeat(64),
    languageTag: 'en-Latn',
    admission: 'interactive',
  }
}

describe.sequential('Property replies through real operation, admission and settlement stores with an offline provider', () => {
  let env: Env
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  })
  const limits = buildAiAdmissionTrialPolicy(trialPolicy({ usable: 4_000_000 }))
  const trial = trialHarness(redis, limits)
  beforeAll(async () => {
    env = await stageDatabaseFixture('flow', 24 * 60 * 60 * 1000)
    await redis.connect()
  })
  beforeEach(async () => {
    env.setTime(env.start)
    await trial.clear()
    await trial.warm(undefined, env.start)
  })
  afterAll(async () => {
    await trial.clear()
    redis.disconnect()
    await env?.fixture.remove()
  })
  function example(
    answers: unknown[] = [moneyDecision, moneyOutput],
    afterAuthorize?: () => void,
  ) {
    const sent: string[] = []
    const progress: unknown[] = []
    const controller = new AbortController()
    const facts = snapshot(env)
    const input = intent(env)
    const client = inProcessAdmissionClient(env.authority)
    const responses = answers.map((answer) =>
      trialService({
        answer,
        now: env.now,
        admission: {
          ...client,
          authorize: async (...args) => {
            const grant = await client.authorize(...args)
            if (grant.status === 'authorized') afterAuthorize?.()
            return grant
          },
        },
      }),
    )
    const inference = createAiInProcessInference({
      caller: 'web',
      runtimePolicy: env.policy,
      nowEpochMillis: env.now,
      gateway: async () => {
        const response = responses.shift()
        if (!response) throw new Error('Unexpected call')
        return {
          execute: async (...args: Parameters<typeof response.gateway.execute>) => {
            const result = await response.gateway.execute(...args)
            sent.push(...response.sent)
            return result
          },
        }
      },
    })
    const read = vi.fn(async () => structuredClone(facts))
    const adapter = trial.adapter()
    const admission = {
      acquire: vi.fn(adapter.acquire),
      release: vi.fn(adapter.release),
    }
    const deps = {
      read,
      onDecision: vi.fn(async () => true),
      provenanceKeys: trialPublicKeys,
      reserveFrame: vi.fn(
        createReserveWrittenReplyFrame(createReserveAiFrame(env.db), Buffer.alloc(32, 7)),
      ),
      admission,
      now: env.now,
      id: randomUUID,
      inference,
      operations: env.operations,
      policy: env.policy,
      detector: { detect: () => ({ language: 'en', probability: 1, reliable: true }) },
      wait: vi.fn(async (ms: number) => {
        env.advance(ms)
      }),
    }
    const run = (opts: Partial<WrittenReplyIntent> = {}) =>
      runWrittenReply(deps, { ...input, ...opts }, controller.signal, (event) =>
        progress.push(event),
      )
    const rows = () =>
      env.db
        .select()
        .from(aiOperations)
        .where(eq(aiOperations.draftRequestKey, input.requestKey))
    return {
      deps,
      input,
      run,
      read,
      sent,
      progress,
      controller,
      facts,
      admission,
      rows,
    }
  }
  it.each([false, true])(
    'signs the chosen property frame for the actual writer and no other stage, repair %s',
    async (repair) => {
      const test = example(
        repair
          ? [
              moneyDecision,
              {
                ...moneyOutput,
                replyText: 'Hello, ' + moneyOutput.replyText.replace(/^We/u, 'we'),
              },
              moneyOutput,
            ]
          : undefined,
      )
      const delivery = {
        googleConnectionId: randomUUID(),
        baseReply: null,
        targetKind: 'review_language' as const,
      }
      Object.assign(test.facts, { delivery })
      const outcome = await test.run({ delivery })
      if (outcome.status !== 'checked' || !outcome.innerProof)
        throw Error('missing result')
      const verified = verifyReplyWriter(outcome.innerProof, trialPublicKeys)
      const rows = await test.rows()
      expect(verified).toMatchObject({
        operationId: outcome.operationId,
        classificationId: rows.find((r) => r.draftStage === 'classify')!.id,
        writerOperationId: rows.find((r) => r.draftStage === 'write')!.id,
        renderedSuggestionDigest: digestRenderedReply(outcome.text),
        requestKey: test.input.requestKey,
        replyInputVersion: env.version,
        frame: {
          scenario: 'money',
          topic: 'parking',
          versions: { account: 2, property: 5 },
          signer: { kind: 'directory', revision: 1 },
          contact: { kind: 'directory', revision: 2 },
        },
      })
      expect(outcome.operationId).toBe(
        rows.find((r) => r.draftStage === (repair ? 'repair' : 'write'))!.id,
      )
      expect(outcome.text).toContain('Marta Blake')
      expect(test.sent.join('')).not.toMatch(
        /Marta|@example|signerDigest|assembly|effectiveDigest/u,
      )
    },
  )
  it('stops a stale selection before classification and refuses to replace an acknowledged signature before writing', async () => {
    const test = example()
    const delivery = {
      googleConnectionId: randomUUID(),
      baseReply: { id: randomUUID(), stateRevision: 4 },
      targetKind: 'review_language' as const,
    }
    expect(await test.run({ delivery })).toMatchObject({ status: 'manual' })
    expect(test.sent).toHaveLength(0)
    const shorter = {
      predecessor: randomUUID(),
      cap: 15,
      signerDigest: 'a'.repeat(64),
      signOff: 0,
    }
    Object.assign(test.facts, { delivery, acknowledgedShorter: shorter })
    const result = await test.run({ delivery, shorter })
    expect(result).toMatchObject({ status: 'manual', code: 'shorter_unavailable' })
    expect(test.sent).toHaveLength(1)
    expect((await test.rows()).map((row) => row.draftStage)).toEqual(['classify'])
  })
  it.each([false, true])(
    'runs six distinct actions at registered weights, including contention from an early repair (%s)',
    async (repair) => {
      let completed = 0,
        calls = 0
      const openings: number[] = []
      for (let index = 0; index < 6; index++) {
        env.setTime(env.start + index * 10_000)
        const firstRepair = index === 0 && repair
        const test = firstRepair
          ? example([
              moneyDecision,
              {
                ...moneyOutput,
                replyText: 'Hello, ' + moneyOutput.replyText.replace(/^We/, 'we'),
              },
              moneyOutput,
            ])
          : example()
        const blocked = repair && index === 5
        const outcome = await test.run()
        expect(outcome.status).toBe(blocked ? 'manual' : 'checked')
        expect(test.deps.wait).not.toHaveBeenCalled()
        expect(test.sent).toHaveLength(blocked ? 0 : firstRepair ? 3 : 2)
        if (!blocked) expectOpeningRotation(test.sent, openings)
        calls += test.sent.length
        if (outcome.status === 'checked') completed++
        const rows = await test.rows()
        if (blocked)
          expect(rows).toMatchObject([
            { draftStage: 'classify', state: 'failed', actualMicros: null },
          ])
        else
          expect(
            rows.every((row) => row.actualMicros! > 0 && row.budgetSettledAt !== null),
          ).toBe(true)
        // A replay at the same instant is free, even at the last slot.
        expect(await test.run()).toMatchObject({ status: 'existing' })
      }
      expect([completed, calls]).toEqual(repair ? [5, 11] : [6, 12])
      expect(new Set(openings.slice(0, 3)).size).toBe(3)
      const classifier = limits.operations.find(
        (op) => op.role === 'classifier',
      )!.weightTokens
      const writer = limits.operations.find((op) => op.role === 'writer')!.weightTokens
      expect(await trial.total()).toBe(completed * classifier + 6 * writer)
      expect(await redis.zcard(trial.keys.actions(env.property))).toBe(completed)
      expect(await redis.zcard(trial.keys.propertyRate(env.property))).toBe(calls)
      const seventh = example()
      expect(await seventh.run()).toMatchObject({ status: 'manual' })
      expect(seventh.sent).toHaveLength(0)
    },
  )
  it('retains the classifier charge alone if a concurrent Guest voice reservation takes the writer capacity', async () => {
    const classifier = limits.operations.find(
      (op) => op.role === 'classifier',
    )!.weightTokens
    const analysis = limits.operations.find(
      (op) => op.operationProfileVersion === 'review-analysis-v3',
    )!.weightTokens
    const budget = classifier + analysis
    const contested = trialHarness(
      redis,
      buildAiAdmissionTrialPolicy(trialPolicy({ usable: budget })),
    )
    const replica = contested.adapter()
    const other = contested.adapter()
    try {
      await contested.warm(replica, env.start)
      const test = example([moneyDecision])
      let competed = false
      test.admission.acquire.mockImplementation(async (request) => {
        if (request.operationProfileVersion === 'reply-suggestion-v3') {
          const grant = await contested.analysis({ at: env.now(), admission: other })
          competed = grant.ok
          await contested.settle(other, grant)
        }
        return replica.acquire(request)
      })
      test.admission.release.mockImplementation(replica.release)
      expect(await test.run()).toMatchObject({ status: 'manual' })
      expect(competed).toBe(true)
      expect(test.sent).toHaveLength(1)
      expect(test.deps.wait).not.toHaveBeenCalled()
      const rows = await test.rows()
      expect(rows).toHaveLength(2)
      const first = rows.find((row) => row.draftStage === 'classify')
      expect(first).toMatchObject({
        state: 'succeeded',
        draftSettlement: 'known_success',
        deliveredAt: null,
      })
      expect(first?.actualMicros).toBeGreaterThan(0)
      expect(rows.find((row) => row.draftStage === 'write')).toMatchObject({
        state: 'failed',
        draftSettlement: null,
        actualMicros: null,
        deliveredAt: null,
      })
      expect(await contested.total()).toBe(budget)
      expect(await test.run()).toMatchObject({ status: 'existing' })
      expect(test.sent).toHaveLength(1)
      expect(test.admission.acquire).toHaveBeenCalledTimes(2)
    } finally {
      await contested.clear()
    }
  })
  it('keeps the approved fixed opening when this property turns variety off', async () => {
    const test = example()
    Object.assign(test.facts.state.rows[0]!.settings, { variety: false })
    expect(await test.run()).toMatchObject({ status: 'checked' })
    expect(guestPayload(test.sent[1]!)).toMatchObject({
      variation: 0,
      style: { variety: false },
    })
  })
  it('does not send a writer when the verified scenario has no reservable local parts', async () => {
    const test = example()
    test.deps.reserveFrame.mockResolvedValueOnce(null)
    expect(await test.run()).toMatchObject({ status: 'manual' })
    expect(test.sent).toHaveLength(1)
    expect(test.admission.acquire).toHaveBeenCalledOnce()
  })
  it('stops before choosing a frame when the current decision check refuses', async () => {
    const test = example()
    test.deps.onDecision.mockResolvedValueOnce(false)
    expect(await test.run()).toMatchObject({ status: 'manual' })
    expect(test.deps.onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ case: 'money' }),
      expect.any(String),
    )
    expect(test.deps.reserveFrame).not.toHaveBeenCalled()
    expect(test.sent).toHaveLength(1)
    expect(test.admission.acquire).toHaveBeenCalledOnce()
  })
  it('charges one classifier and writer for a double charge at five stars and assembles the confirmed parts only after checking', async () => {
    const test = example()
    const result = await test.run()
    expect(result).toMatchObject({
      status: 'checked',
      case: 'money',
      stage: 'write',
      text: expect.stringContaining(moneyOutput.replyText),
    })
    if (result.status !== 'checked') throw new Error('expected a checked internal result')
    expect(result.text).toContain('General Manager')
    expect(result.text).toContain('desk@example.test')
    expect(result.text).not.toMatch(/glad|wonderful|😊|💛/u)
    expect(test.sent).toHaveLength(2)
    expect(test.sent.join('')).not.toMatch(
      /Marta Blake|General Manager|desk@example|Camille Dupont|Example Hotel|Carol Hill/,
    )
    expect(test.progress).toEqual([
      { step: 'reading' },
      { step: 'checking' },
      { step: 'writing' },
      { step: 'checking' },
    ])
    expect(result).not.toHaveProperty('provenanceToken')
    const rows = await test.rows()
    expect(rows).toHaveLength(2)
    expect(new Set(rows.map((r) => r.expiresAt.getTime()))).toEqual(
      new Set([env.start + 15 * 60_000]),
    )
    expect(new Set(rows.map((r) => r.draftDeadlineEpochMillis))).toEqual(
      new Set([env.start + 70_000]),
    )
    expect(
      rows.every(
        (r) =>
          r.actualMicros! > 0 &&
          r.draftSettlement === 'known_success' &&
          r.state === 'succeeded' &&
          r.deliveredAt === null,
      ),
    ).toBe(true)
    expect(JSON.stringify(rows)).not.toMatch(
      /Marta|charged twice|parking|worry|General Manager|avoidSpans|sentences/,
    )
    expect(test.admission.release).toHaveBeenCalledTimes(2)
    expect(await test.run()).toMatchObject({ status: 'existing' })
    expect(await test.run({ includeContact: false })).toMatchObject({
      status: 'manual',
    })
    expect(test.admission.acquire).toHaveBeenCalledTimes(2)
  })
  it('allows exactly one settled style repair with no rejected answer sent back', async () => {
    const rejected = {
      ...moneyOutput,
      replyText: 'Hello, ' + moneyOutput.replyText.replace(/^We/, 'we'),
    }
    const test = example([moneyDecision, rejected, moneyOutput])
    const result = await test.run()
    const trace = (await test.rows()).map((row) => [
      row.draftStage,
      row.state,
      row.failureCode,
      row.draftSettlement,
      row.draftEligibleFaults,
    ])
    expect(result, JSON.stringify(trace)).toMatchObject({
      status: 'checked',
      stage: 'repair',
    })
    expect(test.sent).toHaveLength(3)
    expect(test.deps.reserveFrame).toHaveBeenCalledTimes(1)
    expect(JSON.parse(test.sent[2]!).input[0]).toEqual(JSON.parse(test.sent[1]!).input[0])
    expect(guestPayload(test.sent[2]!)).toEqual({
      ...guestPayload(test.sent[1]!),
      faults: ['greeting'],
    })
    expect(test.sent[2]).toContain('greeting')
    expect(test.sent[2]).not.toContain('Hello, we')
    expect(test.admission.release).toHaveBeenCalledTimes(3)
    const rows = await test.rows()
    expect(rows.find((r) => r.draftStage === 'write')).toMatchObject({
      state: 'failed',
      draftEligibleFaults: ['greeting'],
    })
    expect(rows.find((r) => r.draftStage === 'repair')?.repairParentOperationId).toBe(
      rows.find((r) => r.draftStage === 'write')?.id,
    )
    const second = example([moneyDecision, rejected, rejected])
    expect(await second.run()).toMatchObject({ status: 'manual' })
    expect(second.sent).toHaveLength(3)
  })
  it('stops on review, access or settings changes and a cancellation between stages', async () => {
    for (const kind of ['source', 'access', 'voice', 'cancel', 'urgent', 'late']) {
      const test = example()
      test.read.mockImplementation(async () => {
        const state = structuredClone(test.facts)
        if (test.sent.length > 0) {
          switch (kind) {
            case 'source':
              return { ...state, replyInputVersion: randomUUID() }
            case 'access':
              return { ...state, access: 'denied' }
            case 'voice':
              return { ...state, voiceVersion: 'c'.repeat(64) }
            case 'cancel':
              test.controller.abort()
              break
            case 'urgent':
              return { ...state, urgentConflict: true }
            case 'late':
              env.advance(47_001)
              break
          }
        }
        return state
      })
      expect(await test.run(), kind).toMatchObject({ status: 'manual' })
      expect(test.sent, kind).toHaveLength(1)
      expect(test.admission.release).toHaveBeenCalledTimes(1)
    }
  })
  it('blocks an unsupported override, unverified decision or hard safety error', async () => {
    const override = example()
    expect(await override.run({ override: 'praise' })).toMatchObject({
      status: 'manual',
    })
    expect(override.sent).toHaveLength(1)
    const invalid = example([{ ...moneyDecision, primary: [900] }])
    expect(await invalid.run()).toMatchObject({ status: 'manual' })
    expect(invalid.sent).toHaveLength(1)
    const privateGreeting = example([
      moneyDecision,
      { ...moneyOutput, replyText: 'Hello, Marta Blake. ' + moneyOutput.replyText },
    ])
    expect(await privateGreeting.run()).toMatchObject({ status: 'manual' })
    expect(privateGreeting.sent).toHaveLength(2)
    const promise = example([
      moneyDecision,
      {
        ...moneyOutput,
        replyText:
          'We are sorry about the parking charge. We will refund the full amount by Friday.',
      },
    ])
    expect(await promise.run()).toMatchObject({ status: 'manual' })
    expect(promise.sent).toHaveLength(2)
  })
  it('sends nothing for absent, translated-only, very short, unsupported or expired sources', async () => {
    for (const source of [
      { originalStatus: 'no_comment' as const, text: null },
      { originalStatus: 'original_unavailable' as const, text: null },
      { text: 'Great!' },
      { text: '?!!' },
      { text: '🙂' },
      { text: 'x'.repeat(17000) },
      { languageCode: 'de-DE' },
      { contentExpiresAtEpochMillis: env.start + 39_999 },
    ]) {
      const test = example()
      Object.assign(test.facts.observation, source)
      expect(await test.run()).not.toMatchObject({ status: 'checked' })
      expect(test.admission.acquire).not.toHaveBeenCalled()
      expect(await test.rows()).toHaveLength(0)
    }
  })
  it('requires numbered original evidence before even deciding which guest language to use', async () => {
    const wrapped = stageRequest(
      'classify',
      '(Translated by Google) Fantastic\n\n(Original)\nThe room was great. I was charged twice for parking.',
    )
    for (const source of [
      { sentences: undefined },
      { sentences: [{ number: 1, text: 'Someone else wrote this.' }] },
      { text: wrapped.source.text, sentences: wrapped.source.sentences },
    ]) {
      const test = example()
      Object.assign(test.facts.observation, source)
      const detector = vi.spyOn(test.deps.detector, 'detect')
      expect(await test.run()).toMatchObject({ status: 'manual' })
      expect(detector).not.toHaveBeenCalled()
      expect(test.admission.acquire).not.toHaveBeenCalled()
      expect(await test.rows()).toHaveLength(0)
    }
  })
  it('bounds waiting by access, the original deadline and one interactive allowance across stages', async () => {
    for (const [slack, wait, allowed] of [
      [4_000, 4_000, true],
      [4_000, 4_001, false],
      [399, 400, false],
    ] as const) {
      const test = example()
      env.setTime(env.start)
      const accessExpiresAtEpochMillis = env.start + 40_000 + slack
      Object.assign(test.facts, { accessExpiresAtEpochMillis })
      test.admission.acquire.mockResolvedValueOnce({
        ok: false,
        code: 'admission_busy',
        retryAfterEpochMillis: env.start + wait,
        scope: 'property',
      })
      const result = await test.run()
      expect(result.status).toBe(allowed ? 'checked' : 'manual')
      expect(test.deps.wait).toHaveBeenCalledTimes(allowed ? 1 : 0)
      expect(test.sent).toHaveLength(allowed ? 2 : 0)
      const operations = await test.rows()
      expect(
        operations.every(
          (row) => row.draftDeadlineEpochMillis === accessExpiresAtEpochMillis,
        ),
      ).toBe(true)
      if (!allowed) expect(operations[0]!.state).toBe('failed')
    }
    const test = example()
    const original = test.admission.acquire.getMockImplementation()!
    test.admission.acquire
      .mockResolvedValueOnce({
        ok: false,
        code: 'admission_busy',
        scope: 'property',
        retryAfterEpochMillis: env.now() + 3_000,
      })
      .mockImplementationOnce(original)
      .mockImplementationOnce(async () => ({
        ok: false,
        code: 'admission_busy',
        scope: 'property',
        retryAfterEpochMillis: env.now() + 1_001,
      }))
    expect(await test.run()).toMatchObject({ status: 'manual' })
    expect(test.sent).toHaveLength(1)
    expect(test.deps.wait).toHaveBeenCalledTimes(1)
  })
  it('neither waits nor spends a second time on a busy background action', async () => {
    const test = example()
    test.admission.acquire.mockResolvedValueOnce({
      ok: false,
      code: 'admission_busy',
      scope: 'organization',
      retryAfterEpochMillis: env.now() + 1,
    })
    expect(await test.run({ admission: 'background' })).toMatchObject({
      status: 'manual',
    })
    expect(await test.run()).toMatchObject({ status: 'existing' })
    expect(test.admission.acquire).toHaveBeenCalledTimes(1)
    expect(test.admission.acquire).toHaveBeenCalledWith(
      expect.objectContaining({
        backgroundDraftActorUserId: env.actor,
        lane: 'background',
      }),
    )
    expect(test.deps.wait).not.toHaveBeenCalled()
    expect(test.sent).toHaveLength(0)
  })
  it('rejects a stale shorter request and changes to a matching request key', async () => {
    const test = example()
    const shorter = { predecessor: randomUUID(), cap: 25 }
    expect(await test.run({ shorter })).toMatchObject({ status: 'manual' })
    expect(test.admission.acquire).not.toHaveBeenCalled()
    Object.assign(test.facts, { acknowledgedShorter: shorter })
    expect(await test.run({ shorter })).toMatchObject({ status: 'checked' })
    expect(await test.run()).toMatchObject({ status: 'manual' })
    expect(test.sent).toHaveLength(2)
  })
  it('releases the committed reservation and account weight if a valid permit arrives after expiry', async () => {
    const test = example([moneyDecision], () => env.advance(70_000))
    expect(await test.run()).toMatchObject({ status: 'manual' })
    expect(test.sent).toHaveLength(0)
    expect(await test.rows()).toMatchObject([
      { draftSettlement: 'released', actualMicros: 0, state: 'failed' },
    ])
    expect(test.admission.release).toHaveBeenCalledWith(
      expect.objectContaining({ dispatch: 'not_sent' }),
    )
    expect(await trial.total()).toBe(0)
  })
  it('does not send stale results after writing even when the spend has already settled', async () => {
    const test = example()
    test.read.mockImplementation(async () => ({
      ...test.facts,
      urgentConflict: test.sent.length === 2,
    }))
    expect(await test.run()).toMatchObject({ status: 'manual' })
    expect(test.sent).toHaveLength(2)
    expect(
      (await test.rows()).every((r) => r.actualMicros! > 0 && r.deliveredAt === null),
    ).toBe(true)
  })
})
