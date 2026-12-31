import { reviewOpeningAnchor } from '#/contexts/reputation/inbox/review-opening-anchor.test-fixtures'
import { afterEach, describe, expect, it } from 'vitest'
import { seedReply } from '#/contexts/reputation/replies/reply-seed.test-fixtures'
import { makeReply } from '#/contexts/reputation/replies/reply-repository.test-fixtures'
import { createReplyRepository } from '#/contexts/reputation/replies/reply-repository.server'
import { createGoogleReplyObservationStore } from '#/contexts/reputation/publication/google-reply-observation-store.server'
import { createEligibleGoogleReplyReads } from '#/contexts/reputation/reviews/eligible-reads.server'
import { createReplyLookupAdapter } from '#/contexts/reputation/inbox/reply-lookup.adapter.server'
import { getInboxItems } from '#/contexts/reputation/inbox/get-inbox-items.server'
import { getInboxQueueCounts } from '#/contexts/reputation/inbox/get-inbox-queue-counts.server'
import { itemMatchesQueue } from '#/contexts/reputation/inbox/ui/page/inbox-queues'
import { userId } from '#/shared/domain/ids'
import { replyScopeEffects } from '#/contexts/reputation/public-api'
import { eraseReviewSourceContent } from '#/contexts/reputation/content/store.server'
import { createReviewRepository } from '#/contexts/reputation/reviews/review-repository.server'
import { reviewSourceTransitioned } from '#/contexts/reputation/domain/review-events'
import {
  handleInboxReplyObserved,
  handleInboxReviewSourceTransitioned,
} from '#/contexts/reputation/inbox/outbox-consumers.server'
import type { ConsumerEvent } from '#/shared/outbox'
import { recordOutboxFact } from '#/shared/testing/outbox-fact-fixture'
import { contentExpiresAtFromFetch } from '#/shared/domain/source-content-policy'
import { getDb } from '#/shared/db'
import {
  useReplyObservationSuite,
  ORG,
  PROPERTY,
  REVIEW,
  ITEM,
  OBSERVED_AT,
  EVENT_LIVE,
  EVENT_DELETED,
  EVENT_EXTERNAL_EDITED,
  EVENT_STALE,
  EVENT_AHEAD,
  EVENT_OLDER,
  EVENT_REVIEW_ADVANCED,
  EVENT_LEGACY_DIVERGED,
  EVENT_INACTIVE_DELETED,
  EVENT_EPOCH_CARRY,
  EVENT_EPOCH_MATERIAL_CHANGE,
  seed,
  insertObservation,
  insertMaterialRevision,
  advanceMaterialRevisionToEpochOne,
  seedDeliveryEvent,
  observedEvent,
  consumerDeps,
  applyObservation,
  observation,
  openMaterialRevisionCycle,
} from '#/contexts/reputation/inbox/reply-observation-inbox.test-fixtures'

