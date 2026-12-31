import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import { fetchPermissionVersion } from '#/shared/db/role-definitions'
import type { ProviderAuthorizationLeaseService } from '#/shared/provider-ephemeral/authorization-lease'
import { createVersionedHmacKeyring } from '#/shared/security/versioned-hmac-keyring'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import type {
  ImportDiscoveryAuthorization,
  ImportDiscoveryCandidate,
} from './durable-import-reference-store.port.server'
import {
  invalidationDigest,
  invalidationScopeFor,
} from './durable-import-reference-keys.server'
import { createDurableGoogleImportReferenceStore } from './durable-import-reference-store.server'
import { seedGoogleConnection } from '#/shared/testing/google-connection-seed'
import { seedConnectionOwner } from '../connections/google-connection.test-fixtures'

const ORGANIZATION_ID = 'org-durable-google-import-discovery'
const USER_ID = 'user-durable-google-import-discovery'
const CONNECTION_ID = '82000000-0000-4000-8000-000000000001'
const FIRST_REQUEST_ID = '82000000-0000-4000-8000-000000000003'
const SECOND_REQUEST_ID = '82000000-0000-4000-8000-000000000004'
const START_MS = Date.parse('2026-08-27T10:00:00.000Z')
const DAY_MS = 24 * 60 * 60_000

const leasePrincipalKeys = createVersionedHmacKeyring(`v1:${'32'.repeat(32)}`)
let randomCounter = 0
let leaseCounter = 0
let nowMs = START_MS
let generation: number

const random = (bytes: number): Buffer => {
  const result = Buffer.alloc(bytes)
  result.writeUInt32BE((randomCounter += 1), bytes - 4)
  return result
}

const leases: ProviderAuthorizationLeaseService = {
  issue: async (input) => ({
    ok: true,
    lease: {
      leaseRef: `test-lease-${(leaseCounter += 1)}`,
      expiresAt: new Date(
        Math.min(input.nowMs + 30_000, input.absoluteDeadlineMs),
      ).toISOString(),
      ttlSeconds: 30,
      renewAfterMs: 10_000,
    },
  }),
  renew: async (input) => ({
    ok: true,
    lease: {
      leaseRef: input.leaseRef,
      expiresAt: new Date(input.nowMs + 30_000).toISOString(),
      ttlSeconds: 30,
      renewAfterMs: 10_000,
    },
  }),
  invalidate: async () => {},
}

const authorization = (
  overrides: Partial<ImportDiscoveryAuthorization> = {},
): ImportDiscoveryAuthorization => ({
  organizationId: ORGANIZATION_ID,
  userId: USER_ID,
  connectionId: CONNECTION_ID,
  connectionLifecycleVersion: 3,
  connectionAccessVersion: 5,
  credentialGeneration: 7,
  authorizationVector: Object.freeze({
    policyVersion: 11,
    permissionVersion: generation,
  }),
  ...overrides,
})

const createStore = () =>
  createDurableGoogleImportReferenceStore({
    db: getDb(),
    leasePrincipalKeys,
    leases,
    clock: () => new Date(nowMs),
    random,
  })

const account = Object.freeze({
  accountId: 'durable-account',
  displayName: 'Durable account',
  role: 'owner' as const,
})

const candidates = (start: number, count: number): ImportDiscoveryCandidate[] =>
  Array.from({ length: count }, (_, offset) => ({
    accountId: account.accountId,
    locationId: `durable-location-${start + offset}`,
    accountDisplayName: account.displayName,
    businessName: `Durable business ${start + offset}`,
    address: `${start + offset} Example Street`,
    primaryCategory: 'Hotel',
    countryCode: 'US',
    eligibility: { kind: 'create' as const },
  }))

