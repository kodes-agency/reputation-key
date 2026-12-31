import { RETENTION_RULES } from '#/shared/jobs/retention-sweep.job'
import { executeRetentionRule } from '#/shared/db/retention/execute-retention-rule'
import { durableConsumersFor } from '#/shared/governance/event-job-catalogue'
import { createOutboxRepository } from '#/shared/outbox/infrastructure/outbox-repository'
import { createOutboxRelay } from '#/shared/outbox/relay'
import { googleImports } from '#/shared/db/schema/google-import.schema'
import { fetchPermissionVersion } from '#/shared/db/role-definitions'
import { googleConnections } from '#/shared/db/schema/google-connection.schema'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { sql, eq } from 'drizzle-orm'
import { completeImportsForRestore } from './import-completion.server'
import { createGoogleImportLifecycle } from './google-import-lifecycle.server'
import { useImportStoreFixtures } from './import-store.test-fixtures'
import { seedConnectionOwner } from '../connections/google-connection.test-fixtures'

const minuteAfter = (at: Date) => new Date(at.getTime() + 60_000)

describe('Google import completion and follow-up crash recovery (real PostgreSQL)', () => {
  const fx = useImportStoreFixtures({ orgPrefix: 'google-import-completion' })
  const { NOW, ORG_A, USER_ID, commit, readItem, createProperty } = fx
  const { committedProperty, markPublished, restoreDeps, lifecycle, snapshots } = fx

  it.each(['worker', 'cleanup'])(
    'preserves reconnect guidance when %s handles a revoked grant first',
    async (first) => {
      const work = await commit()
      const item = work.items[0]!
      if (first === 'worker') {
        await fx.store.terminalizeItem({
          organizationId: ORG_A,
          itemId: item.id,
          retryRevision: 0,
          authority: { kind: 'lifecycle' },
          now: NOW,
          outcomeCode: 'reconnect_required',
          retainRetryState: false,
        })
      }
      await lifecycle(NOW).cancelConnection(
        ORG_A,
        item.connectionId,
        item.expectedConnectionLifecycleVersion,
        'reconnect_required',
      )
      expect(await readItem(item.id)).toMatchObject({
        status: 'failed',
        outcomeCode: 'reconnect_required',
        connectionId: null,
      })
    },
  )

  it('keeps the Property link when departure cleanup reconciles a committed receipt', async () => {
    const work = await commit()
    const item = work.items[0]!
    await createProperty(work)
    await lifecycle(NOW).cancelConnection(
      ORG_A,
      item.connectionId,
      item.expectedConnectionLifecycleVersion,
    )
    expect(await readItem(item.id)).toMatchObject({
      status: 'imported',
      destinationPropertyId: item.destinationPropertyId,
      connectionId: null,
      providerLocationSuffix: null,
    })
  })

  it('waits behind the item effect, then adopts the Property commit after the worker dies', async () => {
    const work = await commit()
    const item = work.items[0]!
    const fence = randomUUID()
    await expect(
      fx.store.claimItem({
        organizationId: ORG_A,
        itemId: item.id,
        retryRevision: 0,
        dispatchEpoch: 0,
        attemptOrdinal: 1,
        claimFence: fence,
        now: NOW,
        leaseExpiresAt: minuteAfter(NOW),
      }),
    ).resolves.toMatchObject({ kind: 'claimed' })
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const death = new Error('worker died after Property commit')
    const effect = fx.store.runClaimedEffect(
      {
        organizationId: ORG_A,
        itemId: item.id,
        retryRevision: 0,
        dispatchEpoch: 0,
        attemptOrdinal: 1,
        claimFence: fence,
        now: NOW,
      },
      async () => {
        entered.resolve()
        await release.promise
        await createProperty(work)
        throw death
      },
    )
    const observedDeath = expect(effect).rejects.toBe(death)
    await entered.promise
    const sweep = lifecycle(new Date(item.effectDeadlineAt.getTime() + 1)).sweep()
    try {
      // A database-observed barrier, rather than a timing guess: lifecycle is
      // blocked behind the worker before the Property transaction is committed.
      await vi.waitFor(async () => {
        const blocked = await fx.lease.pool.query(
          "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND (query LIKE '%google_import_items%' OR query LIKE '%google_imports%')",
        )
        expect(blocked.rows[0].count).toBeGreaterThan(0)
      })
    } finally {
      release.resolve()
    }
    await observedDeath
    await sweep
    await expect(readItem(item.id)).resolves.toMatchObject({
      status: 'imported',
      outcomeCode: 'imported',
      destinationPropertyId: item.destinationPropertyId,
      nextDispatchAt: null,
    })
    await expect(fx.store.getProgress(ORG_A, USER_ID, work.id)).resolves.toMatchObject({
      status: 'completed',
      processedCount: 1,
      counts: { imported: 1, failed: 0, processing: 0 },
    })
    expect(
      await snapshots().readHistoryCutoff({
        organizationId: organizationId(ORG_A),
        propertyId: propertyId(item.destinationPropertyId),
        sourceEpoch: 0,
      }),
    ).not.toBeNull()
  })

  it('keeps binding obligations recoverable after the ordinary redelivery budget', async () => {
    const { event } = await committedProperty()
    await markPublished(event.eventId, { consumerRedeliveryAttempts: 3 })
    const repo = createOutboxRepository(fx.db)
    const due = await createOutboxRelay(repo, undefined).sweep()
    const delivery = due.find((row) => row.subjectId === event.eventId)
    expect(delivery).toBeDefined()
    expect(await repo.delivery.workItems.inspect(ORG_A, delivery!.id)).toMatchObject({
      state: 'pending',
      attempts: 0,
    })
  })

  it('uses receipt authority and the historical cutoff during isolated restore completion', async () => {
    const work = await commit()
    await createProperty(work)
    await fx.db.transaction((tx) => completeImportsForRestore(tx, restoreDeps(), NOW))
    await expect(readItem(work.items[0]!.id)).resolves.toMatchObject({
      status: 'imported',
      destinationPropertyId: work.items[0]!.destinationPropertyId,
      connectionId: null,
      existingPropertyId: null,
      providerAccountSuffix: null,
      providerLocationSuffix: null,
      googleReviewUri: null,
      googlePrimaryCategory: null,
      expectedConnectionLifecycleVersion: null,
      expectedConnectionAccessVersion: null,
      expectedCredentialGeneration: null,
      expectedExecutionPolicyVersion: null,
      expectedActorRole: null,
      expectedPermissionDigest: null,
      expectedPrincipalKind: null,
      expectedPermissionVersion: null,
      expectedSourceEpoch: null,
      expectedProfileVersion: null,
      claimFence: null,
      claimLeaseExpiresAt: null,
      nextDispatchAt: null,
    })
    expect(
      await snapshots().readHistoryCutoff({
        organizationId: organizationId(ORG_A),
        propertyId: propertyId(work.items[0]!.destinationPropertyId),
        sourceEpoch: 0,
      }),
    ).not.toBeNull()
  })

  it('preserves explicit cancellation and restore outcomes on a revoked grant', async () => {
    const cancelled = await commit(fx.ORG_B)
    const restored = await commit(fx.ORG_B)
    await fx.db
      .update(googleConnections)
      .set({ status: 'reauth_required', lifecycleVersion: 2, accessVersion: 2 })
      .where(eq(googleConnections.organizationId, fx.ORG_B))
    await lifecycle(NOW).cancelRequest(fx.ORG_B, cancelled.id)
    await fx.db.transaction((tx) => completeImportsForRestore(tx, restoreDeps(), NOW))
    expect(await readItem(cancelled.items[0]!.id)).toMatchObject({
      status: 'cancelled',
      outcomeCode: 'user_cancelled',
    })
    expect(await readItem(restored.items[0]!.id)).toMatchObject({
      status: 'cancelled',
      outcomeCode: 'authorization_changed',
    })
  })
  it('retains an overdue binding fact until every durable consumer acknowledges it', async () => {
    const { event } = await committedProperty()
    await markPublished(event.eventId)
    const original = RETENTION_RULES.find(
      (rule) => rule.subject === 'outbox_events.published',
    )!
    const rule = {
      ...original,
      extraWhere: `(${original.extraWhere}) AND organization_id = '${ORG_A}'`,
    }
    const cutoff = new Date(NOW.getTime() + 31 * 86_400_000)
    await expect(executeRetentionRule(fx.db, rule, { cutoff })).resolves.toMatchObject({
      rowsDeleted: 0,
    })
    const receipts = createOutboxRepository(fx.db)
    for (const { name } of durableConsumersFor(event.eventType))
      await receipts.insertReceipt(event.eventId, name, 'applied')
    await expect(executeRetentionRule(fx.db, rule, { cutoff })).resolves.toMatchObject({
      rowsDeleted: 1,
    })
  })
  it('starts the retention clock of a restored import whose items are all terminal', async () => {
    const work = await commit()
    await createProperty(work)
    await fx.store.reconcileFromReceipt({
      organizationId: ORG_A,
      itemId: work.items[0]!.id,
      now: NOW,
    })
    await fx.db
      .update(googleImports)
      .set({ firstTerminalAt: null, purgeAt: null })
      .where(eq(googleImports.id, work.id))
    await fx.db.transaction((tx) => completeImportsForRestore(tx, restoreDeps(), NOW))
    await expect(fx.store.getProgress(ORG_A, USER_ID, work.id)).resolves.toMatchObject({
      status: 'completed',
      processedCount: 1,
      counts: { pending: 0, imported: 1 },
    })
    const [parent] = await fx.db
      .select({
        purgeAt: googleImports.purgeAt,
        expectedPurgeAt:
          sql<Date | null>`${googleImports.firstTerminalAt} + interval '30 days'`.mapWith(
            googleImports.purgeAt,
          ),
      })
      .from(googleImports)
      .where(eq(googleImports.id, work.id))
    expect(parent?.purgeAt).toEqual(parent?.expectedPurgeAt)
  })
})

