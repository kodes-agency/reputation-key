import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '#/shared/db'
import { inboxItemId, organizationId, propertyId, userId } from '#/shared/domain/ids'
import type { PropertyId } from '#/shared/domain/ids'
import {
  holdTransaction,
  type HeldTransaction,
} from '#/shared/db/testing/held-transaction'
import { METRIC_VERSION_IDS, findMetricVersionById } from '../readings/contracts'
import { getFleetOverview } from './get-fleet-overview.server'
import {
  seedCountReadings,
  seedGoalMonth,
} from '../monthly-goals/goal-running-month-seed.test-fixtures'
import { createFleetOverviewProjectionAdapter } from './fleet-overview-projection.adapter.server'
import { seedReviewsFromBeforeTheInbox } from './older-review-seed.test-fixtures'

const FLEET_TRANSACTION_STATEMENT_BOUND = 5

const NOW = new Date('2026-08-09T12:00:00.000Z')
const ORG = organizationId(`org-fleet-projection-integration-${randomUUID()}`)
const PROPERTY_COUNT = 5_000
const REVIEW_IDS = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const
const OVERDUE_ITEM = inboxItemId(randomUUID())
const METRIC_SOURCE_PREFIX = `fleet-source-${randomUUID()}`
const CORRECTION_SOURCE_EVENT = `fleet-correction-${randomUUID()}`

function fleetProperties(count = PROPERTY_COUNT) {
  return Array.from({ length: count }, (_, index) => ({
    propertyId: propertyId(randomUUID()),
    name: `Fleet ${String(index + 1).padStart(5, '0')}`,
    slug: `fleet-${index + 1}`,
    timezone: 'UTC',
  }))
}

const properties = fleetProperties()
const inboxTargets = {
  getGoogleReviewTargetCountsByProperty: async (input: {
    propertyIds: ReadonlyArray<PropertyId>
  }) =>
    new Map(
      input.propertyIds.map((id) => {
        const overdue = id === properties[0]!.propertyId
        const count = overdue ? 1 : 0
        return [
          id,
          {
            activeCount: count,
            overdueCount: count,
            oldestOverdueItemId: overdue ? OVERDUE_ITEM : null,
          },
        ]
      }),
    ),
}
let fixture: HeldTransaction | undefined
let client: HeldTransaction['client']
let statementCount = 0
const statements: Array<{ query: string; params: unknown[] }> = []
let db: Database

