// Every Google provider route must resolve to quota and in-flight coordination.
//
// Regression for 2026-09-29: the route catalogue named `google-notifications-
// read-v1` / `google-notifications-write-v1` for the three notification routes,
// but GOOGLE_QUOTA_POLICIES never defined them. The runtime builds coordinators
// only from that table, so admission found none and refused every GBP
// notification call with `coordination_unavailable` before dispatch — push
// subscription could never succeed anywhere, and nothing failed at build time.

import { describe, expect, it } from 'vitest'
import { useGoogleCoordinationRedis } from '#/shared/testing/google-coordination-redis'
import {
  GOOGLE_REVIEW_PRIMARY_RESOURCE,
  GOOGLE_LOCATION_PRIMARY_RESOURCE,
  GOOGLE_REVIEW_PRIMARY_SEGMENTS,
} from '#/shared/testing/google-provider-identifiers-v1'
import { type GoogleProviderRouteKey, type GoogleQuotaKey } from './contracts'
import {
  GOOGLE_QUOTA_POLICIES,
  createGoogleCoordinationLookup,
  googleQuotaCredentialFingerprint,
} from './quota-coordinator'
import { reviewConnectionKey } from './quota-coordinator.test-fixtures'
import {
  GOOGLE_PROVIDER_ROUTE_POLICIES,
  compileGoogleProviderRequest,
  type GoogleProviderRouteDescriptor,
} from './route-catalogue'
import {
  createGoogleExecutionAdmissionService,
  type GoogleAdmissionPermitSnapshot,
} from './admission-service'

const NOW_MS = 1_790_000_000_000
const PROJECT_FINGERPRINT = 'b'.repeat(64)

const testRedis = useGoogleCoordinationRedis()

/** The size of a Reviews lane's bucket of one scope, from the policy itself. */
function laneSize(
  policyId: keyof typeof GOOGLE_QUOTA_POLICIES,
  scope: 'credential_project_endpoint' | 'project',
): number {
  const size = GOOGLE_QUOTA_POLICIES[policyId].buckets.find(
    (entry) => entry.scope === scope,
  )?.capacity
  if (size === undefined) throw new Error(`${policyId} has no ${scope} bucket`)
  return size
}

function lookup() {
  return createGoogleCoordinationLookup({
    redis: testRedis.create(),
    nowMs: () => NOW_MS,
    leaseId: () => 'lease-identifier-0001',
  })
}

describe('Google quota policy against a real Redis', () => {
  it('lets a reply through while review reads have used up their minute', async () => {
    const coordination = lookup()
    const key = {
      credentialFingerprint: 'c'.repeat(64),
      projectFingerprint: PROJECT_FINGERPRINT,
      endpointClass: 'reviews' as const,
      organizationId: 'org-1',
      initiatorUserId: null,
      connectionId: 'conn-1',
      propertyId: 'prop-1',
    }
    const reads = coordination.quotaForPolicy('google-reviews-v1')
    const writes = coordination.quotaForPolicy('google-reviews-write-v1')

    for (
      let call = 0;
      call < laneSize('google-reviews-v1', 'credential_project_endpoint');
      call += 1
    ) {
      await reads?.acquire(key, 1, NOW_MS + 5_000)
    }

    await expect(reads?.acquire(key, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: false,
      code: 'quota_exhausted',
    })
    await expect(writes?.acquire(key, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: true,
    })
  })

  it('admits 25 priority reads while bulk review reads have used up their minute', async () => {
    const coordination = lookup()
    const key = {
      credentialFingerprint: 'c'.repeat(64),
      projectFingerprint: PROJECT_FINGERPRINT,
      endpointClass: 'reviews' as const,
      organizationId: 'org-1',
      initiatorUserId: null,
      connectionId: 'conn-1',
      propertyId: 'prop-1',
    }
    const bulk = coordination.quotaForPolicy('google-reviews-v1')
    const priority = coordination.quotaForPolicy('google-reviews-priority-v1')

    for (
      let call = 0;
      call < laneSize('google-reviews-v1', 'credential_project_endpoint');
      call += 1
    ) {
      await bulk?.acquire(key, 1, NOW_MS + 5_000)
    }
    await expect(bulk?.acquire(key, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: false,
      code: 'quota_exhausted',
    })

    const admitted: boolean[] = []
    for (let call = 0; call < 25; call += 1) {
      admitted.push((await priority?.acquire(key, 1, NOW_MS + 5_000))?.ok === true)
    }
    expect(admitted.every(Boolean)).toBe(true)
  })

  // The replyBurst scenario (catalogue.ts: 25 replies on one connection) makes
  // a publish of two Google calls: the read before the claim and the write.
  describe('a burst of 25 publishes on one connection', () => {
    const BURST = 25
    const key = {
      credentialFingerprint: 'c'.repeat(64),
      projectFingerprint: PROJECT_FINGERPRINT,
      endpointClass: 'reviews' as const,
      organizationId: 'org-1',
      initiatorUserId: null,
      connectionId: 'conn-1',
      propertyId: 'prop-1',
    }

    /** How many of the burst's calls the quota refuses, each publish being its
     * read and then its write, under the policy the catalogue gives each route. */
    async function refusedCalls(
      policyOf: (routeKey: 'reviews.get' | 'reviews.reply') => string,
    ): Promise<number> {
      const coordination = lookup()
      let refused = 0
      for (let publish = 0; publish < BURST; publish += 1) {
        for (const routeKey of ['reviews.get', 'reviews.reply'] as const) {
          const quota = coordination.quotaForPolicy(policyOf(routeKey))
          const result = await quota?.acquire(key, 1, NOW_MS + 5_000)
          if (result?.ok !== true) refused += 1
        }
      }
      return refused
    }

    it('is admitted in full: the reads fit the review lane and the writes the reply lane', async () => {
      await expect(
        refusedCalls(
          (routeKey) => GOOGLE_PROVIDER_ROUTE_POLICIES[routeKey].quotaPolicyId,
        ),
      ).resolves.toBe(0)
    })

    it('is admitted in full with the pre-reads on the priority lane, where they run', async () => {
      await expect(
        refusedCalls((routeKey) =>
          routeKey === 'reviews.get'
            ? 'google-reviews-priority-v1'
            : GOOGLE_PROVIDER_ROUTE_POLICIES[routeKey].quotaPolicyId,
        ),
      ).resolves.toBe(0)
    })
  })
})

