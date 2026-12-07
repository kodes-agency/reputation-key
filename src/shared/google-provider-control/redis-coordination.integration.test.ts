import { describe, expect, it } from 'vitest'
import type { GoogleQuotaPolicy } from './quota-coordinator'
import {
  GOOGLE_QUOTA_POLICIES,
  createRedisGoogleInFlightCoordinator,
  createRedisGoogleQuotaCoordinator,
} from './quota-coordinator'
import { useGoogleCoordinationRedis } from '#/shared/testing/google-coordination-redis'

const fingerprint = (character: string) => character.repeat(64)
const quotaKey = {
  credentialFingerprint: fingerprint('a'),
  projectFingerprint: fingerprint('b'),
  endpointClass: 'account-management' as const,
  organizationId: 'organization-1',
  initiatorUserId: 'user-1',
  connectionId: 'connection-1',
  propertyId: null,
}

const discoveryPolicy: GoogleQuotaPolicy = {
  requestClass: 'discovery',
  buckets: [
    {
      id: 'endpoint-second',
      scope: 'endpoint',
      capacity: 2,
      refillTokens: 60,
      refillIntervalMs: 60_000,
    },
  ],
  inFlightScope: 'endpoint',
  maxInFlight: 1,
  leaseMs: 1_000,
  maxWaitMs: 0,
}

