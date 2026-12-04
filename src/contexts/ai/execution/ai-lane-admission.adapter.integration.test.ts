import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import Redis from 'ioredis'
import { organizationId, propertyId, userId } from '#/shared/domain/ids'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_ADMISSION_RATE_PER_MINUTE,
  AI_ADMISSION_RATE_WINDOW_MILLIS,
} from '../domain/admission-lanes'
import { createRedisAiLaneAdmissionAdapter } from './ai-lane-admission.adapter.server'

const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'
const NOW = Date.parse('2026-09-15T12:00:00.000Z')

describe('AI lane admission adapter (real Redis)', () => {
  const redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 })
  const namespace = `test-${randomUUID().slice(0, 8)}`
  const admission = createRedisAiLaneAdmissionAdapter(redis, randomUUID, { namespace })
  const base = `ai-admission:{${namespace}}`
  let organization = organizationId(`org-${randomUUID()}`)
  let property = propertyId(randomUUID())

  const acquire = (
    lane: 'interactive' | 'background',
    nowEpochMillis = NOW,
    overrides: Partial<{ property: typeof property; headroom: number }> = {},
  ) =>
    admission.acquire({
      organizationId: organization,
      propertyId: overrides.property ?? property,
      lane,
      nowEpochMillis,
      ...(overrides.headroom === undefined ? {} : { headroom: overrides.headroom }),
    })

  const clearNamespace = async () => {
    const keys = await redis.keys(`${base}:*`)
    if (keys.length > 0) await redis.del(...keys)
  }

  beforeAll(async () => {
    await redis.connect()
  })

  beforeEach(async () => {
    await clearNamespace()
    organization = organizationId(`org-${randomUUID()}`)
    property = propertyId(randomUUID())
  })

  afterAll(async () => {
    await clearNamespace()
    await redis.quit()
  })

  it('admits up to the property rate, then answers busy without consuming any scope', async () => {
    const cap = AI_ADMISSION_RATE_PER_MINUTE.property.interactive
    for (let index = 0; index < cap; index += 1) {
      const claim = await acquire('interactive', NOW + index)
      expect(claim.ok).toBe(true)
      if (claim.ok) await admission.release({ admissionId: claim.admissionId })
    }
    const globalBefore = await redis.zcard(`${base}:rate:global:interactive`)

    const denied = await acquire('interactive', NOW + 10)

    expect(denied).toEqual({
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: NOW + AI_ADMISSION_RATE_WINDOW_MILLIS,
      scope: 'property',
    })
    expect(await redis.zcard(`${base}:rate:global:interactive`)).toBe(globalBefore)
    const organizationKeys = await redis.keys(`${base}:rate:organization:*:interactive`)
    expect(organizationKeys).toHaveLength(1)
    expect(await redis.zcard(organizationKeys[0] as string)).toBe(cap)
  })

  describe('names the widest scope that refused', () => {
    const interactive = AI_ADMISSION_RATE_PER_MINUTE
    // Admit one at a time, releasing each so only the rate sets fill up.
    const fillRate = async (
      count: number,
      target: (index: number) => {
        organization: typeof organization
        property: typeof property
      },
    ) => {
      for (let index = 0; index < count; index += 1) {
        const { organization: org, property: prop } = target(index)
        const claim = await admission.acquire({
          organizationId: org,
          propertyId: prop,
          lane: 'interactive',
          nowEpochMillis: NOW + index,
        })
        expect(claim.ok).toBe(true)
        if (claim.ok) await admission.release({ admissionId: claim.admissionId })
      }
    }

    it('reports the property when only the property rate is full', async () => {
      await fillRate(interactive.property.interactive, () => ({ organization, property }))

      await expect(acquire('interactive', NOW + 100)).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'property',
      })
    })

    it('reports the organization when its rate is full but this property has room', async () => {
      const perProperty = interactive.property.interactive
      const properties = Math.ceil(interactive.organization.interactive / perProperty)
      const own = Array.from({ length: properties }, () => propertyId(randomUUID()))
      await fillRate(interactive.organization.interactive, (index) => ({
        organization,
        property: own[Math.floor(index / perProperty)] as typeof property,
      }))

      await expect(acquire('interactive', NOW + 100)).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'organization',
      })
    })

    it('reports global when the lane rate is full for every organization', async () => {
      await fillRate(interactive.global.interactive, () => ({
        organization: organizationId(`org-${randomUUID()}`),
        property: propertyId(randomUUID()),
      }))

      await expect(acquire('interactive', NOW + 100)).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'global',
      })
    })

    it('reports the property when its in-flight slots are held', async () => {
      for (
        let index = 0;
        index < AI_ADMISSION_IN_FLIGHT.property.interactive;
        index += 1
      ) {
        expect((await acquire('interactive', NOW + index)).ok).toBe(true)
      }

      await expect(acquire('interactive', NOW + 100)).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'property',
      })
    })

    it('reports the organization when its in-flight slots are held across properties', async () => {
      const perProperty = AI_ADMISSION_IN_FLIGHT.property.interactive
      for (
        let index = 0;
        index < AI_ADMISSION_IN_FLIGHT.organization.interactive;
        index += 1
      ) {
        const claim = await acquire('interactive', NOW + index, {
          property: propertyId(randomUUID()),
        })
        expect(claim.ok).toBe(true)
      }
      expect(perProperty).toBeLessThan(AI_ADMISSION_IN_FLIGHT.organization.interactive)

      await expect(
        acquire('interactive', NOW + 100, { property: propertyId(randomUUID()) }),
      ).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'organization',
      })
    })

    it('reports global when the lane has no free in-flight slot', async () => {
      for (let index = 0; index < AI_ADMISSION_IN_FLIGHT.global.interactive; index += 1) {
        const claim = await admission.acquire({
          organizationId: organizationId(`org-${randomUUID()}`),
          propertyId: propertyId(randomUUID()),
          lane: 'interactive',
          nowEpochMillis: NOW + index,
        })
        expect(claim.ok).toBe(true)
      }

      await expect(acquire('interactive', NOW + 100)).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'global',
      })
    })

    it('reports the widest scope when several refuse at once', async () => {
      // Fill the property's own rate first, then the global rate through others:
      // both the property and global scopes now refuse this property.
      await fillRate(interactive.property.interactive, () => ({ organization, property }))
      await fillRate(
        interactive.global.interactive - interactive.property.interactive,
        () => ({
          organization: organizationId(`org-${randomUUID()}`),
          property: propertyId(randomUUID()),
        }),
      )

      await expect(acquire('interactive', NOW + 100)).resolves.toMatchObject({
        ok: false,
        code: 'admission_busy',
        scope: 'global',
      })
    })
  })

  it('keeps the interactive lane open while the background lane is saturated', async () => {
    const backgroundCap = Math.min(
      AI_ADMISSION_RATE_PER_MINUTE.property.background,
      AI_ADMISSION_IN_FLIGHT.property.background,
    )
    for (let index = 0; index < backgroundCap; index += 1) {
      expect((await acquire('background', NOW + index)).ok).toBe(true)
    }
    expect((await acquire('background', NOW + 5)).ok).toBe(false)

    await expect(acquire('interactive', NOW + 6)).resolves.toMatchObject({ ok: true })
  })

  it('frees an in-flight slot once on release', async () => {
    const cap = AI_ADMISSION_IN_FLIGHT.property.interactive
    const claims = []
    for (let index = 0; index < cap; index += 1) {
      const claim = await acquire('interactive', NOW + index)
      expect(claim.ok).toBe(true)
      claims.push(claim)
    }
    const blocked = await acquire('interactive', NOW + 10)
    expect(blocked).toMatchObject({ ok: false, code: 'admission_busy' })

    const first = claims[0]
    if (!first?.ok) throw new Error('expected an admission')
    await admission.release({ admissionId: first.admissionId })
    await admission.release({ admissionId: first.admissionId })

    await expect(acquire('interactive', NOW + 11)).resolves.toMatchObject({ ok: true })
    await expect(acquire('interactive', NOW + 12)).resolves.toMatchObject({
      ok: false,
      code: 'admission_busy',
    })
  })

  it('counts admissions over a sliding minute', async () => {
    const cap = AI_ADMISSION_RATE_PER_MINUTE.property.background
    // Spread the whole cap across the first half of one window, whatever its size.
    const spacing = Math.floor(AI_ADMISSION_RATE_WINDOW_MILLIS / 2 / cap)
    for (let index = 0; index < cap; index += 1) {
      const claim = await acquire('background', NOW + index * spacing)
      if (claim.ok) await admission.release({ admissionId: claim.admissionId })
    }
    expect(
      (await acquire('background', NOW + AI_ADMISSION_RATE_WINDOW_MILLIS / 2)).ok,
    ).toBe(false)

    await expect(
      acquire('background', NOW + AI_ADMISSION_RATE_WINDOW_MILLIS + 1),
    ).resolves.toMatchObject({ ok: true })
  })

  it('atomically caps an actor at six background drafts across properties and organizations', async () => {
    const actor = userId('manager')
    const claims = await Promise.all(
      Array.from({ length: 7 }, (_, index) =>
        admission.acquire({
          organizationId: organizationId(`org-${index}`),
          propertyId: propertyId(randomUUID()),
          lane: 'background',
          backgroundDraftActorUserId: actor,
          nowEpochMillis: NOW + index,
        }),
      ),
    )
    expect(claims.filter((claim) => claim.ok)).toHaveLength(6)
    expect(claims.filter((claim) => !claim.ok)).toEqual([
      {
        ok: false,
        code: 'admission_busy',
        retryAfterEpochMillis: NOW + AI_ADMISSION_RATE_WINDOW_MILLIS,
        scope: 'organization',
      },
    ])
    expect(await redis.zcard(`${base}:rate:global:background`)).toBe(6)
    for (const claim of claims)
      if (claim.ok) await admission.release({ admissionId: claim.admissionId })
    const request = {
      organizationId: organization,
      propertyId: property,
      lane: 'background' as const,
      backgroundDraftActorUserId: actor,
    }
    expect(
      (await admission.acquire({ ...request, nowEpochMillis: NOW + 59_999 })).ok,
    ).toBe(false)
    expect(
      (await admission.acquire({ ...request, nowEpochMillis: NOW + 60_000 })).ok,
    ).toBe(true)
  })

  it('caps Organization drafts at thirty while leaving analysis and explicit admission available', async () => {
    for (let index = 0; index < 30; index += 1) {
      const claim = await admission.acquire({
        organizationId: organization,
        propertyId: property,
        lane: 'background',
        backgroundDraftActorUserId: userId(`manager-${index}`),
        nowEpochMillis: NOW + index,
      })
      expect(claim.ok).toBe(true)
      if (claim.ok) await admission.release({ admissionId: claim.admissionId })
    }
    const denied = await admission.acquire({
      organizationId: organization,
      propertyId: property,
      lane: 'background',
      backgroundDraftActorUserId: userId('fresh-manager'),
      nowEpochMillis: NOW + 30,
    })
    expect(denied).toEqual({
      ok: false,
      code: 'admission_busy',
      retryAfterEpochMillis: NOW + AI_ADMISSION_RATE_WINDOW_MILLIS,
      scope: 'organization',
    })
    expect(await redis.zcard(`${base}:rate:global:background`)).toBe(30)
    expect(
      await redis.zcard(
        `${base}:rate:draft:actor:${Buffer.from('fresh-manager').toString('base64url')}`,
      ),
    ).toBe(0)
    expect((await acquire('background', NOW + 31)).ok).toBe(true)
    expect((await acquire('interactive', NOW + 31)).ok).toBe(true)
    expect(
      (
        await admission.acquire({
          organizationId: organizationId('other-org'),
          propertyId: propertyId(randomUUID()),
          lane: 'background',
          backgroundDraftActorUserId: userId('fresh-manager'),
          nowEpochMillis: NOW + 31,
        })
      ).ok,
    ).toBe(true)
  })

  it('leaves the requested headroom free in the lane', async () => {
    const cap = AI_ADMISSION_RATE_PER_MINUTE.property.interactive
    let admitted = 0
    for (let index = 0; index < cap; index += 1) {
      const claim = await acquire('interactive', NOW + index, { headroom: 1 })
      if (claim.ok) {
        admitted += 1
        await admission.release({ admissionId: claim.admissionId })
      }
    }

    expect(admitted).toBe(cap - 1)
    await expect(acquire('interactive', NOW + 10)).resolves.toMatchObject({ ok: true })
  })

  it('expires an unreleased in-flight slot with the supplied clock', async () => {
    for (let index = 0; index < AI_ADMISSION_IN_FLIGHT.property.background; index += 1) {
      await acquire('background', NOW + index)
    }
    expect((await acquire('background', NOW + 10)).ok).toBe(false)

    await expect(
      acquire('background', NOW + AI_ADMISSION_RATE_WINDOW_MILLIS * 2),
    ).resolves.toMatchObject({ ok: true })
  })

  it('fails closed on malformed input without touching Redis', async () => {
    await expect(
      admission.acquire({
        organizationId: organization,
        propertyId: propertyId('not-a-uuid'),
        lane: 'interactive',
        nowEpochMillis: NOW,
      }),
    ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
    await expect(
      acquire('interactive', NOW, {
        headroom: AI_ADMISSION_RATE_PER_MINUTE.property.interactive,
      }),
    ).resolves.toEqual({ ok: false, code: 'admission_unavailable' })
    expect(await redis.keys(`${base}:*`)).toHaveLength(0)
  })

  it('isolates properties in the same organization at the property scope', async () => {
    const other = propertyId(randomUUID())
    for (let index = 0; index < AI_ADMISSION_IN_FLIGHT.property.interactive; index += 1) {
      await acquire('interactive', NOW + index)
    }
    expect((await acquire('interactive', NOW + 10)).ok).toBe(false)

    await expect(
      acquire('interactive', NOW + 11, { property: other }),
    ).resolves.toMatchObject({ ok: true })
  })
})
