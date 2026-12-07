// Every Google provider route must resolve to quota and in-flight coordination.
//
// Regression for 2026-09-29: the route catalogue named `google-notifications-
// read-v1` / `google-notifications-write-v1` for the three notification routes,
// but GOOGLE_QUOTA_POLICIES never defined them. The runtime builds coordinators
// only from that table, so admission found none and refused every GBP
// notification call with `coordination_unavailable` before dispatch — push
// subscription could never succeed anywhere, and nothing failed at build time.

import { describe, expect, it, vi } from 'vitest'
import { GOOGLE_REVIEW_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { GOOGLE_PROVIDER_ROUTE_KEYS, type GoogleQuotaKey } from './contracts'
import {
  GOOGLE_QUOTA_POLICIES,
  GOOGLE_REVIEWS_PROJECT_QUOTA_PER_MINUTE,
  GOOGLE_REVIEWS_PROJECT_SHARES,
  createGoogleCoordinationLookup,
  googleQuotaCredentialFingerprint,
  type GoogleQuotaPolicy,
} from './quota-coordinator'
import {
  GOOGLE_PROVIDER_ROUTE_POLICIES,
  compileGoogleProviderRequest,
  googleRouteQuotaPolicyIds,
  type GoogleProviderAdmissionMetadata,
} from './route-catalogue'
import {
  createGoogleExecutionAdmissionService,
  type GoogleAdmissionPermitSnapshot,
} from './admission-service'

const NOW_MS = 1_790_000_000_000
const PROJECT_FINGERPRINT = 'b'.repeat(64)
const QUOTA_POLICIES: Readonly<Record<string, GoogleQuotaPolicy>> = GOOGLE_QUOTA_POLICIES

function lookup() {
  return createGoogleCoordinationLookup({
    redis: {
      eval: async () => {
        throw new Error('this test must not reach Redis')
      },
    },
    nowMs: () => NOW_MS,
    leaseId: () => 'lease-identifier-0001',
  })
}

describe('Google quota policy coverage', () => {
  it.each(GOOGLE_PROVIDER_ROUTE_KEYS)(
    '%s names a quota policy that exists for its request class',
    (routeKey) => {
      const route = GOOGLE_PROVIDER_ROUTE_POLICIES[routeKey]

      expect(QUOTA_POLICIES[route.quotaPolicyId]?.requestClass).toBe(route.requestClass)
    },
  )

  it.each(GOOGLE_PROVIDER_ROUTE_KEYS)(
    '%s resolves to both coordinators the admission service asks for',
    (routeKey) => {
      const route = GOOGLE_PROVIDER_ROUTE_POLICIES[routeKey]
      const coordination = lookup()

      expect(coordination.quotaForPolicy(route.quotaPolicyId)).not.toBeNull()
      expect(coordination.inFlightForPolicy(route.quotaPolicyId)).not.toBeNull()
    },
  )

  it('answers null for a policy id nobody defined', () => {
    const coordination = lookup()

    expect(coordination.quotaForPolicy('google-undefined-v1')).toBeNull()
    expect(coordination.inFlightForPolicy('google-undefined-v1')).toBeNull()
  })

  it('gives reply publishing its own lane, apart from review reads', () => {
    expect(GOOGLE_PROVIDER_ROUTE_POLICIES['reviews.reply']).toMatchObject({
      quotaPolicyId: 'google-reviews-write-v1',
    })
    for (const routeKey of ['reviews.list', 'reviews.get'] as const) {
      expect(GOOGLE_PROVIDER_ROUTE_POLICIES[routeKey]).toMatchObject({
        quotaPolicyId: 'google-reviews-v1',
      })
    }
  })

  it('lets a review read run on the bulk or the priority lane, and every other route on its one policy', () => {
    for (const routeKey of GOOGLE_PROVIDER_ROUTE_KEYS) {
      const own = GOOGLE_PROVIDER_ROUTE_POLICIES[routeKey].quotaPolicyId
      expect(googleRouteQuotaPolicyIds(routeKey)).toEqual(
        routeKey === 'reviews.list' || routeKey === 'reviews.get'
          ? ['google-reviews-v1', 'google-reviews-priority-v1']
          : [own],
      )
    }
    expect(googleRouteQuotaPolicyIds('reviews.unknown')).toEqual([])
    expect(googleRouteQuotaPolicyIds('toString')).toEqual([])
  })

  it.each([
    ['reviews.get', 'google-reviews-priority-v1', 'admitted'],
    ['reviews.get', 'google-reviews-v1', 'admitted'],
    ['reviews.get', 'google-reviews-write-v1', 'refused'],
    ['reviews.get', 'google-notifications-read-v1', 'refused'],
    ['reviews.reply', 'google-reviews-priority-v1', 'refused'],
    ['reviews.reply', 'google-reviews-v1', 'refused'],
  ] as const)(
    'admission runs a %s permit naming %s: %s',
    async (routeKey, quotaPolicyId, expected) => {
      const { admission, routeAdmission, permit } = reviewPermit(routeKey, quotaPolicyId)
      const quotaForPolicy = vi.fn(() => ({
        acquire: async () => ({ ok: true as const, remaining: 1 }),
      }))
      const service = createGoogleExecutionAdmissionService({
        nowMs: () => NOW_MS,
        authority: {
          load: async () => permit,
          start: async () => 'started',
          failStarted: async () => undefined,
          complete: async () => undefined,
        },
        quotaForPolicy,
        inFlightForPolicy: () => ({
          acquire: async () => ({
            ok: true as const,
            lease: { leaseId: 'lease-identifier-0001', expiresAtMs: NOW_MS + 30_000 },
          }),
          release: async () => true,
        }),
      })
      const start = (request: GoogleProviderAdmissionMetadata) =>
        service.start({
          permitId: permit.permitId,
          admission: request,
          deadlineMs: NOW_MS + 5_000,
        })

      if (expected === 'admitted') {
        await expect(start(admission)).resolves.toMatchObject({ ok: true })
        expect(quotaForPolicy).toHaveBeenCalledWith(quotaPolicyId)
        return
      }
      // A request naming the policy, and a stored permit naming it behind a
      // request that names the route's own policy, are both refused.
      await expect(start(admission)).resolves.toEqual({
        ok: false,
        code: 'malformed_request',
        retryAfterMs: 0,
      })
      await expect(start(routeAdmission)).resolves.toEqual({
        ok: false,
        code: 'permit_unknown',
        retryAfterMs: 0,
      })
      expect(quotaForPolicy).not.toHaveBeenCalled()
    },
  )

  it('keeps the priority bucket apart from the bulk bucket of the same connection', async () => {
    const keysByPolicy = new Map<string, string[]>()
    const eval_ = vi.fn(async (_script: string, count: number, ...args: unknown[]) => {
      const keys = args.slice(0, count) as string[]
      const policyId = keys[0]?.split(':')[3] ?? ''
      keysByPolicy.set(policyId, keys)
      return [1, 29_000_000]
    })
    const coordination = createGoogleCoordinationLookup({
      redis: { eval: eval_ },
      nowMs: () => NOW_MS,
      leaseId: () => 'lease-identifier-0001',
    })
    const key: GoogleQuotaKey = {
      credentialFingerprint: 'c'.repeat(64),
      projectFingerprint: PROJECT_FINGERPRINT,
      endpointClass: 'reviews',
      organizationId: 'org-1',
      initiatorUserId: null,
      connectionId: 'conn-1',
      propertyId: 'prop-1',
    }

    await coordination
      .quotaForPolicy('google-reviews-v1')
      ?.acquire(key, 1, NOW_MS + 5_000)
    await coordination
      .quotaForPolicy('google-reviews-priority-v1')
      ?.acquire(key, 1, NOW_MS + 5_000)

    const bulk = keysByPolicy.get('google-reviews-v1') ?? []
    const priority = keysByPolicy.get('google-reviews-priority-v1') ?? []
    // One key per bucket: the connection's and the project's.
    expect(bulk).toHaveLength(2)
    expect(priority).toHaveLength(2)
    expect(priority[0]).toMatch(
      /^google-provider:\{coordination\}:quota:google-reviews-priority-v1:credential-project-endpoint-minute:[a-f0-9]{64}$/,
    )
    expect(priority[1]).toMatch(
      /^google-provider:\{coordination\}:quota:google-reviews-priority-v1:project-minute:[a-f0-9]{64}$/,
    )
    expect(priority.some((key) => bulk.includes(key))).toBe(false)
  })

  it('names the bucket that refused, so a project refusal is told from a connection one', async () => {
    const key: GoogleQuotaKey = {
      credentialFingerprint: 'c'.repeat(64),
      projectFingerprint: PROJECT_FINGERPRINT,
      endpointClass: 'reviews',
      organizationId: 'org-1',
      initiatorUserId: null,
      connectionId: 'conn-1',
      propertyId: 'prop-1',
    }
    const refusalFor = async (reply: unknown[]) => {
      const coordination = createGoogleCoordinationLookup({
        redis: { eval: async () => reply },
        nowMs: () => NOW_MS,
        leaseId: () => 'lease-identifier-0001',
      })
      return coordination
        .quotaForPolicy('google-reviews-v1')
        ?.acquire(key, 1, NOW_MS + 5_000)
    }

    // Buckets are listed connection first, project second.
    await expect(refusalFor([0, 1_500, 2])).resolves.toEqual({
      ok: false,
      code: 'quota_exhausted',
      retryAfterMs: 1_500,
      refusedBucket: 'project-minute',
    })
    await expect(refusalFor([0, 1_500, 1])).resolves.toMatchObject({
      refusedBucket: 'credential-project-endpoint-minute',
    })
    // An older two-element reply, or an index outside the policy, names none.
    await expect(refusalFor([0, 1_500])).resolves.toEqual({
      ok: false,
      code: 'quota_exhausted',
      retryAfterMs: 1_500,
    })
    await expect(refusalFor([0, 1_500, 9])).resolves.not.toHaveProperty('refusedBucket')
  })

  describe('the Reviews lanes against the project quota', () => {
    const Q = GOOGLE_REVIEWS_PROJECT_QUOTA_PER_MINUTE
    const bulk = reviewLane('google-reviews-v1')
    const priority = reviewLane('google-reviews-priority-v1')
    const write = reviewLane('google-reviews-write-v1')

    function reviewLane(policyId: string) {
      const policy = GOOGLE_QUOTA_POLICIES[policyId as keyof typeof GOOGLE_QUOTA_POLICIES]
      const connection = policy.buckets.find(
        (entry) => entry.scope === 'credential_project_endpoint',
      )
      const project = policy.buckets.find((entry) => entry.scope === 'project')
      if (!connection || !project) throw new Error(`${policyId} lacks a bucket`)
      return { policy, connection, project }
    }

    /** What a bucket can admit in one rolling minute: a full burst, then a minute of refill. */
    const worstMinute = (entry: {
      capacity: number
      refillTokens: number
      refillIntervalMs: number
    }) => entry.capacity + (entry.refillTokens * 60_000) / entry.refillIntervalMs
    const refillPerMinute = (entry: { refillTokens: number; refillIntervalMs: number }) =>
      (entry.refillTokens * 60_000) / entry.refillIntervalMs

    it('gives each lane one bucket per connection and one for the project', () => {
      for (const lane of [bulk, priority, write]) {
        expect(lane.policy.requestClass).toBe('reviews')
        expect(lane.policy.buckets).toHaveLength(2)
        expect(lane.connection.refillTokens).toBe(lane.connection.capacity)
        for (const entry of [lane.connection, lane.project]) {
          expect(entry.refillIntervalMs).toBe(60_000)
        }
        expect(lane.policy).toMatchObject({
          inFlightScope: 'credential_project_endpoint',
          maxInFlight: 4,
        })
      }
    })

    it('refills each project bucket at its share of Q', () => {
      expect(refillPerMinute(bulk.project)).toBe(
        Math.round(Q * GOOGLE_REVIEWS_PROJECT_SHARES.bulk),
      )
      expect(refillPerMinute(priority.project)).toBe(
        Math.round(Q * GOOGLE_REVIEWS_PROJECT_SHARES.priority),
      )
      expect(refillPerMinute(write.project)).toBe(
        Math.round(Q * GOOGLE_REVIEWS_PROJECT_SHARES.write),
      )
    })

    it('holds a project bucket to ten seconds of refill, or one connection burst if that is more', () => {
      for (const lane of [bulk, priority, write]) {
        const tenSeconds = Math.ceil(refillPerMinute(lane.project) / 6)
        expect(lane.project.capacity).toBe(Math.max(lane.connection.capacity, tenSeconds))
      }
    })

    it('keeps the worst rolling minute of the three lanes together within 0.9 Q', () => {
      // A bucket admits its burst and then a minute of refill in the same 60
      // seconds; every lane doing that at once is the most Google can see.
      const worst =
        worstMinute(bulk.project) +
        worstMinute(priority.project) +
        worstMinute(write.project)

      expect(worst).toBeLessThanOrEqual(0.9 * Q)
    })

    it('lets four connections import at once on at most half of Q, leaving 0.15 Q of the bulk refill', () => {
      expect(4 * bulk.connection.capacity).toBeLessThanOrEqual(0.5 * Q)
      expect(
        refillPerMinute(bulk.project) - 4 * bulk.connection.capacity,
      ).toBeGreaterThanOrEqual(0.15 * Q)
    })

    it('gives a fresh import its newest 100 pages within two minutes', () => {
      expect(3 * bulk.connection.capacity).toBeGreaterThanOrEqual(100)
    })

    it('keeps one connection inside its lane project bucket', () => {
      for (const lane of [bulk, priority, write]) {
        expect(lane.connection.capacity).toBeLessThanOrEqual(lane.project.capacity)
        expect(lane.connection.capacity).toBeLessThanOrEqual(
          refillPerMinute(lane.project),
        )
      }
    })

    it('sizes the priority read lane at least as large as the reply lane, so every publish fits its read', () => {
      expect(priority.connection.capacity).toBeGreaterThanOrEqual(
        write.connection.capacity,
      )
      expect(refillPerMinute(priority.project)).toBeGreaterThanOrEqual(
        refillPerMinute(write.project),
      )
    })

    it('keeps priority and reply connection rates at 30 a minute', () => {
      expect(priority.connection.capacity).toBe(30)
      expect(write.connection.capacity).toBe(30)
      expect(write.policy.leaseMs).toBe(bulk.policy.leaseMs)
    })
  })

  it('keeps the notification writes inside Google’s published edit and project limits', () => {
    const write = GOOGLE_QUOTA_POLICIES['google-notifications-write-v1']
    const read = GOOGLE_QUOTA_POLICIES['google-notifications-read-v1']
    const perMinute = (policy: GoogleQuotaPolicy, scope: string) =>
      policy.buckets
        .filter((entry) => entry.scope === scope)
        .map((entry) => (entry.refillTokens * 60_000) / entry.refillIntervalMs)

    // Google: 10 edits per minute per profile; 300 QPM per project.
    expect(
      Math.max(...perMinute(write, 'credential_project_endpoint')),
    ).toBeLessThanOrEqual(10)
    expect(
      Math.max(...perMinute(write, 'project')) + Math.max(...perMinute(read, 'project')),
    ).toBeLessThan(300)
  })
})

/** A work permit for a review route whose stored policy is `quotaPolicyId`. */
function reviewPermit(
  routeKey: 'reviews.get' | 'reviews.reply',
  quotaPolicyId: string,
): Readonly<{
  admission: GoogleProviderAdmissionMetadata
  routeAdmission: GoogleProviderAdmissionMetadata
  permit: GoogleAdmissionPermitSnapshot
}> {
  const reviewName = GOOGLE_REVIEW_PRIMARY_RESOURCE
  const compiled = compileGoogleProviderRequest(
    routeKey === 'reviews.get'
      ? { routeKey, accessToken: 'access-token', reviewName }
      : { routeKey, accessToken: 'access-token', reviewName, comment: 'Thank you.' },
    () => 'a'.repeat(64),
  )
  const admission = Object.freeze({ ...compiled.admission, quotaPolicyId })
  const credentialFingerprint = googleQuotaCredentialFingerprint(
    admission.credentialBinding,
    PROJECT_FINGERPRINT,
  )
  if (!credentialFingerprint) throw new Error('expected a credential fingerprint')
  return {
    admission,
    routeAdmission: compiled.admission,
    permit: {
      permitId: 'permit-0001',
      kind: 'work',
      routeKey,
      routeCatalogueVersion: compiled.catalogueVersion,
      expectedAdmission: admission,
      quotaKey: {
        credentialFingerprint,
        projectFingerprint: PROJECT_FINGERPRINT,
        endpointClass: 'reviews',
        organizationId: 'organization-1',
        initiatorUserId: null,
        connectionId: '8e000000-0000-4000-8000-000000000001',
        propertyId: '8f000000-0000-4000-8000-000000000001',
      },
      expiresAtMs: NOW_MS + 30_000,
      authorityRevision: 'c'.repeat(64),
    },
  }
}