// The project-wide bucket of each Reviews lane, spent with the connection's
// own in one all-or-nothing Lua step. Time stands still in these tests, so a
// bucket never refills while one runs.
describe('the Reviews project buckets against a real Redis', () => {
  const BULK_POLICY = 'google-reviews-v1'
  const CONNECTION = laneSize(BULK_POLICY, 'credential_project_endpoint')
  const PROJECT = laneSize(BULK_POLICY, 'project')
  function bulkQuota() {
    const handle = testRedis.create()
    const coordination = createGoogleCoordinationLookup({
      redis: handle,
      nowMs: () => NOW_MS,
      leaseId: () => 'lease-identifier-0001',
    })
    const bulk = coordination.quotaForPolicy(BULK_POLICY)
    const priority = coordination.quotaForPolicy('google-reviews-priority-v1')
    const write = coordination.quotaForPolicy('google-reviews-write-v1')
    if (!bulk || !priority || !write) throw new Error('review lanes are not defined')
    return { bulk, priority, write, handle }
  }

  /** Reads on one connection until the lane refuses; returns how many it admitted. */
  async function drain(
    quota: ReturnType<typeof bulkQuota>['bulk'],
    key: GoogleQuotaKey,
    limit: number,
  ): Promise<number> {
    let admitted = 0
    for (let call = 0; call < limit; call += 1) {
      const result = await quota.acquire(key, 1, NOW_MS + 5_000)
      if (!result.ok) break
      admitted += 1
    }
    return admitted
  }

  it('refuses once the project bucket is used although the connection bucket still has tokens, and says which bucket', async () => {
    const { bulk } = bulkQuota()
    const spent = PROJECT - 20
    await expect(drain(bulk, reviewConnectionKey(0), spent)).resolves.toBe(spent)
    // This connection uses 20 of its own tokens and empties the project's.
    const second = reviewConnectionKey(1)
    await expect(drain(bulk, second, CONNECTION)).resolves.toBe(20)

    await expect(bulk.acquire(second, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: false,
      code: 'quota_exhausted',
      refusedBucket: 'project-minute',
    })
    await expect(
      bulk.acquire(reviewConnectionKey(2), 1, NOW_MS + 5_000),
    ).resolves.toMatchObject({
      ok: false,
      code: 'quota_exhausted',
      refusedBucket: 'project-minute',
    })
  })

  it('names the connection bucket when it is the one that would take longest to refill', async () => {
    const { bulk } = bulkQuota()
    const key = reviewConnectionKey(0)
    await drain(bulk, key, CONNECTION)

    const refusal = await bulk.acquire(key, 1, NOW_MS + 5_000)

    expect(refusal).toMatchObject({ ok: false, code: 'quota_exhausted' })
    // Both buckets are empty here, and the connection's refills slower than the
    // project's (60 a minute against 330), so it decides when to retry.
    expect(refusal.ok ? null : refusal.refusedBucket).toBe(
      'credential-project-endpoint-minute',
    )
  })

  it('still admits priority reads and reply writes while the bulk project bucket is empty', async () => {
    const { bulk, priority, write } = bulkQuota()
    for (
      let connection = 0;
      connection * CONNECTION < PROJECT + CONNECTION;
      connection += 1
    ) {
      await drain(bulk, reviewConnectionKey(connection), CONNECTION)
    }
    const key = reviewConnectionKey(0)
    await expect(bulk.acquire(key, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: false,
      code: 'quota_exhausted',
    })

    await expect(priority.acquire(key, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: true,
    })
    await expect(write.acquire(key, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: true,
    })
  })

  it('takes nothing from the connection bucket when the project bucket refuses', async () => {
    const { bulk, handle } = bulkQuota()
    for (
      let connection = 0;
      connection * CONNECTION < PROJECT + CONNECTION;
      connection += 1
    ) {
      await drain(bulk, reviewConnectionKey(connection), CONNECTION)
    }
    const fresh = reviewConnectionKey(1_000)

    await expect(bulk.acquire(fresh, 1, NOW_MS + 5_000)).resolves.toMatchObject({
      ok: false,
      code: 'quota_exhausted',
    })

    const freshBucket = (await handle.quotaBuckets()).find((bucket) =>
      bucket.binding.includes(fresh.credentialFingerprint),
    )
    expect(freshBucket?.tokens).toBe(CONNECTION * 1_000_000)
  })
})

