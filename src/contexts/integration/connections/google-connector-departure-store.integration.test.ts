import { randomUUID } from 'node:crypto'
import { createAtomicIdentityCommandStore } from '#/contexts/identity/members/identity-command-store.server'
import { identityMemberRemoved } from '#/contexts/identity/domain/events'
import { fetchPermissionVersion } from '#/shared/db/role-definitions'
import { createActiveMemberAuthResolver } from '../provider/active-member-auth.adapter.server'
import { and, eq, sql } from 'drizzle-orm'
import { outboxEvents } from '#/shared/db/schema/outbox.schema'
import { createConsumerRegistry } from '#/shared/outbox'
import { buildConsumerEvent } from '#/shared/outbox/envelope'
import { createOutboxRepository } from '#/shared/outbox/infrastructure/outbox-repository'
import { registerMemberDepartureConsumers } from './member-departure-outbox-consumers.server'
import { googleImports } from '#/shared/db/schema/google-import.schema'
import { integrationGoogleAccountConnected } from '../domain/events'
import { createGoogleImportLifecycle } from '../imports/google-import-lifecycle.server'
import { useImportStoreFixtures } from '../imports/import-store.test-fixtures'
import { prepareGoogleConnectorDeparture } from './prepare-google-connector-departure.server'
import { createAtomicIntegrationCommandStore } from './integration-command-store.server'
import { reconnectCommand } from './integration-command-store.test-fixtures'
import { seedConnectionOwner } from './google-connection.test-fixtures'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getEnv } from '#/shared/config/env'
import { getDb } from '#/shared/db'
import { googleConnectionId, organizationId, userId } from '#/shared/domain/ids'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import { createGoogleConnectorDepartureStore } from './google-connector-departure-store.server'
import { seedGoogleConnection } from '#/shared/testing/google-connection-seed'

const ORGANIZATION_ID = organizationId('org-google-connector-departure-store')
const CONNECTOR_USER_ID = userId('user-google-connector-departure-store')
const REAUTHORIZER_USER_ID = userId('user-google-connector-reauthorizer-store')
const CONNECTION_A = googleConnectionId('81000000-0000-4000-8000-000000000001')
const CONNECTION_B = googleConnectionId('81000000-0000-4000-8000-000000000002')
const CONNECTION_REAUTHORIZED = googleConnectionId('81000000-0000-4000-8000-000000000003')
const NOW = new Date('2026-08-27T01:00:00.000Z')