describe.each([
  ['owner', 'before'],
  ['owner', 'during'],
  ['member', 'before'],
  ['member', 'during'],
] as const)('importer rejoins as %s %s cleanup', (role, timing) => {
  const fx = useImportStoreFixtures({
    orgPrefix: `google-import-rejoin-${role}-${timing}`,
  })
  const { ORG_A, NOW, USER_ID, readItem } = fx
  const actor = `${ORG_A}-importer`
  async function start(count: number) {
    const work = fx.intent(ORG_A, count, NOW, {
      actor,
      lifecycleVersion: 1,
      accessVersion: 1,
      credentialGeneration: 1,
      permissionVersion: await fetchPermissionVersion(fx.db, ORG_A),
    })
    await fx.store.commitImport(work)
    return work
  }

  it('clears prior retry state on another admin’s active grant while keeping new authorized work', async () => {
    await seedConnectionOwner(fx.db, ORG_A, USER_ID)
    await seedConnectionOwner(fx.db, ORG_A, actor)
    const previous = await start(1)
    const item = previous.items[0]!
    await fx.store.terminalizeItem({
      organizationId: ORG_A,
      itemId: item.id,
      retryRevision: 0,
      authority: { kind: 'lifecycle' },
      now: NOW,
      outcomeCode: 'temporarily_unavailable',
      retainRetryState: true,
    })
    const progress = () => fx.store.getProgress(ORG_A, actor, previous.id)
    expect(await progress()).toMatchObject({ canRetry: true })
    await fx.db.execute(
      sql`DELETE FROM member WHERE "organizationId" = ${ORG_A} AND "userId" = ${actor}`,
    )
    let fresh: typeof previous | undefined
    const rejoin = async () => {
      await fx.db
        .execute(sql`INSERT INTO member (id,"organizationId","userId",role,"createdAt")
        VALUES (${`${ORG_A}:${actor}`},${ORG_A},${actor},${role},${NOW})`)
      if (role === 'member') return
      fresh = await start(2)
      // A completed sibling has already scrubbed its permission version.
      await fx.store.terminalizeItem({
        organizationId: ORG_A,
        itemId: fresh.items[0]!.id,
        retryRevision: 0,
        authority: { kind: 'lifecycle' },
        now: NOW,
        outcomeCode: 'user_cancelled',
        retainRetryState: false,
      })
    }
    if (timing === 'before') await rejoin()
    let started = false
    const cleanup = createGoogleImportLifecycle({
      store: {
        ...fx.store,
        listLifecycleScopeItems: async (...args) => {
          if (!started && timing === 'during') await rejoin()
          started = true
          return fx.store.listLifecycleScopeItems(...args)
        },
      },
      propertyBindingApi: fx.propertyApi(),
      clock: () => NOW,
      newEventId: randomUUID,
    })
    await cleanup.cancelUser(ORG_A, actor)
    expect(await readItem(item.id)).toMatchObject({
      status: 'cancelled',
      outcomeCode: 'authorization_changed',
      connectionId: null,
      providerAccountSuffix: null,
      providerLocationSuffix: null,
      expectedPermissionVersion: null,
    })
    expect(await progress()).toMatchObject({ canRetry: false })
    const [connection] = await fx.db
      .select()
      .from(googleConnections)
      .where(eq(googleConnections.id, item.connectionId))
    expect(connection).toMatchObject({ status: 'active', connectedBy: USER_ID })
    if (role === 'owner') {
      expect(await readItem(fresh!.items[1]!.id)).toMatchObject({
        status: 'pending',
        connectionId: item.connectionId,
      })
      const [parent] = await fx.db
        .select()
        .from(googleImports)
        .where(eq(googleImports.id, fresh!.id))
      expect(parent?.deletionFence).toBe(0)
    }
  })
})
