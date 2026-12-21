import { randomUUID } from 'node:crypto'
import Redis from 'ioredis'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { organizationId, propertyId, userId } from '#/shared/domain/ids'
import { aiAdmissionTrialWarmupMillis } from '../domain/admission-lanes'
import { startTrialObservation } from './ai-lane-admission-trial.server'
import type { AiAdmissionPort } from './ai-lane-admission.port.server'
import {
  ANALYSIS,
  DEPLOYMENT,
  LEGACY_DRAFT,
  LEGACY_DRAFT_DEPLOYMENT,
  TRIAL_NOW as NOW,
  WRITER,
  actionKeyOf,
  trialHarness,
  trialPolicy,
} from './ai-lane-admission-trial.test-fixtures'

const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'
const account = {
  quotaKey: 'openai-main',
  usableTokensPerMinute: 72,
  reservedOutsideTokensPerMinute: 0,
  interactiveReserveTokens: 32,
}
const analysis = {
  operationProfileVersion: ANALYSIS,
  providerDeploymentProfileVersion: DEPLOYMENT,
}
const busy = { ok: false, code: 'admission_busy', scope: 'global' }
type Request = Parameters<AiAdmissionPort['acquire']>[0]

const requests = [
  ['background analysis', { lane: 'background', ...analysis }],
  [
    'background staged draft',
    {
      lane: 'background',
      operationProfileVersion: WRITER,
      providerDeploymentProfileVersion: DEPLOYMENT,
      backgroundDraftActorUserId: userId('user-background-drafts'),
      actionKey: actionKeyOf('background-draft'),
    },
  ],
  ['on-demand analysis', { lane: 'interactive', headroom: 1, ...analysis }],
  ['unprofiled background work', { lane: 'background' }],
] satisfies Array<[string, Partial<Request>]>