describe.sequential('Inbox provider-observation authority (real PostgreSQL)', () => {
  const suite = useReplyObservationSuite()
  const live = observation()

  describe('queues after a RepKey publication', () => {
    afterEach(async () => {
      await suite.pool.query('DELETE FROM replies WHERE review_id = $1', [REVIEW])
    })

    it.each(['removal', 'guest edit'])(
      'returns a review to Needs reply after %s',
      async (reason) => {
        const item = await seed()
        const clock = () => OBSERVED_AT
        const db = getDb()
        const published = makeReply({
          reviewId: REVIEW,
          organizationId: ORG,
          source: 'internal',
          status: 'published',
          publicationState: 'published',
          publishedAt: OBSERVED_AT,
        })
        await seedReply(db, published, OBSERVED_AT)
        const replyLookup = createReplyLookupAdapter({
          ...createReplyRepository(db, clock),
          ...createEligibleGoogleReplyReads({
            googleReplyObservations: createGoogleReplyObservationStore(db),
            clock,
          }),
        })
        const manager = {
          organizationId: ORG,
          userId: userId('queue-manager'),
          role: 'AccountAdmin',
        } as const
        const deps = {
          repo: consumerDeps().inboxRepo,
          replyLookup,
          staffPublicApi: {
            getAccessiblePropertyIds: async () => null,
            getAssignedPortals: async () => [],
          },
        }
        const counts = getInboxQueueCounts(deps)
        const list = getInboxItems({
          ...deps,
          viewRepo: {
            getLastInboxView: async () => null,
            stampLastInboxView: async () => OBSERVED_AT,
          },
          clock,
        })

        // The first confirmation is still waiting for its closing event.
        await expect(counts({}, manager)).resolves.toMatchObject({ waiting: 1, reply: 0 })
        await insertObservation(live)
        await seedDeliveryEvent(EVENT_LIVE)
        await applyObservation(item, EVENT_LIVE, live)
        if (reason === 'removal') {
          const deleted = observation({
            revision: 2,
            state: 'absent',
            change: 'deleted',
            resolution: 'absent',
            provenance: 'none',
          })
          await insertObservation(deleted)
          await seedDeliveryEvent(EVENT_DELETED)
          await applyObservation(item, EVENT_DELETED, deleted)
        } else {
          await insertMaterialRevision(2)
          await openMaterialRevisionCycle(consumerDeps(), 2)
        }

        // Both reopens have the same timestamp as publication in this fixture.
        await expect(counts({}, manager)).resolves.toMatchObject({ waiting: 0, reply: 1 })
        expect(
          (await list({ filters: {}, queue: 'waiting' }, manager)).items,
        ).toHaveLength(0)
        const { items } = await list({ filters: {}, queue: 'reply' }, manager)
        expect(items.map((row) => row.sourceId)).toEqual([REVIEW])
        expect(itemMatchesQueue(items[0]!, 'reply', undefined)).toBe(true)
        expect(itemMatchesQueue(items[0]!, 'waiting', undefined)).toBe(false)
        await expect(
          replyLookup.getEffectiveReplyByReviewId(REVIEW, ORG),
        ).resolves.toMatchObject({
          status: 'published',
          publishedBeforeReopen: true,
          ...(reason === 'removal' && { googleReplyAbsent: true }),
        })
      },
    )
  })

  it('closes once from the exact current live observation and a replay cannot re-close', async () => {
    const item = await seed()
    await insertObservation(live)
    await seedDeliveryEvent(EVENT_LIVE)
    expect(await applyObservation(item, EVENT_LIVE, live)).toBe('applied')
    const closed = await suite.pool.query(
      `SELECT status, closed_at, first_reply_published_at
       FROM inbox_items WHERE id = $1`,
      [ITEM],
    )
    expect(closed.rows[0]).toMatchObject({
      status: 'closed',
      closed_at: OBSERVED_AT,
      first_reply_published_at: OBSERVED_AT,
    })

    const deleted = observation({
      revision: 2,
      state: 'absent',
      change: 'deleted',
      resolution: 'absent',
      provenance: 'none',
    })
    await insertObservation(deleted)
    await seedDeliveryEvent(EVENT_DELETED)
    expect(await applyObservation(item, EVENT_DELETED, deleted)).toBe('applied')

    const reopened = await suite.pool.query(
      `SELECT status, closed_at, first_reply_published_at
       FROM inbox_items WHERE id = $1`,
      [ITEM],
    )
    expect(reopened.rows[0]).toMatchObject({
      status: 'open',
      closed_at: null,
      first_reply_published_at: OBSERVED_AT,
    })
    const cycles = await suite.pool.query(
      `SELECT cycle_number, opened_reason
       FROM inbox_handling_cycles WHERE inbox_item_id = $1 ORDER BY cycle_number`,
      [ITEM],
    )
    expect(cycles.rows).toMatchObject([
      { cycle_number: '1', opened_reason: 'review_observed' },
      { cycle_number: '2', opened_reason: 'provider_reply_deleted' },
    ])
    const facts = await suite.pool.query(
      `SELECT count(*)::int AS n FROM outbox_events
       WHERE organization_id = $1 AND event_type = 'inbox.inbox_item.status_changed'`,
      [ORG],
    )
    expect(facts.rows[0].n).toBe(2)
  })

  it('keeps work closed when the current external live reply is edited', async () => {
    const item = await seed()
    await insertObservation(live)
    await seedDeliveryEvent(EVENT_LIVE)
    await applyObservation(item, EVENT_LIVE, live)

    const externalEdit = observation({ revision: 2, change: 'edited' })
    await insertObservation(externalEdit)
    await seedDeliveryEvent(EVENT_EXTERNAL_EDITED)
    expect(await applyObservation(item, EVENT_EXTERNAL_EDITED, externalEdit)).toBe(
      'applied',
    )

    const current = await suite.pool.query(
      `SELECT i.status, i.current_cycle_number, c.opened_reason,
              (SELECT count(*)::int
               FROM outbox_events e
               WHERE e.organization_id = i.organization_id
                 AND e.event_type = 'inbox.inbox_item.status_changed') AS status_fact_count
       FROM inbox_items i
       JOIN inbox_handling_cycles c
         ON c.inbox_item_id = i.id
        AND c.cycle_number = i.current_cycle_number
       WHERE i.id = $1`,
      [ITEM],
    )
    expect(current.rows[0]).toMatchObject({
      status: 'closed',
      current_cycle_number: '1',
      opened_reason: 'review_observed',
      status_fact_count: 1,
    })
  })

  it('applies an epoch-carried reply observation without reopening closed work', async () => {
    await seed()
    await insertObservation(live)
    await seedDeliveryEvent(EVENT_LIVE)
    await expect(
      handleInboxReplyObserved(consumerDeps(), observedEvent(EVENT_LIVE, live)),
    ).resolves.toEqual({ status: 'applied' })

    await advanceMaterialRevisionToEpochOne('1'.repeat(64), 'review text')
    const carried = observation({
      revision: 2,
      sourceEpoch: 1,
      materialReviewRevision: 2,
    })
    await insertObservation(carried)
    await seedDeliveryEvent(EVENT_EPOCH_CARRY)

    await expect(
      handleInboxReplyObserved(consumerDeps(), observedEvent(EVENT_EPOCH_CARRY, carried)),
    ).resolves.toEqual({ status: 'applied' })

    const current = await suite.pool.query(
      `SELECT i.status, i.current_cycle_number,
              i.current_source_revision,
              i.state_revision,
              r.status AS receipt_status,
              (SELECT count(*)::int
               FROM inbox_handling_cycles c
               WHERE c.inbox_item_id = i.id) AS cycle_count,
              (SELECT count(*)::int
               FROM outbox_events e
               WHERE e.organization_id = i.organization_id
                 AND e.event_type = 'inbox.inbox_item.status_changed') AS status_fact_count
       FROM inbox_items i
       JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_EPOCH_CARRY],
    )
    expect(current.rows[0]).toMatchObject({
      status: 'closed',
      current_cycle_number: '1',
      current_source_revision: '2',
      state_revision: '2',
      receipt_status: 'applied',
      cycle_count: 1,
      status_fact_count: 1,
    })
  })

  it('refuses an epoch-crossing material change while its Inbox projection is stale', async () => {
    await seed()
    await advanceMaterialRevisionToEpochOne('2'.repeat(64), 'changed review text')
    const changed = observation({
      revision: 2,
      sourceEpoch: 1,
      materialReviewRevision: 2,
    })
    await insertObservation(changed)
    await seedDeliveryEvent(EVENT_EPOCH_MATERIAL_CHANGE)

    await expect(
      handleInboxReplyObserved(
        consumerDeps(),
        observedEvent(EVENT_EPOCH_MATERIAL_CHANGE, changed),
      ),
    ).rejects.toMatchObject({
      code: 'revision_conflict',
      message: 'Current reply observation is waiting for the Inbox material revision',
    })

    const current = await suite.pool.query(
      `SELECT i.status, i.current_source_revision,
              r.status AS receipt_status
       FROM inbox_items i
       LEFT JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_EPOCH_MATERIAL_CHANGE],
    )
    expect(current.rows[0]).toMatchObject({
      status: 'open',
      current_source_revision: '1',
      receipt_status: null,
    })
  })

  it('receipts a retained legacy live divergence without reopening work', async () => {
    const item = await seed()
    await insertObservation(live)
    await seedDeliveryEvent(EVENT_LIVE)
    expect(await applyObservation(item, EVENT_LIVE, live)).toBe('applied')

    const legacyDiverged = observation({
      revision: 2,
      change: 'edited',
      resolution: 'diverged',
    })
    await insertObservation(legacyDiverged)
    await seedDeliveryEvent(EVENT_LEGACY_DIVERGED)
    expect(await applyObservation(item, EVENT_LEGACY_DIVERGED, legacyDiverged)).toBe(
      'applied',
    )

    const result = await suite.pool.query(
      `SELECT i.status, i.current_cycle_number, r.status AS receipt_status,
              (SELECT count(*)::int
               FROM outbox_events e
               WHERE e.organization_id = i.organization_id
                 AND e.event_type = 'inbox.inbox_item.status_changed') AS status_fact_count
       FROM inbox_items i
       JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_LEGACY_DIVERGED],
    )
    expect(result.rows[0]).toMatchObject({
      status: 'closed',
      current_cycle_number: '1',
      receipt_status: 'applied',
      status_fact_count: 1,
    })
  })

  it('marks a delayed non-head observation obsolete without changing Inbox', async () => {
    const item = await seed()
    await insertObservation(live)
    const newer = observation({ revision: 2, change: 'edited', resolution: 'diverged' })
    await insertObservation(newer)
    await seedDeliveryEvent(EVENT_STALE)
    expect(await applyObservation(item, EVENT_STALE, live)).toBe('obsolete')
    const row = await suite.pool.query('SELECT status FROM inbox_items WHERE id = $1', [
      ITEM,
    ])
    expect(row.rows[0].status).toBe('open')
  })

  it('refuses a retained reply head after the current Review material revision advances', async () => {
    const item = await seed()
    await insertObservation(live)
    await seedDeliveryEvent(EVENT_REVIEW_ADVANCED)
    await insertMaterialRevision(2)

    expect(await applyObservation(item, EVENT_REVIEW_ADVANCED, live)).toBe('obsolete')
    const result = await suite.pool.query(
      `SELECT i.status, r.status AS receipt_status
       FROM inbox_items i
       JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_REVIEW_ADVANCED],
    )
    expect(result.rows[0]).toMatchObject({
      status: 'open',
      receipt_status: 'obsolete',
    })
  })

  it.each(['source_expired', 'provider_deleted'] as const)(
    'consumes and idempotently replays the identifier-only current head after %s erasure',
    async (erasedState) => {
      const item = await seed()
      await insertObservation(live)
      await seedDeliveryEvent(EVENT_LIVE)

      await getDb().transaction(async (tx) => {
        expect(
          await eraseReviewSourceContent(
            tx,
            {
              reviewId: REVIEW,
              organizationId: ORG,
              propertyId: PROPERTY,
              sourceEpoch: 0,
              expectedSourceRevision: 1,
              state: erasedState,
            },
            replyScopeEffects,
          ),
        ).toBe(true)
      })
      const redacted = await suite.pool.query(
        `SELECT content_state, content_erased_at, normalized_text, normalized_digest
       FROM google_reply_observations
       WHERE organization_id = $1 AND review_id = $2 AND observation_revision = 1`,
        [ORG, REVIEW],
      )
      expect(redacted.rows[0]).toMatchObject({
        content_state: erasedState,
        normalized_text: null,
        normalized_digest: null,
      })
      expect(redacted.rows[0].content_erased_at).toBeInstanceOf(Date)

      expect(await applyObservation(item, EVENT_LIVE, live)).toBe('applied')
      expect(await applyObservation(item, EVENT_LIVE, live)).toBe('applied')
      const inbox = await suite.pool.query(
        'SELECT status FROM inbox_items WHERE id = $1',
        [ITEM],
      )
      expect(inbox.rows[0].status).toBe('closed')
      const facts = await suite.pool.query(
        `SELECT count(*)::int AS n FROM outbox_events
       WHERE organization_id = $1 AND event_type = 'inbox.inbox_item.status_changed'`,
        [ORG],
      )
      expect(facts.rows[0].n).toBe(1)
    },
  )

  it('does not reopen a closed item from a deleted-reply observation after the Review source becomes ineligible', async () => {
    const item = await seed()
    await insertObservation(live)
    await seedDeliveryEvent(EVENT_LIVE)
    expect(await applyObservation(item, EVENT_LIVE, live)).toBe('applied')

    const deleted = observation({
      revision: 2,
      state: 'absent',
      change: 'deleted',
      resolution: 'absent',
      provenance: 'none',
    })
    await insertObservation(deleted)
    await getDb().transaction(async (tx) => {
      expect(
        await eraseReviewSourceContent(
          tx,
          {
            reviewId: REVIEW,
            organizationId: ORG,
            propertyId: PROPERTY,
            sourceEpoch: 0,
            expectedSourceRevision: 1,
            state: 'provider_deleted',
          },
          replyScopeEffects,
        ),
      ).toBe(true)
    })
    await seedDeliveryEvent(EVENT_INACTIVE_DELETED)

    expect(await applyObservation(item, EVENT_INACTIVE_DELETED, deleted)).toBe('applied')
    const inbox = await suite.pool.query(
      `SELECT status, closed_at FROM inbox_items WHERE id = $1`,
      [ITEM],
    )
    expect(inbox.rows[0]).toMatchObject({ status: 'closed', closed_at: OBSERVED_AT })
    const cycles = await suite.pool.query(
      `SELECT count(*)::int AS n FROM inbox_handling_cycles WHERE inbox_item_id = $1`,
      [ITEM],
    )
    expect(cycles.rows[0].n).toBe(1)
  })

  describe('a deleted Google answer when the same review returns after erasure', () => {
    const scope = {
      organizationId: ORG,
      propertyId: PROPERTY,
      reviewId: REVIEW,
      sourceEpoch: 0,
    }

    async function readGoogle(generation: number, at: Date, text: string | null = null) {
      return createGoogleReplyObservationStore(getDb()).record({
        ...scope,
        materialReviewRevision: 1,
        source: 'provider_snapshot',
        observationKey: String(generation).repeat(64),
        readGeneration: generation,
        observedText: text,
        providerUpdatedAt: null,
        observedAt: at,
        contentExpiresAt: contentExpiresAtFromFetch(at),
      })
    }

    async function replyEvents() {
      const { rows } = await suite.pool.query<ConsumerEvent>(
        `SELECT id AS "eventId", event_type AS "eventType", event_version AS "eventVersion",
                payload, organization_id AS "organizationId", property_id AS "propertyId",
                source_context AS "sourceContext", source_aggregate_id AS "sourceAggregateId"
           FROM outbox_events WHERE organization_id = $1 AND event_type = 'review.reply.observed'
          ORDER BY (payload->>'observationRevision')::int`,
        [ORG],
      )
      return rows
    }

    async function restoreAfterDeletion(delivered: boolean) {
      await seed()
      // Give the fixture's legacy Review a comparison baseline before erasure.
      await suite.pool.query(
        "UPDATE reviews SET material_normalization_version = 'legacy-unverified-v0' WHERE id = $1",
        [REVIEW],
      )
      const db = getDb()
      const reviews = createReviewRepository(
        db,
        () => OBSERVED_AT,
        undefined,
        replyScopeEffects,
      )
      const original = await reviews.findById(REVIEW, ORG)
      if (!original) throw new Error('Missing seeded Review')
      const review = await reviews.upsert(original)
      await readGoogle(1, OBSERVED_AT, 'Thank you for staying.')
      await handleInboxReplyObserved(consumerDeps(), (await replyEvents())[0]!)
      await readGoogle(2, new Date(OBSERVED_AT.getTime() + 1000))
      const deleted = (await replyEvents())[1]!
      expect(deleted.payload).toMatchObject({ change: 'deleted', observationRevision: 2 })
      if (delivered) await handleInboxReplyObserved(consumerDeps(), deleted)

      await db.transaction(async (tx) => {
        expect(
          await eraseReviewSourceContent(
            tx,
            {
              ...scope,
              expectedSourceRevision: 1,
              state: 'provider_deleted',
            },
            replyScopeEffects,
          ),
        ).toBe(true)
      })
      const {
        rows: [erased],
      } = await suite.pool.query<{ at: Date }>(
        'SELECT source_content_erased_at AS at FROM reviews WHERE id = $1',
        [REVIEW],
      )
      const removal = reviewSourceTransitioned({
        ...scope,
        sourceRevision: 1,
        analysisSequence: review.analysisSequence,
        change: 'provider_deleted',
        occurredAt: erased!.at,
      })
      await recordOutboxFact(db, removal)
      await expect(
        handleInboxReviewSourceTransitioned(consumerDeps(), {
          ...scope,
          eventId: removal.eventId,
          eventType: removal._tag,
          eventVersion: 1,
          payload: removal,
          sourceContext: 'review',
          sourceAggregateId: REVIEW,
        }),
      ).resolves.toEqual({ status: 'applied' })

      const at = new Date(erased!.at.getTime() + 1000)
      const restored = await reviews.upsert(
        {
          ...review,
          lastFetchedAt: at,
          contentExpiresAt: contentExpiresAtFromFetch(at),
        },
        at,
      )
      expect(restored.sourceRevision).toBe(1)
      expect(await readGoogle(3, at)).toMatchObject({ observationRevision: 3 })
      return { deleted, at }
    }

    async function currentCycle() {
      const { rows } = await suite.pool.query(
        `SELECT status, current_cycle_number, opened_reason, opened_at
           FROM inbox_items item JOIN inbox_handling_cycles cycle
             ON cycle.inbox_item_id = item.id AND cycle.cycle_number = item.current_cycle_number
          WHERE item.id = $1`,
        [ITEM],
      )
      return rows[0]
    }

    it('reopens once on current absence when delivery of the deletion stalled', async () => {
      const { deleted, at } = await restoreAfterDeletion(false)
      await expect(handleInboxReplyObserved(consumerDeps(), deleted)).resolves.toEqual({
        status: 'obsolete',
      })
      expect(await currentCycle()).toMatchObject({
        status: 'closed',
        current_cycle_number: '1',
      })
      const current = (await replyEvents())[2]!
      expect(current.payload).toMatchObject({ change: 'deleted', observationRevision: 3 })
      await handleInboxReplyObserved(consumerDeps(), current)
      await handleInboxReplyObserved(consumerDeps(), current)
      expect(await currentCycle()).toMatchObject({
        status: 'open',
        current_cycle_number: '2',
        opened_reason: 'provider_reply_deleted',
        opened_at: at,
      })
    })

    it('keeps the later source closure when deletion already reopened the work', async () => {
      await restoreAfterDeletion(true)
      const current = (await replyEvents())[2]!
      await expect(handleInboxReplyObserved(consumerDeps(), current)).resolves.toEqual({
        status: 'applied',
      })
      expect(await currentCycle()).toMatchObject({
        status: 'closed',
        current_cycle_number: '2',
        opened_reason: 'provider_reply_deleted',
      })
    })

    it('ignores the restored deletion if a newer answer has appeared', async () => {
      const { at } = await restoreAfterDeletion(false)
      const current = (await replyEvents())[2]!
      await readGoogle(4, new Date(at.getTime() + 1000), 'A new answer.')
      await expect(handleInboxReplyObserved(consumerDeps(), current)).resolves.toEqual({
        status: 'obsolete',
      })
      expect(await currentCycle()).toMatchObject({
        status: 'closed',
        current_cycle_number: '1',
      })
    })
  })

  it('retries an exact current observation until its earlier review.created is projected', async () => {
    const item = await seed()
    await insertObservation(live)
    await seedDeliveryEvent(EVENT_LIVE)
    await suite.pool.query('DELETE FROM inbox_items WHERE id = $1', [ITEM])
    const deps = consumerDeps()
    const event = observedEvent(EVENT_LIVE, live)

    await expect(handleInboxReplyObserved(deps, event)).rejects.toMatchObject({
      code: 'not_found',
    })
    const beforeProjection = await suite.pool.query(
      `SELECT status FROM event_consumer_receipts
       WHERE event_id = $1 AND consumer_name = 'inbox.on-reply-observed'`,
      [EVENT_LIVE],
    )
    expect(beforeProjection.rows).toEqual([])

    await deps.commandStore.createItem(item, reviewOpeningAnchor(item))
    await expect(handleInboxReplyObserved(deps, event)).resolves.toEqual({
      status: 'applied',
    })
    const afterReplay = await suite.pool.query(
      `SELECT i.status, r.status AS receipt_status
       FROM inbox_items i
       JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_LIVE],
    )
    expect(afterReplay.rows[0]).toMatchObject({
      status: 'closed',
      receipt_status: 'applied',
    })
  })

  it('retries without a receipt until Inbox reaches the observation material revision', async () => {
    await seed()
    await insertMaterialRevision(2)
    const ahead = { ...live, materialReviewRevision: 2 }
    await insertObservation(ahead)
    await seedDeliveryEvent(EVENT_AHEAD)
    const deps = consumerDeps()
    const event = observedEvent(EVENT_AHEAD, ahead)

    await expect(handleInboxReplyObserved(deps, event)).rejects.toMatchObject({
      code: 'revision_conflict',
    })
    const beforeAdvance = await suite.pool.query(
      `SELECT i.status, r.status AS receipt_status
       FROM inbox_items i
       LEFT JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_AHEAD],
    )
    expect(beforeAdvance.rows[0]).toMatchObject({
      status: 'open',
      receipt_status: null,
    })

    await openMaterialRevisionCycle(deps, 2)

    await expect(handleInboxReplyObserved(deps, event)).resolves.toEqual({
      status: 'applied',
    })
    const afterAdvance = await suite.pool.query(
      `SELECT i.status, r.status AS receipt_status
       FROM inbox_items i
       JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_AHEAD],
    )
    expect(afterAdvance.rows[0]).toMatchObject({
      status: 'closed',
      receipt_status: 'applied',
    })
  })

  it('receipts an exact current observation obsolete when Inbox is already newer', async () => {
    await seed()
    await insertObservation(live)
    await insertMaterialRevision(2)
    const deps = consumerDeps()
    await openMaterialRevisionCycle(deps, 2)
    await seedDeliveryEvent(EVENT_OLDER)

    await expect(
      handleInboxReplyObserved(deps, observedEvent(EVENT_OLDER, live)),
    ).resolves.toEqual({ status: 'obsolete' })
    const result = await suite.pool.query(
      `SELECT i.status, r.status AS receipt_status
       FROM inbox_items i
       JOIN event_consumer_receipts r
         ON r.event_id = $2 AND r.consumer_name = 'inbox.on-reply-observed'
       WHERE i.id = $1`,
      [ITEM, EVENT_OLDER],
    )
    expect(result.rows[0]).toMatchObject({
      status: 'open',
      receipt_status: 'obsolete',
    })
  })
})