describe('PostgreSQL Google connector departure store', () => {
  let lease: TestLease

  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL)
    await lease.pool.query('DELETE FROM outbox_events WHERE organization_id = $1', [
      ORGANIZATION_ID,
    ])
    await lease.pool.query('DELETE FROM google_connections WHERE organization_id = $1', [
      ORGANIZATION_ID,
    ])
    await seedGoogleConnection(lease.pool, {
      id: CONNECTION_A,
      organizationId: ORGANIZATION_ID,
      googleSubject: `subject-${CONNECTION_A}`,
      accessToken: 'access-a',
      refreshToken: 'refresh-a',
      scopes: ['scope'],
      connectedBy: CONNECTOR_USER_ID,
      credentialAuthorizedBy: CONNECTOR_USER_ID,
      credentialAuthorizedAt: new Date(),
      status: 'active',
      lifecycleVersion: 7,
      accessVersion: 11,
      credentialGeneration: 3,
    })
    await seedGoogleConnection(lease.pool, {
      id: CONNECTION_B,
      organizationId: ORGANIZATION_ID,
      googleSubject: `subject-${CONNECTION_B}`,
      accessToken: 'access-b',
      refreshToken: 'refresh-b',
      scopes: ['scope'],
      connectedBy: CONNECTOR_USER_ID,
      credentialAuthorizedBy: CONNECTOR_USER_ID,
      credentialAuthorizedAt: new Date(),
      status: 'degraded',
      lifecycleVersion: 13,
      accessVersion: 17,
      credentialGeneration: 5,
    })
    await seedGoogleConnection(lease.pool, {
      id: CONNECTION_REAUTHORIZED,
      organizationId: ORGANIZATION_ID,
      googleSubject: `subject-${CONNECTION_REAUTHORIZED}`,
      accessToken: 'access-c',
      refreshToken: 'refresh-c',
      scopes: ['scope'],
      connectedBy: CONNECTOR_USER_ID,
      credentialAuthorizedBy: REAUTHORIZER_USER_ID,
      credentialAuthorizedAt: new Date(),
      status: 'active',
      lifecycleVersion: 19,
      accessVersion: 23,
      credentialGeneration: 7,
    })
  })

  afterAll(async () => {
    await lease?.pool.query('DELETE FROM outbox_events WHERE organization_id = $1', [
      ORGANIZATION_ID,
    ])
    await lease?.pool.query('DELETE FROM google_connections WHERE organization_id = $1', [
      ORGANIZATION_ID,
    ])
    await lease?.release()
  })

  it('fences every current grant once, preserves first-connection provenance, and retries idempotently', async () => {
    const store = createGoogleConnectorDepartureStore(getDb())
    const first = await store.fenceForDeparture({
      organizationId: ORGANIZATION_ID,
      connectorUserId: CONNECTOR_USER_ID,
      cause: 'member_removed',
      occurredAt: NOW,
    })

    expect(first).toEqual({
      connections: [
        { connectionId: CONNECTION_A, throughLifecycleVersion: 8 },
        { connectionId: CONNECTION_B, throughLifecycleVersion: 14 },
      ],
      transitionedConnectionIds: [CONNECTION_A, CONNECTION_B],
    })
    const rows = await lease.pool.query<{
      id: string
      connected_by: string
      credential_authorized_by: string | null
      status: string
      lifecycle_version: number
      access_version: number
      status_reason: string | null
    }>(
      `SELECT id, connected_by, credential_authorized_by, status,
              lifecycle_version, access_version, status_reason
         FROM google_connections
        WHERE organization_id = $1
        ORDER BY id`,
      [ORGANIZATION_ID],
    )
    expect(rows.rows).toEqual([
      {
        id: CONNECTION_A,
        connected_by: CONNECTOR_USER_ID,
        credential_authorized_by: CONNECTOR_USER_ID,
        status: 'reauth_required',
        lifecycle_version: 8,
        access_version: 12,
        status_reason: 'connector_departure_member_removed',
      },
      {
        id: CONNECTION_B,
        connected_by: CONNECTOR_USER_ID,
        credential_authorized_by: CONNECTOR_USER_ID,
        status: 'reauth_required',
        lifecycle_version: 14,
        access_version: 18,
        status_reason: 'connector_departure_member_removed',
      },
      {
        id: CONNECTION_REAUTHORIZED,
        connected_by: CONNECTOR_USER_ID,
        credential_authorized_by: REAUTHORIZER_USER_ID,
        status: 'active',
        lifecycle_version: 19,
        access_version: 23,
        status_reason: null,
      },
    ])
    const facts = await lease.pool.query(
      `SELECT source_aggregate_id AS aggregate_id, payload->'throughLifecycleVersion' AS cutoff
         FROM outbox_events
        WHERE organization_id = $1
          AND event_type = 'integration.google_account.reauthorization_required'
        ORDER BY source_aggregate_id`,
      [ORGANIZATION_ID],
    )
    expect(facts.rows).toEqual([
      { aggregate_id: CONNECTION_A, cutoff: 8 },
      { aggregate_id: CONNECTION_B, cutoff: 14 },
    ])

    await expect(
      store.fenceForDeparture({
        organizationId: ORGANIZATION_ID,
        connectorUserId: CONNECTOR_USER_ID,
        cause: 'member_removed',
        occurredAt: new Date(NOW.getTime() + 1_000),
      }),
    ).resolves.toEqual({
      connections: [
        { connectionId: CONNECTION_A, throughLifecycleVersion: 8 },
        { connectionId: CONNECTION_B, throughLifecycleVersion: 14 },
      ],
      transitionedConnectionIds: [],
    })
    const factCount = await lease.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM outbox_events
        WHERE organization_id = $1
          AND event_type = 'integration.google_account.reauthorization_required'`,
      [ORGANIZATION_ID],
    )
    expect(factCount.rows[0]?.count).toBe('2')
  })
})

describe.each(['removal', 'connector', 'worker'])('own grant with %s first', (first) => {
  const fx = useImportStoreFixtures({ orgPrefix: `google-import-own-${first}` })
  it('keeps reconnect guidance when the importer rejoins before either fact arrives', async () => {
    const { db, store, NOW, ORG_A, USER_ID } = fx
    const org = organizationId(ORG_A)
    const owner = userId(`${ORG_A}-other`)
    await seedConnectionOwner(db, org, owner)
    await seedConnectionOwner(db, org, USER_ID)
    const work = fx.intent(org, 1, NOW, {
      actor: USER_ID,
      lifecycleVersion: 1,
      accessVersion: 1,
      credentialGeneration: 1,
      permissionVersion: await fetchPermissionVersion(db, org),
    })
    await store.commitImport(work)
    const claim = {
      organizationId: org,
      itemId: work.items[0]!.id,
      retryRevision: 0,
      dispatchEpoch: 0,
      claimFence: randomUUID(),
      now: NOW,
    }
    if (first === 'worker') {
      await expect(
        store.claimItem({
          ...claim,
          attemptOrdinal: 1,
          leaseExpiresAt: new Date(NOW.getTime() + 60000),
        }),
      ).resolves.toMatchObject({ kind: 'claimed' })
    }
    await createAtomicIdentityCommandStore(db, randomUUID).removeMember({
      organizationId: org,
      memberId: `${org}:${USER_ID}`,
      actorUserId: owner,
      event: identityMemberRemoved({
        organizationId: org,
        userId: userId(USER_ID),
        removedBy: owner,
        occurredAt: NOW,
      }),
    })
    await seedConnectionOwner(db, org, USER_ID)
    const lifecycle = fx.lifecycle(NOW)
    const registry = createConsumerRegistry()
    registerMemberDepartureConsumers(registry, {
      prepareDeparture: prepareGoogleConnectorDeparture({
        store: createGoogleConnectorDepartureStore(db),
        clock: () => NOW,
        cancelGoogleImportsForConnection: lifecycle.cancelConnection,
      }),
      cancelImportsForConnection: lifecycle.cancelConnection,
      cancelImportsForUser: lifecycle.cancelUser,
      resolveActiveMember: createActiveMemberAuthResolver(db),
      receipts: createOutboxRepository(db),
    })
    const deliver = async (eventType: string) => {
      const [row] = await db
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.organizationId, org),
            eq(outboxEvents.eventType, eventType),
          ),
        )
      if (!row) throw new Error(`Missing ${eventType}`)
      const fact = buildConsumerEvent({ ...row, recordedAt: row.createdAt })
      await registry.listFor(fact.eventType)[0]!.handler(fact)
    }
    if (first === 'worker') {
      await expect(
        store.completeClaim({
          ...claim,
          outcomeCode: 'authorization_changed',
          retainRetryState: false,
        }),
      ).resolves.toBe('completed')
    }
    if (first === 'removal') await deliver('identity.member.removed')
    await deliver('integration.google_account.reauthorization_required')
    if (first !== 'removal') await deliver('identity.member.removed')
    expect(await store.getProgress(org, USER_ID, work.id)).toMatchObject({
      items: [
        { status: 'failed', outcomeCode: 'reconnect_required', userAction: 'reconnect' },
      ],
    })
  })
})

describe.each([
  ['delivery', 'before first delivery'],
  ['retry', 'before retrying a failed delivery'],
  ['start', 'before cleanup'],
  ['parents', 'between parent batches'],
  ['items', 'between item batches'],
])('reconnecting %s', (timing, description) => {
  const fx = useImportStoreFixtures({ orgPrefix: `google-departure-${timing}` })
  it(`preserves replacement imports when the next admin reconnects ${description}`, async () => {
    const { db, store, NOW, ORG_A, USER_ID, intent, commit, readItem } = fx
    const old = await commit(ORG_A)
    const second = await commit(ORG_A)
    const connectionId = googleConnectionId(old.items[0]!.connectionId)
    const org = organizationId(ORG_A)
    const actor = userId('replacement-admin')
    await seedConnectionOwner(db, org, actor)
    const replacement = intent(ORG_A, 1, NOW, {
      actor,
      lifecycleVersion: 3,
      accessVersion: 3,
      credentialGeneration: 2,
    })
    const reconnect = async () => {
      await createAtomicIntegrationCommandStore(db, () => NOW).reconnectGoogleAccount({
        ...reconnectCommand({
          lifecycleVersion: 2,
          accessVersion: 2,
          credentialGeneration: 1,
        }),
        organizationId: org,
        connectionId,
        googleSubject: ORG_A,
        event: integrationGoogleAccountConnected({
          connectionId,
          organizationId: org,
          userId: actor,
          occurredAt: NOW,
        }),
      })
      await expect(store.commitImport(replacement)).resolves.toBe('committed')
    }

    let batches = 0
    const lifecycle = createGoogleImportLifecycle({
      store: {
        ...store,
        listLifecycleScopeParents: async (scope) => {
          if (timing === 'parents' && batches++ === 1) await reconnect()
          return store.listLifecycleScopeParents(scope, 1)
        },
        listLifecycleScopeItems: async (scope) => {
          if (timing === 'items' && batches++ === 1) await reconnect()
          return store.listLifecycleScopeItems(scope, 1)
        },
      },
      clock: () => NOW,
      propertyBindingApi: fx.propertyApi(),
      newEventId: randomUUID,
    })
    const prepareDeparture = prepareGoogleConnectorDeparture({
      store: createGoogleConnectorDepartureStore(db),
      clock: () => NOW,
      cancelGoogleImportsForConnection: async (...args) => {
        if (timing === 'start') await reconnect()
        return lifecycle.cancelConnection(...args)
      },
    })
    if (timing === 'delivery' || timing === 'retry') {
      await store.terminalizeItem({
        organizationId: org,
        itemId: second.items[0]!.id,
        retryRevision: 0,
        authority: { kind: 'lifecycle' },
        now: NOW,
        outcomeCode: 'temporarily_unavailable',
        retainRetryState: true,
      })
      await seedConnectionOwner(db, org, userId(USER_ID))
      await db.execute(
        sql`UPDATE member SET role = 'admin' WHERE "organizationId" = ${org} AND "userId" = ${USER_ID}`,
      )
      const [row] = await db
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.organizationId, org),
            eq(
              outboxEvents.eventType,
              'integration.google_account.reauthorization_required',
            ),
          ),
        )
      if (!row) throw new Error('Membership trigger did not emit a fence')
      const fact = buildConsumerEvent({ ...row, recordedAt: row.createdAt })
      expect(fact.payload).toMatchObject({ throughLifecycleVersion: 2 })
      const registry = createConsumerRegistry()
      let failed = false
      registerMemberDepartureConsumers(registry, {
        prepareDeparture,
        cancelImportsForConnection: async (...args) => {
          if (timing === 'retry' && !failed) {
            failed = true
            throw new Error('cleanup interrupted')
          }
          return lifecycle.cancelConnection(...args)
        },
        cancelImportsForUser: lifecycle.cancelUser,
        resolveActiveMember: async () => null,
        receipts: createOutboxRepository(db),
      })
      const deliver = () => registry.listFor(fact.eventType)[0]!.handler(fact)
      if (timing === 'retry')
        await expect(deliver()).rejects.toThrow('cleanup interrupted')
      await reconnect()
      await deliver()
    } else {
      await prepareDeparture({
        organizationId: org,
        connectorUserId: userId(USER_ID),
        cause: 'account_admin_role_lost',
      })
    }

    const completed = await Promise.all(
      [...old.items, ...second.items].map((item) => readItem(item.id)),
    )
    // A reconnect between item batches leaves one historical failure. The
    // next batch sees the active replacement while applying the same cutoff.
    const replaced = expect.objectContaining({
      status: 'cancelled',
      outcomeCode: 'authorization_changed',
      connectionId: null,
    })
    const beforeReconnect = expect.objectContaining({
      status: 'failed',
      outcomeCode: 'reconnect_required',
      connectionId: null,
    })
    expect(completed).toHaveLength(2)
    expect(completed).toContainEqual(replaced)
    if (timing === 'items') expect(completed).toContainEqual(beforeReconnect)
    else expect(completed).toEqual([replaced, replaced])
    await expect(readItem(replacement.items[0]!.id)).resolves.toMatchObject({
      status: 'pending',
      connectionId,
      expectedConnectionLifecycleVersion: 3,
    })
    const [parent] = await db
      .select()
      .from(googleImports)
      .where(eq(googleImports.id, replacement.id))
    expect(parent?.deletionFence).toBe(0)
  })
})