describe('interactive account reserve (real Redis)', () => {
  const redis = new Redis(REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  })
  const trial = trialHarness(redis, trialPolicy({ account }))
  const admission = trial.adapter()
  const replica = trial.adapter()

  const holdAnalysis = async (at: number) => {
    for (let i = 0; i < 2; i++)
      expect(
        await trial.settle(admission, await trial.analysis({ at, admission })),
      ).toMatchObject({ ok: true })
  }

  const legacyReply = (at: number) =>
    admission.acquire({
      organizationId: trial.state.organization,
      propertyId: trial.state.property,
      lane: 'interactive',
      nowEpochMillis: at,
      operationProfileVersion: LEGACY_DRAFT,
      providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
    })

  beforeAll(async () => {
    await redis.connect()
  })

  beforeEach(async () => {
    await trial.clear()
    await trial.warm(admission)
  })

  afterAll(async () => {
    await trial.clear()
    await redis.quit()
  })

  it.each([
    { calls: 4, actions: 2, analyses: 1 },
    { calls: 3, actions: 3, analyses: 1 },
    { calls: 3, actions: 2, analyses: 1 },
    { calls: 12, actions: 6, analyses: 4 },
  ])(
    'protects the first draft under $calls calls and $actions actions',
    async ({ calls, actions, analyses }) => {
      const small = trialHarness(
        redis,
        trialPolicy({
          account: { ...account, usableTokensPerMinute: 500 },
          propertyInteractiveCallsPerMinute: calls,
          propertyInteractiveActionsPerMinute: actions,
        }),
      )
      const port = small.adapter()
      try {
        await small.warm(port)
        const onDemand = () =>
          small.analysis({ at: NOW, lane: 'interactive', admission: port })
        for (let i = 0; i < analyses; i++)
          expect(await small.settle(port, await onDemand())).toMatchObject({
            ok: true,
          })
        expect(await onDemand()).toMatchObject({
          ok: false,
          scope: 'property',
        })
        const first = await small.classifier({
          at: NOW,
          action: 'manager',
          admission: port,
        })
        expect(await small.settle(port, first)).toMatchObject({ ok: true })
        expect(
          await small.writer({ at: NOW, action: 'manager', admission: port }),
        ).toMatchObject({ ok: true })
      } finally {
        await small.clear()
      }
    },
  )

  it.each(['total', 'weights', 'holds', 'all', 'underpriced'] as const)(
    'blocks every sender after inconsistent live holds (%s) until recovery',
    async (lost) => {
      await holdAnalysis(NOW)
      if (lost === 'all')
        await redis.del(trial.keys.total, trial.keys.weights, trial.keys.holds)
      else if (lost === 'underpriced') await redis.set(trial.keys.total, '1')
      else await redis.del(trial.keys[lost])
      const refusal = { ok: false, code: 'admission_unavailable' }
      expect(await trial.analysis({ at: NOW + 1, admission: replica })).toMatchObject(
        refusal,
      )
      expect(await legacyReply(NOW + 2)).toMatchObject(refusal)
      expect(await trial.analysis({ at: NOW + 3, lane: 'interactive' })).toMatchObject(
        refusal,
      )
      const thaw = NOW + 1 + aiAdmissionTrialWarmupMillis(trialPolicy({ account }))
      expect(await trial.analysis({ at: thaw - 1 })).toMatchObject(refusal)
      expect(await redis.get(trial.keys.total)).toBeNull()
      expect(await redis.hmget(trial.keys.epoch, 'held', 'blockedUntil')).toEqual([
        '0',
        String(thaw),
      ])
      expect(await trial.settle(admission, await legacyReply(thaw))).toMatchObject({
        ok: true,
      })
      expect(await trial.classifier({ at: thaw, action: 'manager' })).toMatchObject({
        ok: true,
      })
    },
  )

  it('starts the cold clock without a provider request, hold or lease and leaves existing epochs untouched', async () => {
    await trial.clear()
    const policy = trialPolicy({ account })
    const start = () => startTrialObservation(redis, trial.keys.epoch, policy)
    const [seconds] = await redis.time()
    await Promise.all([start(), start()])
    const since = Number(await redis.hget(trial.keys.epoch, 'since'))
    expect(since).toBeGreaterThanOrEqual(Number(seconds) * 1000)
    expect(await trial.snapshot()).toEqual({})
    const ready = since + aiAdmissionTrialWarmupMillis(policy)
    expect(await trial.classifier({ at: ready - 1, action: 'early' })).toMatchObject({
      ok: false,
      code: 'admission_unavailable',
    })
    await start()
    expect(await trial.classifier({ at: ready, action: 'ready' })).toMatchObject({
      ok: true,
    })
    const protectedUntil = String(ready + 99000)
    await redis.hset(trial.keys.epoch, 'blockedUntil', protectedUntil)
    const before = await redis.hgetall(trial.keys.epoch)
    await startTrialObservation(redis, trial.keys.epoch, {
      ...policy,
      policyVersion: 'other',
    })
    expect(await redis.hgetall(trial.keys.epoch)).toEqual(before)
    expect(await trial.classifier({ at: ready + 1, action: 'blocked' })).toMatchObject({
      ok: false,
      code: 'admission_unavailable',
    })
  })

  it('distinguishes an empty first boot from detected loss', async () => {
    await trial.clear()
    expect(await trial.analysis({ at: NOW })).toMatchObject({ ok: true })
    expect(await trial.classifier({ at: NOW, action: 'manager' })).toMatchObject({
      ok: false,
      code: 'admission_unavailable',
    })
  })

  it('leaves room for Guest Voice and a final writer after two property drafts', async () => {
    const pilot = trialHarness(
      redis,
      trialPolicy({
        account: { ...account, usableTokensPerMinute: 500 },
        propertyInteractiveCallsPerMinute: 6,
      }),
    )
    const port = pilot.adapter()
    const click = (at: number) =>
      pilot.analysis({
        at,
        lane: 'interactive',
        headroom: 1,
        admission: port,
      })
    try {
      await pilot.warm(port)
      for (const action of ['first', 'second']) {
        for (const stage of [pilot.classifier, pilot.writer]) {
          const result = await stage({ at: NOW, action, admission: port })
          expect(await pilot.settle(port, result)).toMatchObject({ ok: true })
        }
      }
      expect(await pilot.settle(port, await click(NOW + 1))).toMatchObject({
        ok: true,
      })
      expect(await click(NOW + 2)).toMatchObject({
        ok: false,
        scope: 'property',
      })
      const repair = await pilot.writer({
        at: NOW + 3,
        action: 'second',
        already: true,
        admission: port,
      })
      expect(await pilot.settle(port, repair)).toMatchObject({ ok: true })
      expect(await click(NOW + 4)).toMatchObject({
        ok: false,
        scope: 'property',
      })
      expect(await redis.zcard(pilot.keys.propertyRate())).toBe(6)
    } finally {
      await pilot.clear()
    }
  })

  it('keeps a sibling property on the v2 analysis and draft limits while accounting for both properties', async () => {
    const sibling = propertyId(randomUUID())
    const policy = trialPolicy({
      account: { ...account, usableTokensPerMinute: 1000 },
      propertyInteractiveCallsPerMinute: 6,
    })
    const scoped = trialHarness(redis, policy)
    const port = scoped.adapter({
      usesReviewedDrafts: (scope) =>
        scope.organizationId === scoped.state.organization &&
        scope.propertyId === scoped.state.property,
    })
    const click = (property: typeof sibling) =>
      scoped.analysis({
        at: NOW,
        property,
        lane: 'interactive',
        headroom: 1,
        admission: port,
      })
    try {
      await scoped.warm(port)
      const pending = await Promise.all([click(sibling), click(sibling)])
      for (const claim of pending)
        expect(await scoped.settle(port, claim)).toMatchObject({ ok: true })
      for (let i = 2; i < 5; i++)
        expect(await scoped.settle(port, await click(sibling))).toMatchObject({
          ok: true,
        })
      expect(await click(sibling)).toMatchObject({ ok: false, scope: 'property' })
      for (let i = 0; i < 4; i++)
        expect(
          await scoped.settle(port, await click(scoped.state.property)),
        ).toMatchObject({ ok: true })
      expect(await click(scoped.state.property)).toMatchObject({
        ok: false,
        scope: 'property',
      })
      expect(await scoped.total()).toBe(90)
      expect(
        await scoped.classifier({
          at: NOW,
          property: sibling,
          action: 'outside',
          admission: port,
        }),
      ).toMatchObject({ ok: false, code: 'admission_unavailable' })
    } finally {
      await scoped.clear()
    }
  })

  it('keeps the last two organization calls for classification and writing', async () => {
    const other = trialHarness(
      redis,
      trialPolicy({ account: { ...account, usableTokensPerMinute: 500 } }),
    )
    const port = other.adapter()
    try {
      await other.warm(port)
      const onDemand = () =>
        other.analysis({
          at: NOW,
          lane: 'interactive',
          headroom: 1,
          property: propertyId(randomUUID()),
          admission: port,
        })
      for (let i = 0; i < 10; i++)
        expect(await other.settle(port, await onDemand())).toMatchObject({
          ok: true,
        })
      expect(await onDemand()).toMatchObject({
        ok: false,
        scope: 'organization',
      })
      expect(
        await other.settle(port, await other.classifier({ at: NOW, action: 'manager' })),
      ).toMatchObject({ ok: true })
      expect(await other.writer({ at: NOW, action: 'manager' })).toMatchObject({
        ok: true,
      })
    } finally {
      await other.clear()
    }
  })

  it('keeps a property concurrency slot free even without a headroom hint', async () => {
    expect(await trial.analysis({ at: NOW, lane: 'interactive' })).toMatchObject({
      ok: true,
    })
    expect(await trial.analysis({ at: NOW, lane: 'interactive' })).toMatchObject({
      ok: false,
      scope: 'property',
    })
    expect(await trial.classifier({ at: NOW, action: 'manager' })).toMatchObject({
      ok: true,
    })
  })

  it.each(requests)(
    'preserves both manager stages across tenants after denying %s',
    async (_label, request) => {
      await holdAnalysis(NOW)
      await holdAnalysis(NOW)

      await expect(
        replica.acquire({
          organizationId: organizationId(`org-${randomUUID()}`),
          propertyId: propertyId(randomUUID()),
          nowEpochMillis: NOW + 1,
          latestDispatchEpochMillis: NOW + 30_001,
          ...request,
        }),
      ).resolves.toMatchObject(busy)

      const classifier = await trial.classifier({
        at: NOW + 2,
        action: 'manager',
        admission,
      })
      expect(await trial.settle(admission, classifier)).toMatchObject({
        ok: true,
      })

      const writer = await trial.writer({
        at: NOW + 3,
        action: 'manager',
        admission,
      })
      expect(await trial.settle(admission, writer)).toMatchObject({ ok: true })
      await expect(legacyReply(NOW + 4)).resolves.toMatchObject(busy)
    },
  )

  it('fills only the unreserved share and reopens it at the exact dispatch-hold expiry', async () => {
    await holdAnalysis(NOW)
    await holdAnalysis(NOW)

    const expires = NOW + 30_000 + 60_000
    await expect(trial.analysis({ at: expires - 1, admission })).resolves.toMatchObject(
      busy,
    )
    await holdAnalysis(expires)
    await holdAnalysis(expires)
    await expect(trial.analysis({ at: expires, admission })).resolves.toMatchObject(busy)

    const reply = await legacyReply(expires)
    expect(await trial.settle(admission, reply)).toMatchObject({ ok: true })
    await expect(
      trial.classifier({ at: expires + 1, action: 'manager', admission }),
    ).resolves.toMatchObject(busy)
  })
})
