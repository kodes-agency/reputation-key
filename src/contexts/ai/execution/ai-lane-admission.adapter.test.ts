import { describe, expect, it, vi } from 'vitest'
import type { Redis } from 'ioredis'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { createRedisAiLaneAdmissionAdapter } from './ai-lane-admission.adapter.server'
import {
  DEPLOYMENT,
  LEGACY_DRAFT,
  LEGACY_DRAFT_DEPLOYMENT,
  SCENARIO,
  TRIAL_NOW as NOW,
  actionKeyOf,
  trialPolicy,
} from './ai-lane-admission-trial.test-fixtures'

const ID = '11111111-1111-4111-8111-111111111111'
const PROPERTY = propertyId('22222222-2222-4222-8222-222222222222')
const ORGANIZATION = organizationId('org-1')

/** A Redis stand-in that records each script call and admits. */
function recordingRedis() {
  const calls: unknown[][] = []
  const redis = {
    eval: vi.fn(async (...args: unknown[]) => {
      calls.push(args)
      return [1, NOW + 90_000, '']
    }),
  }
  return { redis: redis as unknown as Redis, calls }
}

const base = {
  organizationId: ORGANIZATION,
  propertyId: PROPERTY,
  lane: 'interactive' as const,
  nowEpochMillis: NOW,
}

describe('AI lane admission adapter without a trial policy', () => {
  it('runs the unchanged legacy check for a legacy caller, whatever stage fields it adds', async () => {
    const plain = recordingRedis()
    const withFields = recordingRedis()

    await createRedisAiLaneAdmissionAdapter(plain.redis, () => ID).acquire(base)
    const granted = await createRedisAiLaneAdmissionAdapter(
      withFields.redis,
      () => ID,
    ).acquire({
      ...base,
      operationProfileVersion: LEGACY_DRAFT,
      providerDeploymentProfileVersion: LEGACY_DRAFT_DEPLOYMENT,
      latestDispatchEpochMillis: NOW + 30_000,
      actionKey: actionKeyOf('a'),
      actionAlreadyAdmitted: false,
    })

    expect(withFields.calls).toEqual(plain.calls)
    expect(granted).not.toHaveProperty('latestDispatchEpochMillis')
    expect(plain.calls[0]?.[1]).toBe(8)
    expect(plain.calls[0]?.[9]).toMatch(/:trial:epoch$/)
  })

  it('refuses new stage work without calling Redis', async () => {
    const { redis, calls } = recordingRedis()

    const claim = await createRedisAiLaneAdmissionAdapter(redis, () => ID).acquire({
      ...base,
      operationProfileVersion: SCENARIO,
      providerDeploymentProfileVersion: DEPLOYMENT,
      latestDispatchEpochMillis: NOW + 30_000,
      actionKey: actionKeyOf('a'),
    })

    expect(claim).toEqual({ ok: false, code: 'admission_unavailable' })
    expect(calls).toEqual([])
  })

  it.each([
    ['a profile without a deployment', { operationProfileVersion: LEGACY_DRAFT }],
    ['a deployment without a profile', { providerDeploymentProfileVersion: DEPLOYMENT }],
    ['an action key that is not hex SHA-256', { actionKey: 'A'.repeat(64) }],
    ['a fractional dispatch time', { latestDispatchEpochMillis: NOW + 0.5 }],
    [
      'a malformed profile name',
      {
        operationProfileVersion: 'Reply v2',
        providerDeploymentProfileVersion: DEPLOYMENT,
      },
    ],
  ])('refuses %s before Redis', async (_label, change) => {
    const { redis, calls } = recordingRedis()

    const claim = await createRedisAiLaneAdmissionAdapter(redis, () => ID).acquire({
      ...base,
      ...change,
    })

    expect(claim).toEqual({ ok: false, code: 'admission_unavailable' })
    expect(calls).toEqual([])
  })

  it('ignores a dispatch outcome on release', async () => {
    const { redis, calls } = recordingRedis()
    const adapter = createRedisAiLaneAdmissionAdapter(redis, () => ID)
    const claim = await adapter.acquire(base)
    if (!claim.ok) throw new Error('expected admission')

    await adapter.release({ admissionId: claim.admissionId, dispatch: 'not_sent' })

    expect(calls).toHaveLength(2)
  })
})

describe('AI lane admission adapter with a trial policy', () => {
  it('refuses to start with an incoherent policy', () => {
    const { redis } = recordingRedis()
    expect(() =>
      createRedisAiLaneAdmissionAdapter(redis, () => ID, {
        trialPolicy: trialPolicy({ propertyInteractiveActionsPerMinute: 13 }),
      }),
    ).toThrow(/incoherent/)
  })

  it('checks the trial in one Redis call with the account and action keys', async () => {
    const { redis, calls } = recordingRedis()
    const adapter = createRedisAiLaneAdmissionAdapter(redis, () => ID, {
      trialPolicy: trialPolicy(),
    })

    const claim = await adapter.acquire({
      ...base,
      operationProfileVersion: SCENARIO,
      providerDeploymentProfileVersion: DEPLOYMENT,
      latestDispatchEpochMillis: NOW + 30_000,
      actionKey: actionKeyOf('a'),
    })

    expect(claim).toMatchObject({ ok: true, latestDispatchEpochMillis: NOW + 30_000 })
    expect(calls).toHaveLength(1)
    const [, keyCount, ...rest] = calls[0] as [string, number, ...string[]]
    expect(keyCount).toBe(15)
    const keys = rest.slice(0, 15)
    // Every key shares one cluster slot.
    expect(new Set(keys.map((key) => /\{([^}]+)\}/.exec(key)?.[1])).size).toBe(1)
    // The weight and its linked writer come from the policy, not the caller.
    expect(rest.slice(15)).toEqual(
      expect.arrayContaining([actionKeyOf('a'), 'new', 12, 20, 100]),
    )
  })

  it('reads an unexpected script answer as unavailable', async () => {
    const redis = { eval: vi.fn(async () => [0, NOW - 1, 'global']) } as unknown as Redis
    const adapter = createRedisAiLaneAdmissionAdapter(redis, () => ID, {
      trialPolicy: trialPolicy(),
    })

    await expect(adapter.acquire(base)).resolves.toEqual({
      ok: false,
      code: 'admission_unavailable',
    })
  })

  it('fails closed when Redis throws', async () => {
    const redis = {
      eval: vi.fn(async () => {
        throw new Error('down')
      }),
    } as unknown as Redis
    const adapter = createRedisAiLaneAdmissionAdapter(redis, () => ID, {
      trialPolicy: trialPolicy(),
    })

    await expect(adapter.acquire(base)).resolves.toEqual({
      ok: false,
      code: 'admission_unavailable',
    })
    await expect(
      adapter.release({
        admissionId: `a1.interactive.${PROPERTY}.b3JnLTE.${ID}`,
        dispatch: 'not_sent',
      }),
    ).resolves.toBeUndefined()
  })
})