describe('Redis Google provider coordination', () => {
  const testRedis = useGoogleCoordinationRedis()

  it('paces quota globally across coordinator instances sharing one Redis port', async () => {
    let nowMs = 1_000
    const redis = testRedis.create()
    const create = () =>
      createRedisGoogleQuotaCoordinator({
        redis,
        nowMs: () => nowMs,
        policyId: 'google-discovery-read-v1',
        policy: discoveryPolicy,
      })
    const firstReplica = create()
    const secondReplica = create()

    await expect(firstReplica.acquire(quotaKey, 2, 5_000)).resolves.toEqual({
      ok: true,
      remaining: 0,
    })
    await expect(secondReplica.acquire(quotaKey, 1, 5_000)).resolves.toEqual({
      ok: false,
      code: 'quota_exhausted',
      retryAfterMs: 1_000,
      refusedBucket: 'endpoint-second',
    })
    nowMs = 2_000
    await expect(secondReplica.acquire(quotaKey, 1, 5_000)).resolves.toEqual({
      ok: true,
      remaining: 0,
    })
  })

  it('acquires every policy bucket atomically and preserves global tokens on denial', async () => {
    const redis = testRedis.create()
    const policy: GoogleQuotaPolicy = {
      ...discoveryPolicy,
      buckets: [
        {
          id: 'endpoint-second',
          scope: 'endpoint',
          capacity: 10,
          refillTokens: 1,
          refillIntervalMs: 60_000,
        },
        {
          id: 'connection-minute',
          scope: 'connection',
          capacity: 1,
          refillTokens: 1,
          refillIntervalMs: 60_000,
        },
      ],
    }
    const quota = createRedisGoogleQuotaCoordinator({
      redis,
      nowMs: () => 1_000,
      policyId: 'atomic-test-v1',
      policy,
    })

    await expect(quota.acquire(quotaKey, 1, 10_000)).resolves.toMatchObject({
      ok: true,
    })
    await expect(quota.acquire(quotaKey, 1, 10_000)).resolves.toMatchObject({
      ok: false,
      code: 'deadline_exceeded',
    })
    const endpointBucket = (await redis.quotaBuckets()).find(({ binding }) =>
      binding.includes('endpoint'),
    )
    expect(endpointBucket?.tokens).toBe(9_000_000)
  })

  it('refills every bucket only up to capacity after intervening consumption', async () => {
    let nowMs = 1_000
    const redis = testRedis.create()
    const policy: GoogleQuotaPolicy = {
      ...discoveryPolicy,
      buckets: [
        discoveryPolicy.buckets[0]!,
        {
          id: 'connection-minute',
          scope: 'connection',
          capacity: 2,
          refillTokens: 1,
          refillIntervalMs: 60_000,
        },
      ],
    }
    const create = () =>
      createRedisGoogleQuotaCoordinator({
        redis,
        nowMs: () => nowMs,
        policyId: 'refill-test-v1',
        policy,
      })
    const first = create()
    const other = create()
    await expect(first.acquire(quotaKey, 2, 10_000)).resolves.toEqual({
      ok: true,
      remaining: 0,
    })
    nowMs += 500
    await expect(other.acquire(quotaKey, 1, 10_000)).resolves.toMatchObject({ ok: false })
    nowMs += 120_000
    await expect(other.acquire(quotaKey, 2, nowMs + 1_000)).resolves.toEqual({
      ok: true,
      remaining: 0,
    })
    await expect(first.acquire(quotaKey, 1, nowMs + 1_000)).resolves.toMatchObject({
      ok: false,
    })
  })

  it('never refills the same interval twice when callers disagree about the time', async () => {
    let nowMs = 100_000
    const redis = testRedis.create()
    const create = () =>
      createRedisGoogleQuotaCoordinator({
        redis,
        nowMs: () => nowMs,
        policyId: 'clock-skew-test-v1',
        policy: discoveryPolicy,
      })
    const web = create()
    const worker = create()
    await expect(web.acquire(quotaKey, 2, nowMs + 1_000)).resolves.toEqual({
      ok: true,
      remaining: 0,
    })
    // A process whose clock runs 30 s behind asks: nothing has refilled for it.
    nowMs = 70_000
    await expect(worker.acquire(quotaKey, 1, nowMs + 1_000)).resolves.toMatchObject({
      ok: false,
    })
    // One second after the first call, by the first process's clock: exactly
    // one token has refilled. Had the slow call moved the stored time back to
    // 70 s, this would refill the bucket to capacity.
    nowMs = 101_000
    await expect(web.acquire(quotaKey, 2, nowMs + 1_000)).resolves.toMatchObject({
      ok: false,
    })
    await expect(web.acquire(quotaKey, 1, nowMs + 1_000)).resolves.toEqual({
      ok: true,
      remaining: 0,
    })
  })

  it('keeps quota spent when an unanswered acquisition is replayed', async () => {
    const storage = testRedis.create()
    let replay = true
    const quota = createRedisGoogleQuotaCoordinator({
      redis: {
        eval: async (script, numberOfKeys, ...args) => {
          const reply = await storage.eval(script, numberOfKeys, ...args)
          if (replay) {
            replay = false
            return storage.eval(script, numberOfKeys, ...args)
          }
          return reply
        },
      },
      nowMs: () => 1_000,
      policyId: 'acquire-replay-v1',
      policy: {
        ...discoveryPolicy,
        buckets: discoveryPolicy.buckets.map((bucket) => ({ ...bucket, capacity: 3 })),
      },
    })
    await expect(quota.acquire(quotaKey, 1, 10_000)).resolves.toEqual({
      ok: true,
      remaining: 1,
    })
    await expect(quota.acquire(quotaKey, 1, 10_000)).resolves.toEqual({
      ok: true,
      remaining: 0,
    })
    await expect(quota.acquire(quotaKey, 1, 10_000)).resolves.toMatchObject({ ok: false })
  })

  it('does not partially debit on a bucket binding collision', async () => {
    const redis = testRedis.create()
    const policy: GoogleQuotaPolicy = {
      ...discoveryPolicy,
      buckets: [
        discoveryPolicy.buckets[0]!,
        {
          id: 'connection-minute',
          scope: 'connection',
          capacity: 2,
          refillTokens: 1,
          refillIntervalMs: 60_000,
        },
      ],
    }
    const quota = createRedisGoogleQuotaCoordinator({
      redis,
      nowMs: () => 1_000,
      policyId: 'collision-test-v1',
      policy,
    })
    await quota.acquire(quotaKey, 1, 10_000)
    await redis.rebindBucket(1, 'different-binding')
    await expect(quota.acquire(quotaKey, 1, 10_000)).resolves.toEqual({
      ok: false,
      code: 'key_collision',
      retryAfterMs: 0,
    })
    expect((await redis.quotaBuckets()).map((bucket) => bucket.tokens)).toEqual([
      1_000_000, 1_000_000,
    ])
  })

  it('fails closed when Redis is down and rejects invalid costs', async () => {
    const redis = testRedis.create()
    const quota = createRedisGoogleQuotaCoordinator({
      redis,
      nowMs: () => 1_000,
      policyId: 'quota-down-v1',
      policy: discoveryPolicy,
    })
    redis.fail = true
    for (const cost of [0, 3]) {
      await expect(quota.acquire(quotaKey, cost, 10_000)).resolves.toEqual({
        ok: false,
        code: 'invalid_request',
        retryAfterMs: 0,
      })
    }
    await expect(quota.acquire(quotaKey, 1, 10_000)).resolves.toEqual({
      ok: false,
      code: 'coordination_unavailable',
      retryAfterMs: 0,
    })
  })

  it('requires the tenant dimensions named by the frozen policy', async () => {
    const quota = createRedisGoogleQuotaCoordinator({
      redis: testRedis.create(),
      nowMs: () => 1_000,
      policyId: 'google-discovery-read-v1',
      policy: GOOGLE_QUOTA_POLICIES['google-discovery-read-v1'],
    })

    await expect(
      quota.acquire({ ...quotaKey, initiatorUserId: null }, 1, 10_000),
    ).resolves.toEqual({
      ok: false,
      code: 'invalid_request',
      retryAfterMs: 0,
    })
  })

  it('refuses a request class outside its policy before touching Redis', async () => {
    const redis = testRedis.create()
    const coordinator = createRedisGoogleInFlightCoordinator({
      redis,
      nowMs: () => 1_000,
      leaseId: () => 'request-class-lease-0001',
      policyId: 'google-discovery-read-v1',
      policy: discoveryPolicy,
    })

    await expect(
      coordinator.acquire({ ...quotaKey, requestClass: 'identity' }, 5_000),
    ).resolves.toEqual({ ok: false, code: 'invalid_request', retryAfterMs: 0 })
    await expect(redis.inFlightKeyCount()).resolves.toBe(0)
  })

  it('expires semaphore leases and allows another replica to proceed', async () => {
    let nowMs = 1_000
    let sequence = 0
    const redis = testRedis.create()
    const create = () =>
      createRedisGoogleInFlightCoordinator({
        redis,
        nowMs: () => nowMs,
        leaseId: () => `lease-id-${String(++sequence).padStart(8, '0')}`,
        policyId: 'google-discovery-read-v1',
        policy: discoveryPolicy,
      })
    const key = { ...quotaKey, requestClass: 'discovery' as const }
    const firstReplica = create()
    const secondReplica = create()
    const first = await firstReplica.acquire(key, 5_000)
    expect(first.ok).toBe(true)
    await expect(secondReplica.acquire(key, 5_000)).resolves.toEqual({
      ok: false,
      code: 'limit_exhausted',
      retryAfterMs: 1_000,
    })
    nowMs = 2_001
    const second = await secondReplica.acquire(key, 5_000)
    expect(second.ok).toBe(true)
    if (!first.ok || !second.ok) throw new Error('expected leases')
    await expect(firstReplica.release(key, first.lease)).resolves.toBe(false)
    await expect(secondReplica.release(key, second.lease)).resolves.toBe(true)
  })

  it('waits at most two seconds for an expiring provider semaphore lease', async () => {
    let nowMs = 1_000
    let sequence = 0
    const redis = testRedis.create()
    const policy = { ...discoveryPolicy, maxWaitMs: 2_000 }
    const create = () =>
      createRedisGoogleInFlightCoordinator({
        redis,
        nowMs: () => nowMs,
        leaseId: () => `lease-id-${String(++sequence).padStart(8, '0')}`,
        policyId: 'google-discovery-read-v1',
        policy,
        sleep: async (delayMs) => {
          nowMs += delayMs
        },
      })
    const key = { ...quotaKey, requestClass: 'discovery' as const }
    const first = await create().acquire(key, 5_000)
    const second = await create().acquire(key, 5_000)

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(nowMs).toBe(2_000)
  })

  // The script's advice is when the OLDEST lease lapses, which for a production
  // lease is 20-30 seconds away. A call that finishes releases its slot long
  // before that, so a caller that is allowed to wait must poll for the release
  // instead of comparing the lease's lifetime with its own wait budget.
  describe('a provider semaphore with a production lease length', () => {
    const policy: GoogleQuotaPolicy = {
      ...discoveryPolicy,
      leaseMs: 30_000,
      maxWaitMs: 2_000,
    }
    const key = { ...quotaKey, requestClass: 'discovery' as const }
    const setup = (afterSleep: () => Promise<void> = async () => undefined) => {
      let nowMs = 1_000
      let sequence = 0
      const redis = testRedis.create()
      const create = () =>
        createRedisGoogleInFlightCoordinator({
          redis,
          nowMs: () => nowMs,
          leaseId: () => `lease-id-${String(++sequence).padStart(8, '0')}`,
          policyId: 'google-discovery-read-v1',
          policy,
          sleep: async (delayMs) => {
            nowMs += delayMs
            await afterSleep()
          },
        })
      return { create, clock: () => nowMs }
    }

    it('hands a slot to a waiting caller as soon as the holder releases it', async () => {
      let release: () => Promise<boolean> = async () => false
      let released = false
      const fixture = setup(async () => {
        if (!released && fixture.clock() >= 1_300) {
          released = true
          await release()
        }
      })
      const holder = fixture.create()
      const first = await holder.acquire(key, 5_000)
      if (!first.ok) throw new Error('expected the first lease')
      release = () => holder.release(key, first.lease)

      const second = await fixture.create().acquire(key, 5_000)

      expect(second.ok).toBe(true)
      expect(fixture.clock()).toBe(1_300)
    })

    it('gives up after its wait budget, advising when the held lease lapses', async () => {
      const fixture = setup()
      const first = await fixture.create().acquire(key, 5_000)
      expect(first.ok).toBe(true)

      await expect(fixture.create().acquire(key, 5_000)).resolves.toEqual({
        ok: false,
        code: 'limit_exhausted',
        retryAfterMs: 28_000,
      })
      expect(fixture.clock()).toBe(3_000)
    })

    it('stops waiting at the caller deadline', async () => {
      const fixture = setup()
      await fixture.create().acquire(key, 5_000)

      await expect(fixture.create().acquire(key, 1_500)).resolves.toMatchObject({
        ok: false,
        code: 'deadline_exceeded',
      })
    })
  })

  it('reserves cleanup quota independently from refresh quota', async () => {
    const redis = testRedis.create()
    const policy = {
      ...discoveryPolicy,
      buckets: [{ ...discoveryPolicy.buckets[0]!, capacity: 1 }],
    }
    const refresh = createRedisGoogleQuotaCoordinator({
      redis,
      nowMs: () => 1_000,
      policyId: 'google-credential-refresh-v1',
      policy: { ...policy, requestClass: 'credential_refresh' },
    })
    const cleanup = createRedisGoogleQuotaCoordinator({
      redis,
      nowMs: () => 1_000,
      policyId: 'google-credential-cleanup-v1',
      policy: { ...policy, requestClass: 'credential_cleanup' },
    })

    await expect(refresh.acquire(quotaKey, 1, 10_000)).resolves.toMatchObject({
      ok: true,
    })
    await expect(refresh.acquire(quotaKey, 1, 10_000)).resolves.toMatchObject({
      ok: false,
      code: 'quota_exhausted',
    })
    await expect(cleanup.acquire(quotaKey, 1, 10_000)).resolves.toMatchObject({
      ok: true,
    })
  })

  it('fails closed without exposing Redis errors', async () => {
    const redis = testRedis.create()
    redis.fail = true
    const quota = createRedisGoogleQuotaCoordinator({
      redis,
      nowMs: () => 1_000,
      policyId: 'google-discovery-read-v1',
      policy: discoveryPolicy,
    })
    await expect(quota.acquire(quotaKey, 1, 5_000)).resolves.toEqual({
      ok: false,
      code: 'coordination_unavailable',
      retryAfterMs: 0,
    })
  })
})