beforeAll(async () => {
  // Canonical Goal results are intentionally undeletable, so nothing here is
  // ever committed: the 5,000-row fixture is written inside the held
  // transaction, on its connection, and rolled back after the suite. The
  // adapter reads through `db`, so its statement-timeout transaction is a
  // SAVEPOINT inside the held one.
  fixture = await holdTransaction({
    logger: {
      logQuery(query, params) {
        statements.push({ query, params })
        statementCount += 1
      },
    },
  })
  client = fixture.client
  db = fixture.db
  await client.query(
    `INSERT INTO organization (id, name, slug, "createdAt")
     VALUES ($1, 'Fleet projection integration', $2, now())`,
    [ORG, `fleet-projection-${randomUUID()}`],
  )
  await client.query(
    `INSERT INTO properties (id, organization_id, name, slug, timezone)
     SELECT fixture.id, $1, fixture.name, fixture.slug, 'UTC'
     FROM unnest($2::uuid[], $3::text[], $4::text[])
       AS fixture(id, name, slug)`,
    [
      ORG,
      properties.map((property) => property.propertyId),
      properties.map((property) => property.name),
      properties.map((property) => property.slug),
    ],
  )
  await client.query(
    `UPDATE properties SET timezone = 'America/New_York' WHERE id = $1`,
    [properties[1]!.propertyId],
  )

  const first = properties[0]!
  const reviews = [
    [REVIEW_IDS[0], 'current', 4, '2026-08-01T12:00:00.000Z', '2026-09-01T00:00:00.000Z'],
    [REVIEW_IDS[1], 'prior', 5, '2026-06-20T12:00:00.000Z', '2026-09-01T00:00:00.000Z'],
    [REVIEW_IDS[2], 'expired', 1, '2026-08-02T12:00:00.000Z', '2026-08-08T00:00:00.000Z'],
    [REVIEW_IDS[3], 'clockless', 1, '2026-08-03T12:00:00.000Z', null],
  ] as const
  for (const [id, externalId, rating, reviewedAt, contentExpiresAt] of reviews) {
    await client.query(
      `INSERT INTO reviews (
         id, organization_id, property_id, platform, first_fetched_at,
         source_epoch, source_revision, analysis_sequence
       ) VALUES ($1, $2, $3, 'google', $4, 0, 0, 0)`,
      [id, ORG, first.propertyId, reviewedAt],
    )
    if (contentExpiresAt === null) continue
    await client.query(
      `INSERT INTO review_source_contents (
         review_id, organization_id, property_id, platform, external_id,
         external_location_id, rating, reviewed_at, content_expires_at,
         first_fetched_at, last_fetched_at, source_epoch, source_revision,
         ai_source_byte_length, ai_source_digest
       ) VALUES ($1, $2, $3, 'google', $4, 'locations/fleet', $5, $6, $7, $6, $6, 0, 0, 1, repeat('0', 64))`,
      [
        id,
        ORG,
        first.propertyId,
        `fleet-${externalId}`,
        rating,
        reviewedAt,
        contentExpiresAt,
      ],
    )
  }
  await client.query(
    `INSERT INTO replies (review_id, organization_id, text, status, source)
     VALUES ($1, $2, 'Published', 'published', 'internal')`,
    [REVIEW_IDS[0], ORG],
  )
  for (const item of [
    {
      id: randomUUID(),
      sourceType: 'review',
      sourceId: REVIEW_IDS[1],
      status: 'open',
    },
    {
      id: randomUUID(),
      sourceType: 'feedback',
      sourceId: randomUUID(),
      status: 'open',
    },
    {
      id: randomUUID(),
      sourceType: 'feedback',
      sourceId: randomUUID(),
      status: 'closed',
    },
  ] as const) {
    await client.query(
      `INSERT INTO inbox_items (
         id, organization_id, property_id, source_type, source_id, status,
         is_escalated, escalated_at, source_date
       ) VALUES ($1, $2, $3, $4, $5, $6, true, $7, $7)`,
      [item.id, ORG, first.propertyId, item.sourceType, item.sourceId, item.status, NOW],
    )
  }
  // A rating count goal with August 2026 running and one rating counted: at NOW
  // (day 9 of 31) it is far behind a target of 100. The month is `updating`
  // with no value, as production leaves a month that is still running.
  await seedGoalMonth(client, {
    organizationId: ORG,
    propertyId: first.propertyId,
    metric: 'portal_rating_count',
    target: 100,
  })
  await seedCountReadings(client, {
    organizationId: ORG,
    propertyId: first.propertyId,
    metric: 'portal_rating_count',
    count: 1,
    eventAt: '2026-08-05T10:00:00Z',
  })
  for (const [ordinal, versionId, property, value, eventAt] of [
    [
      1,
      METRIC_VERSION_IDS.portalRatingAnalytics,
      first.propertyId,
      4,
      '2026-08-01T12:00:00Z',
    ],
    [
      2,
      METRIC_VERSION_IDS.portalRatingAnalytics,
      first.propertyId,
      5,
      '2026-06-20T12:00:00Z',
    ],
    [
      3,
      METRIC_VERSION_IDS.portalScanAnalytics,
      first.propertyId,
      7,
      '2026-08-01T12:00:00Z',
    ],
    [
      4,
      METRIC_VERSION_IDS.portalScanAnalytics,
      properties[1]!.propertyId,
      9,
      '2026-08-01T12:00:00Z',
    ],
    [
      5,
      METRIC_VERSION_IDS.portalRatingAnalytics,
      properties[1]!.propertyId,
      2,
      '2026-02-18T16:30:00Z',
    ],
    [
      6,
      METRIC_VERSION_IDS.portalRatingAnalytics,
      properties[2]!.propertyId,
      3,
      '2026-02-18T16:30:00Z',
    ],
    [
      7,
      METRIC_VERSION_IDS.portalRatingAnalytics,
      properties[1]!.propertyId,
      1,
      '2026-02-18T17:30:00Z',
    ],
    [
      8,
      METRIC_VERSION_IDS.portalRatingAnalytics,
      properties[2]!.propertyId,
      5,
      '2026-02-18T18:00:00Z',
    ],
  ] as const) {
    const metric = findMetricVersionById(versionId)
    const sourcePolicy = metric?.version.sourcePolicyAllowlist[0]
    if (!metric || !sourcePolicy) {
      throw new Error(`Fleet fixture metric is unavailable: ${versionId}`)
    }
    await client.query(
      `INSERT INTO metric_readings (
         organization_id, property_id, metric_key, value, definition_version_id,
         source_event_id, source_policy, exact_value, sample_count,
         attribution_quality, recorded_at, event_at, property_local_date,
         data_quality, retention_class
       )
       VALUES ($1, $2, $3, $4::real, $5, $6, $7,
         $4::numeric, 1, 'exact', $8, $8,
         to_char($8::timestamptz, 'YYYY-MM-DD'), 'exact', 'standard')`,
      [
        ORG,
        property,
        metric.definition.key,
        value,
        versionId,
        `${METRIC_SOURCE_PREFIX}-${ordinal}`,
        sourcePolicy,
        eventAt,
      ],
    )
  }
  await client.query(
    `INSERT INTO metric_corrections (
       reading_id, source_event_id, kind, reason, actor_type, actor_id,
       exact_delta, event_at, recorded_at
     )
     SELECT id, $2, 'adjust', 'verified source correction',
       'system', 'fleet-test', 0.5, '2026-08-02T12:00:00Z', '2026-08-02T12:00:00Z'
     FROM metric_readings
     WHERE organization_id = $1 AND source_event_id = $3`,
    [ORG, CORRECTION_SOURCE_EVENT, `${METRIC_SOURCE_PREFIX}-1`],
  )
})