describe('durable Google import discovery checkpoint', () => {
  let lease: TestLease
  const invalidationKeys = [
    invalidationDigest(invalidationScopeFor('user', [ORGANIZATION_ID, 'returning-user'])),
    invalidationDigest(
      invalidationScopeFor('connection', [ORGANIZATION_ID, CONNECTION_ID]),
    ),
  ]

  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL)
  })

  beforeEach(async () => {
    await seedConnectionOwner(getDb(), ORGANIZATION_ID, USER_ID)
    generation = await fetchPermissionVersion(getDb(), ORGANIZATION_ID)
    await lease.pool.query('DELETE FROM google_connections WHERE organization_id = $1', [
      ORGANIZATION_ID,
    ])
    await seedGoogleConnection(lease.pool, {
      id: CONNECTION_ID,
      organizationId: ORGANIZATION_ID,
      googleSubject: 'durable-subject',
      accessToken: 'access',
      refreshToken: 'refresh',
      scopes: ['scope'],
      connectedBy: USER_ID,
      credentialAuthorizedBy: USER_ID,
      credentialAuthorizedAt: new Date(),
      lifecycleVersion: 3,
      accessVersion: 5,
      credentialGeneration: 7,
    })
    nowMs = START_MS
    await lease.pool.query(
      'DELETE FROM google_import_discovery_records WHERE organization_id = $1',
      [ORGANIZATION_ID],
    )
    await lease.pool.query(
      `DELETE FROM idempotency_receipts
       WHERE scope = 'google_import_discovery' AND key = ANY($1::text[])`,
      [invalidationKeys],
    )
  })

  afterEach(async () => {
    await lease?.pool.query('DELETE FROM google_connections WHERE organization_id = $1', [
      ORGANIZATION_ID,
    ])
  })

  afterAll(async () => {
    await lease?.pool.query(
      `DELETE FROM idempotency_receipts
       WHERE scope = 'google_import_discovery' AND key = ANY($1::text[])`,
      [invalidationKeys],
    )
    await lease?.release()
    leasePrincipalKeys.dispose()
  })

  it.each([
    ['member', false],
    ['owner', false],
    ['owner', true],
  ] as const)(
    'refuses pre-removal discovery after an importer rejoins as %s (early cleanup=%s)',
    async (role, early) => {
      const userId = 'returning-user'
      await seedConnectionOwner(getDb(), ORGANIZATION_ID, userId)
      generation = await fetchPermissionVersion(getDb(), ORGANIZATION_ID)
      const store = createStore()
      const publish = () =>
        store.publishAccountPage({
          authorization: authorization({ userId }),
          accounts: [account],
          nextPageToken: null,
          contentDeadlineMs: nowMs + DAY_MS,
        })
      const old = authorization({ userId })
      const page = await publish()
      if (!page.ok) throw new Error('Expected initial reference')
      const invalidate = () =>
        expect(
          store.invalidateUser({ organizationId: ORGANIZATION_ID, userId }),
        ).resolves.toBe(true)
      const issue = leases.issue
      const pending = vi.spyOn(leases, 'issue').mockImplementationOnce(async (input) => {
        await lease.pool.query(
          'DELETE FROM member WHERE "organizationId" = $1 AND "userId" = $2',
          [ORGANIZATION_ID, userId],
        )
        if (early) await invalidate()
        await lease.pool.query(
          'INSERT INTO member (id, "organizationId", "userId", role, "createdAt") VALUES ($1,$2,$3,$4,now())',
          [`${ORGANIZATION_ID}:${userId}`, ORGANIZATION_ID, userId, role],
        )
        if (!early) await invalidate()
        return issue(input)
      })
      try {
        await expect(publish()).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
      } finally {
        pending.mockRestore()
      }
      await expect(
        store.resolveAccount({
          accountRef: page.value.items[0]!.accountRef,
          authorization: old,
        }),
      ).resolves.toEqual({ ok: false, code: 'not_found' })
      generation = await fetchPermissionVersion(getDb(), ORGANIZATION_ID)
      await expect(publish()).resolves.toMatchObject({ ok: role === 'owner' })
    },
  )

  it('keeps new discovery records and allows fresh discovery after a removed user rejoins', async () => {
    const userId = 'returning-user'
    await seedConnectionOwner(getDb(), ORGANIZATION_ID, userId)
    generation = await fetchPermissionVersion(getDb(), ORGANIZATION_ID)
    const auth = authorization({ userId })
    const store = createStore()
    const publish = () =>
      store.publishAccountPage({
        authorization: auth,
        accounts: [account],
        nextPageToken: null,
        contentDeadlineMs: nowMs + DAY_MS,
      })
    const page = await publish()
    if (!page.ok) throw new Error('Expected returning member to discover accounts')
    await expect(
      store.invalidateUser({ organizationId: ORGANIZATION_ID, userId }),
    ).resolves.toBe(true)
    await expect(
      store.resolveAccount({
        accountRef: page.value.items[0]!.accountRef,
        authorization: auth,
      }),
    ).resolves.toMatchObject({ ok: true })
    await expect(publish()).resolves.toMatchObject({ ok: true })
  })

  it('resumes account references and bounded cursors after store recreation', async () => {
    const published = await createStore().publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: 'next-accounts-page',
      contentDeadlineMs: nowMs + DAY_MS,
      cursorRedemptionBudget: 2,
    })
    expect(published.ok).toBe(true)
    if (!published.ok || !published.value.nextCursor) return

    const recreated = createStore()
    await expect(
      recreated.resolveAccount({
        accountRef: published.value.items[0]!.accountRef,
        authorization: authorization(),
      }),
    ).resolves.toMatchObject({ ok: true, accountId: account.accountId })
    await expect(
      recreated.resolveAccount({
        accountRef: published.value.items[0]!.accountRef,
        authorization: authorization({ connectionAccessVersion: 6 }),
      }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    for (let redemption = 0; redemption < 2; redemption += 1) {
      await expect(
        recreated.redeemAccountsCursor({
          cursorRef: published.value.nextCursor,
          authorization: authorization(),
        }),
      ).resolves.toMatchObject({ ok: true, pageToken: 'next-accounts-page' })
    }
    await expect(
      recreated.redeemAccountsCursor({
        cursorRef: published.value.nextCursor,
        authorization: authorization(),
      }),
    ).resolves.toEqual({ ok: false, code: 'budget_exhausted' })

    await expect(
      recreated.publishAccountPage({
        authorization: authorization(),
        accounts: [],
        nextPageToken: null,
        contentDeadlineMs: nowMs + DAY_MS,
      }),
    ).resolves.toMatchObject({ ok: true, value: { items: [], nextCursor: null } })
  })

  // `credentialGeneration` is the only member a routine token refresh moves, once
  // an hour. A discovery page published before the refresh must still resolve
  // after it, because the leases, the authorizer and the import approval already
  // tolerate it; a revocation moves the lifecycle and access versions instead.
  it('resolves a reference across a token refresh, never across a rollback or a revocation', async () => {
    const atGeneration = (credentialGeneration: number) =>
      authorization({
        credentialGeneration,
        authorizationVector: Object.freeze({
          policyVersion: 11,
          permissionVersion: generation,
          credentialGeneration,
        }),
      })
    const store = createStore()
    const published = await store.publishAccountPage({
      authorization: atGeneration(7),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(published.ok).toBe(true)
    if (!published.ok) return
    const accountRef = published.value.items[0]!.accountRef

    await expect(
      store.resolveAccount({ accountRef, authorization: atGeneration(8) }),
    ).resolves.toMatchObject({ ok: true, accountId: account.accountId })
    await expect(
      store.resolveAccount({ accountRef, authorization: atGeneration(6) }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    await expect(
      store.resolveAccount({
        accountRef,
        authorization: { ...atGeneration(8), connectionLifecycleVersion: 4 },
      }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
  })

  it('claims, releases, and consumes an exact candidate set transactionally', async () => {
    const store = createStore()
    const accountsPage = await store.publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(accountsPage.ok).toBe(true)
    if (!accountsPage.ok) return
    const candidatePage = await store.publishCandidatePage({
      authorization: authorization(),
      account: {
        accountRef: accountsPage.value.items[0]!.accountRef,
        accountId: account.accountId,
        displayName: account.displayName,
      },
      candidates: candidates(0, 2),
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(candidatePage.ok).toBe(true)
    if (!candidatePage.ok) return
    const refs = candidatePage.value.items.map((item) => item.candidateRef!)
    const recreated = createStore()
    const claim = {
      candidateRefs: refs,
      organizationId: ORGANIZATION_ID,
      userId: USER_ID,
      requestId: FIRST_REQUEST_ID,
    }

    const firstClaim = await recreated.claimCandidates(claim)
    expect(firstClaim).toMatchObject({ ok: true })
    if (!firstClaim.ok) return
    expect(firstClaim.candidates.map((item) => item.candidate.locationId)).toEqual([
      'durable-location-0',
      'durable-location-1',
    ])
    await expect(recreated.claimCandidates(claim)).resolves.toMatchObject({ ok: true })
    await expect(
      recreated.claimCandidates({ ...claim, requestId: SECOND_REQUEST_ID }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    await expect(recreated.releaseCandidateClaims(claim)).resolves.toBe(true)
    const secondClaim = { ...claim, requestId: SECOND_REQUEST_ID }
    await expect(recreated.claimCandidates(secondClaim)).resolves.toMatchObject({
      ok: true,
    })
    await expect(recreated.consumeCandidateClaims(secondClaim)).resolves.toBe(true)
    await expect(
      recreated.resolveCandidate({
        candidateRef: refs[0]!,
        authorization: authorization(),
      }),
    ).resolves.toEqual({ ok: false, code: 'not_found' })
  })

  it('fences invalidation races and fails expired references closed', async () => {
    const store = createStore()
    const first = await store.publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    await expect(
      store.invalidateConnection({
        organizationId: ORGANIZATION_ID,
        connectionId: CONNECTION_ID,
      }),
    ).resolves.toBe(true)
    await expect(
      store.resolveAccount({
        accountRef: first.value.items[0]!.accountRef,
        authorization: authorization(),
      }),
    ).resolves.toEqual({ ok: false, code: 'not_found' })
    await expect(
      store.publishAccountPage({
        authorization: authorization(),
        accounts: [account],
        nextPageToken: null,
        contentDeadlineMs: nowMs + DAY_MS,
      }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })

    nowMs += 31_000
    const expiring = await store.publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + 1_000,
    })
    expect(expiring.ok).toBe(true)
    if (!expiring.ok) return
    nowMs += 1_001
    await expect(
      store.resolveAccount({
        accountRef: expiring.value.items[0]!.accountRef,
        authorization: authorization(),
      }),
    ).resolves.toEqual({ ok: false, code: 'expired' })
  })

  it('refuses a reference to another organization, user or connection', async () => {
    const store = createStore()
    const published = await store.publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(published.ok).toBe(true)
    if (!published.ok) return
    const accountRef = published.value.items[0]!.accountRef
    const foreign = [
      authorization({ organizationId: 'org-durable-google-import-foreign' }),
      authorization({ userId: 'user-durable-google-import-foreign' }),
      authorization({ connectionId: '82000000-0000-4000-8000-000000000009' }),
    ]

    for (const other of foreign) {
      await expect(
        store.resolveAccount({ accountRef, authorization: other }),
      ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    }
    await expect(
      store.resolveAccount({ accountRef, authorization: authorization() }),
    ).resolves.toMatchObject({ ok: true, accountId: account.accountId })
    await expect(
      store.resolveAccount({
        accountRef: 'not-a-server-identifier',
        authorization: authorization(),
      }),
    ).resolves.toEqual({ ok: false, code: 'malformed' })
  })

  it('refuses a candidate claim from another organization or user', async () => {
    const store = createStore()
    const accountsPage = await store.publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(accountsPage.ok).toBe(true)
    if (!accountsPage.ok) return
    const page = await store.publishCandidatePage({
      authorization: authorization(),
      account: {
        accountRef: accountsPage.value.items[0]!.accountRef,
        accountId: account.accountId,
        displayName: account.displayName,
      },
      candidates: candidates(0, 1),
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(page.ok).toBe(true)
    if (!page.ok) return
    const claim = {
      candidateRefs: [page.value.items[0]!.candidateRef!],
      organizationId: ORGANIZATION_ID,
      userId: USER_ID,
      requestId: FIRST_REQUEST_ID,
    }

    await expect(
      store.claimCandidates({
        ...claim,
        organizationId: 'org-durable-google-import-foreign',
      }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    await expect(
      store.claimCandidates({ ...claim, userId: 'user-durable-google-import-foreign' }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    await expect(store.claimCandidates(claim)).resolves.toMatchObject({ ok: true })
  })

  const publishPage = () =>
    createStore().publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })

  it('holds authority until the last discovery checkpoint commits', async () => {
    const db = getDb()
    const run = db.transaction.bind(db)
    const publish = vi.spyOn(db, 'transaction').mockImplementationOnce((operation) =>
      run(async (tx) => {
        const page = await operation(tx)
        // A second transaction cannot take the lock a concurrent demotion needs.
        await expect(
          lease.pool.query(
            'SELECT id FROM google_connections WHERE id = $1 FOR NO KEY UPDATE NOWAIT',
            [CONNECTION_ID],
          ),
        ).rejects.toMatchObject({ code: '55P03' })
        return page
      }),
    )
    try {
      await expect(publishPage()).resolves.toMatchObject({ ok: true })
    } finally {
      publish.mockRestore()
    }
  })

  it('refuses discovery that starts while departure is committing', async () => {
    const conn = await lease.pool.connect()
    try {
      await conn.query('BEGIN')
      await conn.query(
        'UPDATE google_connections SET lifecycle_version = 4 WHERE id = $1',
        [CONNECTION_ID],
      )
      const { rows } = await conn.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      let completed = false
      const pending = publishPage().finally(() => {
        completed = true
      })
      await vi.waitFor(async () => {
        const waiting = await conn.query(
          'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
          [rows[0]!.pid],
        )
        expect(completed || waiting.rowCount === 1).toBe(true)
      })
      await conn.query('COMMIT')
      await expect(pending).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    } finally {
      await conn.query('ROLLBACK')
      await conn.query(
        'UPDATE google_connections SET lifecycle_version = 3 WHERE id = $1',
        [CONNECTION_ID],
      )
      conn.release()
    }
  })

  it('invalidates departed grants while the replacement can keep and publish references', async () => {
    await seedConnectionOwner(getDb(), ORGANIZATION_ID, 'replacement-admin')
    generation = await fetchPermissionVersion(getDb(), ORGANIZATION_ID)
    const store = createStore()
    const old = authorization()
    const current = authorization({
      userId: 'replacement-admin',
      connectionLifecycleVersion: 5,
      connectionAccessVersion: 7,
      credentialGeneration: 8,
    })
    const publish = (grant: ImportDiscoveryAuthorization) =>
      store.publishAccountPage({
        authorization: grant,
        accounts: [account],
        nextPageToken: null,
        contentDeadlineMs: nowMs + DAY_MS,
      })
    const expired = await publish(old)
    if (!expired.ok) throw new Error('missing original reference')
    await lease.pool.query(
      'UPDATE google_connections SET lifecycle_version = 5, access_version = 7, credential_generation = 8, credential_authorized_by = $2 WHERE id = $1',
      [CONNECTION_ID, current.userId],
    )
    try {
      const kept = await publish(current)
      if (!kept.ok) throw new Error('missing replacement reference')
      await expect(
        store.invalidateConnection({
          organizationId: ORGANIZATION_ID,
          connectionId: CONNECTION_ID,
          throughLifecycleVersion: 4,
        }),
      ).resolves.toBe(true)
      await expect(
        store.resolveAccount({
          accountRef: expired.value.items[0]!.accountRef,
          authorization: old,
        }),
      ).resolves.toEqual({ ok: false, code: 'not_found' })
      await expect(publish(old)).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
      await expect(
        store.resolveAccount({
          accountRef: kept.value.items[0]!.accountRef,
          authorization: current,
        }),
      ).resolves.toMatchObject({ ok: true })
      await expect(publish(current)).resolves.toMatchObject({ ok: true })
    } finally {
      await lease.pool.query(
        'UPDATE google_connections SET lifecycle_version = 3, access_version = 5, credential_generation = 7, credential_authorized_by = $2 WHERE id = $1',
        [CONNECTION_ID, USER_ID],
      )
    }
  })

  it('drops pending references when the connection is relinked', async () => {
    const store = createStore()
    const published = await store.publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(published.ok).toBe(true)
    if (!published.ok) return
    const accountRef = published.value.items[0]!.accountRef

    await expect(
      store.resolveAccount({
        accountRef,
        authorization: authorization({ connectionLifecycleVersion: 4 }),
      }),
    ).resolves.toEqual({ ok: false, code: 'binding_mismatch' })
    await expect(
      store.invalidateConnection({
        organizationId: ORGANIZATION_ID,
        connectionId: CONNECTION_ID,
      }),
    ).resolves.toBe(true)
    await expect(
      store.resolveAccount({ accountRef, authorization: authorization() }),
    ).resolves.toEqual({ ok: false, code: 'not_found' })
    const remaining = await lease.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM google_import_discovery_records WHERE organization_id = $1',
      [ORGANIZATION_ID],
    )
    expect(remaining.rows[0]?.count).toBe('0')
  })

  it('checkpoints more than 2,000 candidates without a fleet-total cap', async () => {
    const store = createStore()
    const accountsPage = await store.publishAccountPage({
      authorization: authorization(),
      accounts: [account],
      nextPageToken: null,
      contentDeadlineMs: nowMs + DAY_MS,
    })
    expect(accountsPage.ok).toBe(true)
    if (!accountsPage.ok) return
    const accountRef = accountsPage.value.items[0]!.accountRef

    for (let page = 0; page < 21; page += 1) {
      const published = await store.publishCandidatePage({
        authorization: authorization(),
        account: {
          accountRef,
          accountId: account.accountId,
          displayName: account.displayName,
        },
        candidates: candidates(page * 100, 100),
        nextPageToken: null,
        contentDeadlineMs: nowMs + DAY_MS,
      })
      expect(published.ok).toBe(true)
    }
    const count = await lease.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM google_import_discovery_records
        WHERE organization_id = $1 AND audience = 'import_candidate'`,
      [ORGANIZATION_ID],
    )
    expect(count.rows[0]?.count).toBe('2100')
  })
})