// The routes whose permits carry a system principal and no initiating user:
// Review sync, reply publication and notification management. A bucket scoped
// to a user would resolve no binding for them and fail closed as
// `coordination_unavailable`, exactly like a missing policy.
const SYSTEM_ROUTE_DESCRIPTORS = [
  {
    routeKey: 'reviews.list',
    accessToken: 'access-token',
    locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
  },
  {
    routeKey: 'reviews.list',
    accessToken: 'access-token',
    locationName: GOOGLE_LOCATION_PRIMARY_RESOURCE,
    orderBy: 'updateTime desc',
  },
  {
    routeKey: 'reviews.get',
    accessToken: 'access-token',
    reviewName: GOOGLE_REVIEW_PRIMARY_RESOURCE,
  },
  {
    routeKey: 'reviews.reply',
    accessToken: 'access-token',
    reviewName: GOOGLE_REVIEW_PRIMARY_RESOURCE,
    comment: 'Thank you for your review.',
  },
  {
    routeKey: 'notifications.get',
    accessToken: 'access-token',
    accountId: GOOGLE_REVIEW_PRIMARY_SEGMENTS.accountId,
  },
  {
    routeKey: 'notifications.subscribe',
    accessToken: 'access-token',
    accountId: GOOGLE_REVIEW_PRIMARY_SEGMENTS.accountId,
    pubsubTopic: 'projects/repkey-project/topics/gbp-notifications',
    notificationTypes: ['NEW_REVIEW', 'UPDATED_REVIEW'],
  },
  {
    routeKey: 'notifications.unsubscribe',
    accessToken: 'access-token',
    accountId: GOOGLE_REVIEW_PRIMARY_SEGMENTS.accountId,
  },
] as const satisfies ReadonlyArray<GoogleProviderRouteDescriptor>

function systemPermit(descriptor: GoogleProviderRouteDescriptor): Readonly<{
  snapshot: GoogleAdmissionPermitSnapshot
  admission: ReturnType<typeof compileGoogleProviderRequest>['admission']
}> {
  const compiled = compileGoogleProviderRequest(descriptor, () => 'a'.repeat(64))
  const credentialFingerprint = googleQuotaCredentialFingerprint(
    compiled.admission.credentialBinding,
    PROJECT_FINGERPRINT,
  )
  if (!credentialFingerprint) throw new Error('expected a credential fingerprint')
  return {
    admission: compiled.admission,
    snapshot: {
      permitId: 'permit-0001',
      kind: 'work',
      routeKey: compiled.routeKey,
      routeCatalogueVersion: compiled.catalogueVersion,
      expectedAdmission: compiled.admission,
      quotaKey: {
        credentialFingerprint,
        projectFingerprint: PROJECT_FINGERPRINT,
        endpointClass: compiled.admission.endpointClass,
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

describe('system-principal admission through the real coordinators', () => {
  it.each(
    SYSTEM_ROUTE_DESCRIPTORS.map((descriptor) => [descriptor.routeKey, descriptor]),
  )(
    'admits %s without an initiating user',
    async (_routeKey: GoogleProviderRouteKey, descriptor) => {
      const { snapshot, admission } = systemPermit(descriptor)
      const coordination = lookup()
      const service = createGoogleExecutionAdmissionService({
        nowMs: () => NOW_MS,
        authority: {
          load: async () => snapshot,
          start: async () => 'started',
          failStarted: async () => undefined,
          complete: async () => undefined,
        },
        quotaForPolicy: coordination.quotaForPolicy,
        inFlightForPolicy: coordination.inFlightForPolicy,
      })

      const started = await service.start({
        permitId: snapshot.permitId,
        admission,
        deadlineMs: NOW_MS + 10_000,
      })

      expect(started).toMatchObject({ ok: true })
    },
  )
})