afterAll(async () => {
  await fixture?.rollBack()
})

type RunningGoalMonth = Readonly<{
  property: PropertyId
  versionTarget: number
  /** The month's own target; null when the month uses its version's. */
  monthTarget: number | null
  scansSoFar: number
}>

/**
 * An active scans goal on one fleet Property, with August 2026 running and
 * `scansSoFar` counted. At NOW 9 of its 31 days have passed.
 */
async function seedRunningGoalMonth(month: RunningGoalMonth): Promise<void> {
  await seedGoalMonth(client, {
    organizationId: ORG,
    propertyId: month.property,
    target: month.versionTarget,
    monthTarget: month.monthTarget,
  })
  await seedCountReadings(client, {
    organizationId: ORG,
    propertyId: month.property,
    count: month.scansSoFar,
    eventAt: '2026-08-05T10:00:00Z',
  })
}

/** The row and the total of one Property, for a reader who sees no goals. */
const readWithoutGoals = (property: PropertyId) =>
  createFleetOverviewProjectionAdapter(db).read({
    organizationId: ORG,
    accessiblePropertyIds: [property],
    goalReadEnabled: false,
    cursor: null,
    now: NOW,
  })

describe('fleet overview projection integration', () => {
  it('pages the real getFleetOverview projection at constant query count for 5,000 properties', async () => {
    const projection = createFleetOverviewProjectionAdapter(db)
    const getFleet = getFleetOverview({
      projection,
      resolveAccessiblePropertyIds: async () => null,
      clock: () => NOW,
      inboxTargets,
    })
    const input = {
      organizationId: ORG,
      scope: {
        userId: userId('fleet-projection-reader'),
        organizationWide: true,
      },
      goalReadEnabled: true,
    }

    statementCount = 0
    statements.length = 0
    const firstPage = await getFleet(input)
    const fleetStatements = statementCount
    const listQuery = statements.find(({ query }) =>
      query.includes('metric_current_google_reputation_snapshots'),
    )!
    statementCount = 0
    const secondPage = await getFleet({
      ...input,
      cursor: firstPage.nextCursor ?? undefined,
    })

    expect(firstPage.entries).toHaveLength(50)
    expect(secondPage.entries).toHaveLength(50)
    expect(firstPage.totals.propertyCount).toBe(PROPERTY_COUNT)
    expect(secondPage.totals.propertyCount).toBe(PROPERTY_COUNT)
    expect(firstPage.nextCursor).not.toBeNull()
    expect(new Set(firstPage.entries.map((entry) => entry.propertyId))).not.toEqual(
      new Set(secondPage.entries.map((entry) => entry.propertyId)),
    )
    expect(
      firstPage.entries.some((first) =>
        secondPage.entries.some((second) => second.propertyId === first.propertyId),
      ),
    ).toBe(false)
    expect(fleetStatements).toBe(statementCount)
    // SAVEPOINT, statement timeout, projection, running goal months, RELEASE:
    // in production the SAVEPOINT pair is a BEGIN/COMMIT pair, so the count is
    // the same.
    expect(fleetStatements).toBe(5)
    expect(fleetStatements).toBeLessThanOrEqual(FLEET_TRANSACTION_STATEMENT_BOUND)

    const explained = await client.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${listQuery.query}`,
      listQuery.params,
    )
    type PlanNode = { 'Relation Name'?: string; Plans?: PlanNode[] }
    const relations = (node: PlanNode): string[] => [
      ...(node['Relation Name'] ? [node['Relation Name']] : []),
      ...(node.Plans ?? []).flatMap(relations),
    ]
    const plans = explained.rows[0]!['QUERY PLAN'] as Array<{ Plan: PlanNode }>
    const scannedRelations = plans.flatMap(({ Plan }) => relations(Plan))
    expect(scannedRelations).toContain('properties')
    expect(scannedRelations).not.toContain('metric_readings')
    expect(scannedRelations).not.toContain('metric_corrections')

    expect(firstPage.entries[0]).toMatchObject({
      attentionSignals: {
        overdue: 1,
        itemsToTriage: 2,
        escalated: 2,
        goalsBehindPace: 1,
      },
      totalAttention: 3,
    })
  }, 30_000)

  it('does not count a closed item that is still marked escalated', async () => {
    const property = properties[87]!.propertyId
    await client.query(
      `INSERT INTO inbox_items (
         organization_id, property_id, source_type, source_id, status,
         is_escalated, escalated_at, source_date
       ) VALUES ($1, $2, 'feedback', gen_random_uuid(), 'closed', true, $3, $3)`,
      [ORG, property, NOW],
    )

    const { rows, summary } = await readWithoutGoals(property)

    expect(rows).toEqual([
      expect.objectContaining({ itemsToTriage: 0, escalated: 0, needsAttention: 0 }),
    ])
    expect(summary.totalAttention).toBe(0)
  })

  it('keeps the list cells unchanged when historical analytics receive a correction', async () => {
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => [properties[0]!.propertyId],
      clock: () => NOW,
      inboxTargets,
    })
    const input = {
      organizationId: ORG,
      scope: { userId: userId('fleet-history-reader'), organizationWide: false },
      goalReadEnabled: true,
    }
    const before = await getFleet(input)

    await client.query(
      `INSERT INTO metric_corrections (
         reading_id, source_event_id, kind, reason, actor_type, actor_id,
         event_at, recorded_at
       )
       SELECT id, $2, 'retract', 'verified source correction', 'system', 'fleet-test', $3, $3
       FROM metric_readings
       WHERE organization_id = $1 AND source_event_id = $4`,
      [ORG, randomUUID(), NOW, `${METRIC_SOURCE_PREFIX}-3`],
    )

    expect(await getFleet(input)).toEqual(before)
    expect(before.entries[0]).toMatchObject({
      timezone: 'UTC',
      google: null,
      ratingGoal: { kind: 'none', offered: false },
      attentionSignals: {
        overdue: 1,
        itemsToTriage: 2,
        escalated: 2,
        goalsBehindPace: 1,
      },
      totalAttention: 3,
    })
  })

  it('applies a singleton property-access scope without widening it', async () => {
    const scopedProperty = properties[0]!
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => [scopedProperty.propertyId],
      clock: () => NOW,
      inboxTargets,
    })

    const result = await getFleet({
      organizationId: ORG,
      scope: {
        userId: userId('fleet-projection-scoped-reader'),
        organizationWide: false,
      },
      goalReadEnabled: true,
    })

    expect(result.totals.propertyCount).toBe(1)
    expect(result.entries.map((entry) => entry.propertyId)).toEqual([
      scopedProperty.propertyId,
    ])
  })

  it('leaves removed properties out of the rows and the totals, and keeps paused ones', async () => {
    const removed = properties[0]!
    const paused = properties[1]!
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => [removed.propertyId, paused.propertyId],
      clock: () => NOW,
      inboxTargets,
    })
    const read = () =>
      getFleet({
        organizationId: ORG,
        scope: {
          userId: userId('fleet-projection-lifecycle-reader'),
          organizationWide: false,
        },
        goalReadEnabled: true,
      })

    // Every test shares the held transaction, so this case puts the two rows
    // back itself rather than leaving them changed until the suite's rollback.
    try {
      await client.query(
        `UPDATE properties SET lifecycle_state = 'archived',
           lifecycle_state_changed_at = $2, purge_scheduled_for = $3
         WHERE id = $1`,
        [removed.propertyId, NOW, new Date('2026-09-08T12:00:00.000Z')],
      )
      await client.query(
        `UPDATE properties SET lifecycle_state = 'suspended' WHERE id = $1`,
        [paused.propertyId],
      )

      const result = await read()

      expect(result.entries.map((entry) => entry.propertyId)).toEqual([paused.propertyId])
      const [only] = result.entries
      // The removed property carried the fixture's reviews and attention; none
      // of it may reach the totals the Properties list summarises.
      expect(result.totals).toMatchObject({
        propertyCount: 1,
        totalAttention: only!.totalAttention,
      })
    } finally {
      await client.query(
        `UPDATE properties SET lifecycle_state = 'active',
           lifecycle_state_changed_at = now(), purge_scheduled_for = NULL
         WHERE id = ANY($1::uuid[])`,
        [[removed.propertyId, paused.propertyId]],
      )
    }
  })

  // Last on purpose: its goal months stay in the held transaction, and no
  // earlier case should count them.
  it("counts a goal behind pace against the month's own target, else the version's", async () => {
    const raised = properties[2]!.propertyId
    const lowered = properties[3]!.propertyId
    const versionOnly = properties[4]!.propertyId
    // 50 scans keep pace with a target of 100 and fall behind one of 400.
    await seedRunningGoalMonth({
      property: raised,
      versionTarget: 100,
      monthTarget: 400,
      scansSoFar: 50,
    })
    await seedRunningGoalMonth({
      property: lowered,
      versionTarget: 400,
      monthTarget: 100,
      scansSoFar: 50,
    })
    await seedRunningGoalMonth({
      property: versionOnly,
      versionTarget: 400,
      monthTarget: null,
      scansSoFar: 50,
    })
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => [raised, lowered, versionOnly],
      clock: () => NOW,
      inboxTargets,
    })

    const result = await getFleet({
      organizationId: ORG,
      scope: {
        userId: userId('fleet-projection-month-target-reader'),
        organizationWide: false,
      },
      goalReadEnabled: true,
    })

    const behindPace = new Map(
      result.entries.map((entry) => [
        entry.propertyId,
        entry.attentionSignals.goalsBehindPace,
      ]),
    )
    expect(behindPace).toEqual(
      new Map([
        [raised, 1],
        [lowered, 0],
        [versionOnly, 1],
      ]),
    )
    // Each goal behind pace is one piece of work, on its row and in the total.
    expect(
      new Map(result.entries.map((entry) => [entry.propertyId, entry.totalAttention])),
    ).toEqual(
      new Map([
        [raised, 1],
        [lowered, 0],
        [versionOnly, 1],
      ]),
    )
    expect(result.totals.totalAttention).toBe(2)
  })

  it('counts the goals behind pace of the whole scope in the total, not only the page', async () => {
    // 60 Properties in scope, 50 to a page: the 51st-60th are on the next page,
    // and their goals still count in the total the first page carries.
    const scope = properties.slice(10, 70).map((property) => property.propertyId)
    for (const property of [scope[0]!, scope[59]!]) {
      await seedRunningGoalMonth({
        property,
        versionTarget: 400,
        monthTarget: null,
        scansSoFar: 0,
      })
    }
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => scope,
      clock: () => NOW,
      inboxTargets,
    })

    const firstPage = await getFleet({
      organizationId: ORG,
      scope: { userId: userId('fleet-projection-total-reader'), organizationWide: false },
      goalReadEnabled: true,
    })

    expect(firstPage.entries).toHaveLength(50)
    expect(firstPage.totals.totalAttention).toBe(2)
  })

  it('heads each row with Google’s own numbers at the current binding and the active goal as stored', async () => {
    // Arrange
    const [withGoal, oldBinding, fewReviews, goalEnded] = properties
      .slice(90, 94)
      .map((property) => property.propertyId) as [
      PropertyId,
      PropertyId,
      PropertyId,
      PropertyId,
    ]
    const verifiedAt = new Date('2026-08-09T06:00:00.000Z')
    for (const [property, reviewCount] of [
      [withGoal, 812],
      [oldBinding, 640],
      [fewReviews, 9],
      [goalEnded, 10],
    ] as const) {
      await client.query(
        `INSERT INTO metric_current_google_reputation_snapshots (
           property_id, organization_id, source_epoch, source_run_id, source_event_id,
           review_count, average_rating, evaluated_at, updated_at
         ) VALUES ($1, $2, 0, $3, $4, $5, 4.300000190734863, $6, $6)`,
        [property, ORG, randomUUID(), randomUUID(), reviewCount, verifiedAt],
      )
    }
    // The location was relinked since: its snapshot is from the binding before.
    await client.query(`UPDATE properties SET source_epoch = 1 WHERE id = $1`, [
      oldBinding,
    ])
    for (const [property, status] of [
      [withGoal, 'active'],
      [goalEnded, 'ended'],
    ] as const) {
      await client.query(
        `INSERT INTO property_rating_goals (
           id, organization_id, property_id, source_epoch, mode, target_tenths,
           pace_per_week, pace_tenths_per_week, quality_tenths, status, ended_reason,
           ended_at, baseline_review_count, baseline_google_average,
           baseline_exact_average, last_evaluated_status, created_by
         ) VALUES ($1, $2, $3, 0, 'climb', 45, 11, 110, 47, $4, $5, $6, 800, 4.3, 4.31,
                   'on_pace', 'user:test')`,
        [
          randomUUID(),
          ORG,
          property,
          status,
          status === 'ended' ? 'manager' : null,
          status === 'ended' ? NOW : null,
        ],
      )
    }
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => [
        withGoal,
        oldBinding,
        fewReviews,
        goalEnded,
      ],
      clock: () => NOW,
      inboxTargets,
    })
    const read = (goalReadEnabled: boolean) =>
      getFleet({
        organizationId: ORG,
        scope: { userId: userId('fleet-projection-google'), organizationWide: false },
        goalReadEnabled,
      })

    // Act
    const result = await read(true)
    const withoutGoals = await read(false)

    // Assert
    const byProperty = new Map(result.entries.map((entry) => [entry.propertyId, entry]))
    // The fixture's Google binding is not active, so the numbers are not current.
    expect(byProperty.get(withGoal)?.google).toEqual({
      shows: 4.3,
      reviewCount: 812,
      asOf: verifiedAt.toISOString(),
      current: false,
    })
    expect(byProperty.get(oldBinding)?.google).toBeNull()
    expect(result.entries.map((entry) => [entry.propertyId, entry.ratingGoal])).toEqual([
      [withGoal, { kind: 'set', mode: 'climb', target: 4.5, status: 'on_pace' }],
      [oldBinding, { kind: 'none', offered: false }],
      [fewReviews, { kind: 'none', offered: false }],
      [goalEnded, { kind: 'none', offered: true }],
    ])
    expect(withoutGoals.entries.every((entry) => entry.ratingGoal === null)).toBe(true)
    expect(
      withoutGoals.entries.map((entry) => entry.google?.reviewCount ?? null),
    ).toEqual([812, null, 9, 10])
  })

  it('goalsBehindPace leaves out a goal that expects fewer than 5 by today', async () => {
    // Day 9 of 31: a target of 10 expects 2.9 so far and is not judged; one of
    // 20 expects 5.8, so nothing counted is behind pace.
    const small = properties[84]!.propertyId
    const judged = properties[85]!.propertyId
    for (const [property, versionTarget] of [
      [small, 10],
      [judged, 20],
    ] as const) {
      await seedRunningGoalMonth({
        property,
        versionTarget,
        monthTarget: null,
        scansSoFar: 0,
      })
    }
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => [small, judged],
      clock: () => NOW,
      inboxTargets,
    })

    const result = await getFleet({
      organizationId: ORG,
      scope: { userId: userId('fleet-projection-small-goal'), organizationWide: false },
      goalReadEnabled: true,
    })

    expect(
      new Map(
        result.entries.map((entry) => [
          entry.propertyId,
          entry.attentionSignals.goalsBehindPace,
        ]),
      ),
    ).toEqual(
      new Map([
        [small, 0],
        [judged, 1],
      ]),
    )
    expect(result.totals.totalAttention).toBe(1)
  })

  it('Older rule: leaves an older review out of its row and the total, and keeps an escalated one', async () => {
    const property = properties[86]!.propertyId
    await seedReviewsFromBeforeTheInbox(client, {
      organizationId: ORG,
      propertyId: property,
      inboxStartsAt: NOW,
    })

    const { rows, summary } = await readWithoutGoals(property)

    expect(rows).toEqual([
      expect.objectContaining({ itemsToTriage: 1, escalated: 1, needsAttention: 1 }),
    ])
    expect(summary.totalAttention).toBe(1)
  })

  it('reads no goal for a reader who may not use goals', async () => {
    const property = properties[80]!.propertyId
    await seedRunningGoalMonth({
      property,
      versionTarget: 400,
      monthTarget: null,
      scansSoFar: 0,
    })
    const getFleet = getFleetOverview({
      projection: createFleetOverviewProjectionAdapter(db),
      resolveAccessiblePropertyIds: async () => [property],
      clock: () => NOW,
      inboxTargets,
    })
    const read = (goalReadEnabled: boolean) =>
      getFleet({
        organizationId: ORG,
        scope: { userId: userId('fleet-projection-goal-gate'), organizationWide: false },
        goalReadEnabled,
      })

    const without = await read(false)
    const withGoals = await read(true)

    expect(without.entries[0]?.attentionSignals.goalsBehindPace).toBe(0)
    expect(without.totals.totalAttention).toBe(0)
    expect(withGoals.entries[0]?.attentionSignals.goalsBehindPace).toBe(1)
    expect(withGoals.totals.totalAttention).toBe(1)
  })
})
