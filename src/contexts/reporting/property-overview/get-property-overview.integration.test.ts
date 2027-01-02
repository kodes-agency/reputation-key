import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import { setupIntegrationDb } from '#/shared/testing/integration-helpers'
import { feedbackId, inboxItemId, organizationId, propertyId } from '#/shared/domain/ids'
import type {
  AttentionCounts,
  AttentionSignalsPort,
} from './attention-signals.port.server'
import { getPropertyOverview } from './get-property-overview.server'
import { buildFixtureItem } from '#/contexts/reputation/inbox/inbox-database.test-fixtures'
import { buildFeedbackItem } from '#/contexts/reputation/inbox/inbox-item-factory.test-fixtures'
import type { GetInboxItems } from '#/contexts/reputation/inbox/get-inbox-items.server'
import type { InboxItem } from '#/contexts/reputation/domain/inbox-types'
import { getDb } from '#/shared/db'
import { createServingStats } from '#/contexts/reputation/reviews/serving-stats.server'
import {
  recordedDashboardRepo,
  seedDashboardProperty,
  seedDashboardReview,
} from '../infrastructure/testing/dashboard-fixtures'

const NOW = new Date('2026-08-25T12:00:00.000Z')
const ORG = organizationId('org-overview')
const PROPERTY = propertyId('a0000000-0000-4000-8000-000000000001')
const OVERDUE_ITEM = inboxItemId('70000000-0000-4000-8000-00000000000b')
const ADMIN = buildTestAuthContext({ organizationId: ORG, role: 'AccountAdmin' })
const last28Days = {
  organizationId: ORG,
  propertyId: PROPERTY,
  startDate: new Date('2026-07-28T00:00:00.000Z'),
  endDate: new Date('2026-08-25T00:00:00.000Z'),
  timeRange: '28d' as const,
  propertyTimezone: 'UTC',
}
const allTime = {
  ...last28Days,
  startDate: new Date('2020-01-01T00:00:00.000Z'),
  endDate: NOW,
  timeRange: 'all' as const,
}

/** One page of the Inbox list, as the reader gets it. */
const pageOf = (...items: ReadonlyArray<InboxItem>) => ({
  items,
  nextCursor: null,
  totalCount: items.length,
  responseCutoff: NOW,
  viewedUpTo: null,
})

/** An Inbox with nothing in it, for the tests that are not about its lists. */
const NO_INBOX_ITEMS = { getInboxItems: async () => pageOf() }

const ORG_B = organizationId('org-overview-b')

const { getPool } = setupIntegrationDb({
  orgA: ORG,
  orgB: ORG_B,
  tables: ['replies', 'reviews', 'metric_readings', 'properties'],
})

const seedProperty = () =>
  seedDashboardProperty(getPool(), { id: PROPERTY, organizationId: ORG })

const review = (daysBefore: number, rating: number) =>
  seedDashboardReview(getPool(), {
    organizationId: ORG,
    propertyId: PROPERTY,
    now: NOW,
    rating,
    daysBefore,
  })

const NO_WORK: AttentionCounts = {
  overdue: 0,
  itemsToTriage: 0,
  escalated: 0,
  closedEscalated: 0,
  goalsBehindPace: 0,
}

/** The overview of a property with no work but what the test gives it. */
const overviewOf = ({
  counts,
  inbox,
}: Readonly<{
  counts?: Partial<AttentionCounts>
  inbox: Partial<Parameters<typeof getPropertyOverview>[0]['inbox']>
}>) =>
  getPropertyOverview({
    repo: recordedDashboardRepo(createServingStats({ db: getDb(), clock: () => NOW }))
      .repo,
    propertyAccess: async () => null,
    attention: { getAttentionCounts: async () => ({ ...NO_WORK, ...counts }) },
    inbox: {
      getGoogleReviewTargetCountsByProperty: async () => new Map(),
      ...NO_INBOX_ITEMS,
      ...inbox,
    },
    clock: () => NOW,
    googleNumbers: async () => null,
  })

describe('getPropertyOverview', () => {
  it('takes the signals from the counts and Inbox’s overdue count, and reads the KPIs once', async () => {
    const { repo, calls } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )
    await seedProperty()
    // Ten Reviews a window is the smallest sample a rating comparison is shown for.
    for (let day = 1; day <= 10; day += 1) await review(day, 3)
    for (let day = 35; day <= 44; day += 1) await review(day, 5)
    const attention: AttentionSignalsPort = {
      getAttentionCounts: async () => ({
        overdue: 99,
        itemsToTriage: 4,
        escalated: 2,
        closedEscalated: 1,
        goalsBehindPace: 1,
      }),
    }
    const getOverview = getPropertyOverview({
      repo,
      propertyAccess: async () => null,
      attention,
      inbox: {
        ...NO_INBOX_ITEMS,
        getGoogleReviewTargetCountsByProperty: async (input) => {
          expect(input).toEqual({
            organizationId: organizationId('org-overview'),
            propertyIds: [propertyId('a0000000-0000-4000-8000-000000000001')],
            now: NOW,
          })
          return new Map([
            [
              propertyId('a0000000-0000-4000-8000-000000000001'),
              { activeCount: 3, overdueCount: 3, oldestOverdueItemId: OVERDUE_ITEM },
            ],
          ])
        },
      },
      clock: () => NOW,
      googleNumbers: async () => null,
    })

    const result = await getOverview(last28Days, ADMIN)

    expect(result.dashboard.kpis.reviews).toEqual({ value: 10, priorValue: 10, trend: 0 })
    expect(result.dashboard.kpis.avgRating).toMatchObject({ value: 3, priorValue: 5 })
    expect(result.signals).toEqual({
      overdue: 3,
      oldestOverdueItemId: OVERDUE_ITEM,
      escalatedItem: null,
      itemsToTriage: 4,
      escalated: 2,
      closedEscalated: 1,
      goalsBehindPace: 1,
    })
    expect(calls.filter((call) => call === 'getKPIs')).toHaveLength(1)
  })

  it('leads the all-time read with Google’s own number and count, and reads them only there', async () => {
    // Arrange
    const { repo } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )
    const google = {
      shows: 4.3,
      reviewCount: 812,
      asOf: '2026-08-25T09:00:00.000Z',
      current: true,
    }
    const googleNumbers = vi.fn(async () => google)
    const getOverview = getPropertyOverview({
      repo,
      propertyAccess: async () => null,
      attention: {
        getAttentionCounts: async () => ({
          overdue: 0,
          itemsToTriage: 0,
          escalated: 0,
          closedEscalated: 0,
          goalsBehindPace: 0,
        }),
      },
      inbox: {
        getGoogleReviewTargetCountsByProperty: async () => new Map(),
        ...NO_INBOX_ITEMS,
      },
      clock: () => NOW,
      googleNumbers,
    })

    // Act
    const overview = await getOverview(allTime, ADMIN)
    const windowed = await getOverview(last28Days, ADMIN)

    // Assert
    expect(overview.google).toEqual(google)
    expect(googleNumbers).toHaveBeenCalledWith(ORG, PROPERTY, NOW)
    // Google's numbers have no window: a 28-day read does not read them again.
    expect(windowed.google).toBeNull()
    expect(googleNumbers).toHaveBeenCalledOnce()
  })

  it('refuses a manager with no grant on the Property before anything is read', async () => {
    const { repo, calls } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )
    const getAttentionCounts = vi.fn<AttentionSignalsPort['getAttentionCounts']>()
    const getGoogleReviewTargetCountsByProperty = vi.fn(async () => new Map())
    const googleNumbers = vi.fn(async () => null)
    const grantsElsewhere = async () => [
      propertyId('a0000000-0000-4000-8000-000000000002'),
    ]
    const getOverview = getPropertyOverview({
      repo,
      propertyAccess: grantsElsewhere,
      attention: { getAttentionCounts },
      inbox: { getGoogleReviewTargetCountsByProperty, ...NO_INBOX_ITEMS },
      clock: () => NOW,
      googleNumbers,
    })
    const manager = buildTestAuthContext({ organizationId: ORG, role: 'PropertyManager' })

    await expect(getOverview(last28Days, manager)).rejects.toMatchObject({
      _tag: 'DashboardError',
      code: 'forbidden',
    })
    expect(calls).toEqual([])
    expect(getAttentionCounts).not.toHaveBeenCalled()
    expect(getGoogleReviewTargetCountsByProperty).not.toHaveBeenCalled()
    expect(googleNumbers).not.toHaveBeenCalled()
  })

  // A Member holds dashboard.read for the staff dashboard, not
  // dashboard.fleet_read: the attention counts (reply targets past due, open items,
  // escalations) are not theirs to read, grant or no grant.
  it('refuses a Member granted the Property before anything is read', async () => {
    const { repo, calls } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )
    const getAttentionCounts = vi.fn<AttentionSignalsPort['getAttentionCounts']>()
    const getGoogleReviewTargetCountsByProperty = vi.fn(async () => new Map())
    const grantsHere = async () => [PROPERTY]
    const getOverview = getPropertyOverview({
      repo,
      propertyAccess: grantsHere,
      attention: { getAttentionCounts },
      inbox: { getGoogleReviewTargetCountsByProperty, ...NO_INBOX_ITEMS },
      clock: () => NOW,
      googleNumbers: async () => null,
    })
    const member = buildTestAuthContext({ organizationId: ORG, role: 'Member' })

    await expect(getOverview(last28Days, member)).rejects.toMatchObject({
      _tag: 'DashboardError',
      code: 'forbidden',
    })
    expect(calls).toEqual([])
    expect(getAttentionCounts).not.toHaveBeenCalled()
    expect(getGoogleReviewTargetCountsByProperty).not.toHaveBeenCalled()
  })

  it('serves a manager granted the Property', async () => {
    const { repo } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )
    const grantsHere = async () => [PROPERTY]
    const getOverview = getPropertyOverview({
      repo,
      propertyAccess: grantsHere,
      attention: {
        getAttentionCounts: async () => ({
          overdue: 0,
          itemsToTriage: 7,
          escalated: 2,
          closedEscalated: 0,
          goalsBehindPace: 0,
        }),
      },
      inbox: {
        getGoogleReviewTargetCountsByProperty: async () => new Map(),
        ...NO_INBOX_ITEMS,
      },
      clock: () => NOW,
      googleNumbers: async () => null,
    })
    const manager = buildTestAuthContext({ organizationId: ORG, role: 'PropertyManager' })

    const overview = await getOverview(last28Days, manager)

    expect(overview.signals).toMatchObject({ itemsToTriage: 7, escalated: 2 })
  })
})

describe('getPropertyOverview waiting for a reply', () => {
  const waiting = (label: string, overrides: Partial<InboxItem>) =>
    buildFixtureItem({
      organizationId: ORG,
      propertyId: PROPERTY,
      scope: 'property-overview',
      label,
      status: 'open',
      sourceType: 'review',
      at: NOW,
      overrides,
    })

  it('lists the three longest waiting reviews of the reader’s own Inbox, asked once', async () => {
    // Arrange
    await seedProperty()
    const written = waiting('written', {
      rating: 2,
      reviewerName: 'Jane Doe',
      snippet: 'The room was not ready.',
      contentAvailability: 'text',
      sourceDate: new Date('2026-08-01T09:00:00.000Z'),
    })
    const starsOnly = waiting('stars-only', {
      rating: 5,
      snippet: null,
      contentAvailability: 'rating_only',
      sourceDate: new Date('2026-08-02T09:00:00.000Z'),
    })
    const expired = waiting('expired', {
      rating: null,
      snippet: null,
      contentAvailability: 'unavailable',
      sourceDate: new Date('2026-08-03T09:00:00.000Z'),
    })
    const getInboxItems = vi.fn<GetInboxItems>(async () =>
      pageOf(written, starsOnly, expired),
    )

    // Act
    const overview = await overviewOf({ inbox: { getInboxItems } })(allTime, ADMIN)

    // Assert
    expect(overview.awaitingReply).toEqual([
      {
        inboxItemId: written.id,
        rating: 2,
        reviewerName: 'Jane Doe',
        snippet: 'The room was not ready.',
        contentAvailability: 'text',
        reviewedAt: new Date('2026-08-01T09:00:00.000Z'),
      },
      {
        inboxItemId: starsOnly.id,
        rating: 5,
        reviewerName: null,
        snippet: null,
        contentAvailability: 'rating_only',
        reviewedAt: new Date('2026-08-02T09:00:00.000Z'),
      },
      {
        inboxItemId: expired.id,
        rating: null,
        reviewerName: null,
        snippet: null,
        contentAvailability: 'unavailable',
        reviewedAt: new Date('2026-08-03T09:00:00.000Z'),
      },
    ])
    expect(getInboxItems.mock.calls).toEqual([
      [
        {
          queue: 'reply',
          filters: { propertyId: PROPERTY, sort: 'oldest' },
          limit: 3,
        },
        ADMIN,
      ],
    ])
  })

  it('is an empty list, not null, when no review waits', async () => {
    await seedProperty()

    const overview = await overviewOf({ inbox: {} })(allTime, ADMIN)

    expect(overview.awaitingReply).toEqual([])
  })

  it('is null on a windowed read, which does not ask', async () => {
    await seedProperty()
    const getInboxItems = vi.fn<GetInboxItems>(async () => pageOf())

    const overview = await overviewOf({ inbox: { getInboxItems } })(last28Days, ADMIN)

    expect(overview.awaitingReply).toBeNull()
    expect(getInboxItems).not.toHaveBeenCalled()
  })
})

describe('getPropertyOverview one open escalated item', () => {
  const ESCALATED_AT = new Date('2026-08-20T22:30:00.000Z')
  const escalated = {
    ...buildFeedbackItem({
      id: inboxItemId('70000000-0000-4000-8000-00000000000c'),
      organizationId: ORG,
      propertyId: PROPERTY,
      sourceId: feedbackId('70000000-0000-4000-8000-00000000000d'),
      status: 'open',
      at: NOW,
    }),
    isEscalated: true,
    escalatedAt: ESCALATED_AT,
  }
  const listOf = (...items: ReadonlyArray<InboxItem>) =>
    vi.fn<GetInboxItems>(async ({ filters }) =>
      filters.isEscalated ? pageOf(...items) : pageOf(),
    )
  /** What the list was asked for, without the reviews that wait for a reply. */
  const escalatedReads = (getInboxItems: ReturnType<typeof listOf>) =>
    getInboxItems.mock.calls.filter(([input]) => input.filters.isEscalated)

  beforeEach(async () => {
    await seedProperty()
  })

  it('names it from the reader’s own Inbox list, asked once', async () => {
    const getInboxItems = listOf(escalated)

    const overview = await overviewOf({
      counts: { escalated: 1 },
      inbox: { getInboxItems },
    })(allTime, ADMIN)

    expect(overview.signals.escalatedItem).toEqual({
      inboxItemId: escalated.id,
      rating: escalated.rating,
      escalatedAt: ESCALATED_AT,
    })
    expect(escalatedReads(getInboxItems)).toEqual([
      [
        {
          filters: { propertyId: PROPERTY, status: 'open', isEscalated: true },
          limit: 1,
        },
        ADMIN,
      ],
    ])
  })

  it('names nothing when the reader’s list holds no such item', async () => {
    const overview = await overviewOf({
      counts: { escalated: 1 },
      inbox: { getInboxItems: listOf() },
    })(allTime, ADMIN)

    expect(overview.signals).toMatchObject({ escalated: 1, escalatedItem: null })
  })

  it('asks nothing when two are open, or on a windowed read', async () => {
    const getInboxItems = listOf(escalated)
    const two = overviewOf({ counts: { escalated: 2 }, inbox: { getInboxItems } })
    const one = overviewOf({ counts: { escalated: 1 }, inbox: { getInboxItems } })

    expect((await two(allTime, ADMIN)).signals.escalatedItem).toBeNull()
    expect((await one(last28Days, ADMIN)).signals.escalatedItem).toBeNull()
    expect(escalatedReads(getInboxItems)).toEqual([])
  })

  // The list refuses such a reader; the overview stays theirs to read, and says
  // nothing about reviews they may not see.
  it('asks the Inbox nothing for a reader who may not open it', async () => {
    const getInboxItems = listOf(escalated)
    const reader = buildTestAuthContext({
      organizationId: ORG,
      effectivePermissions: new Set(['dashboard.read', 'dashboard.fleet_read']),
      scopeByPermission: new Map([
        ['dashboard.read', 'organization'],
        ['dashboard.fleet_read', 'organization'],
      ]),
    })

    const overview = await overviewOf({
      counts: { escalated: 1 },
      inbox: { getInboxItems },
    })(allTime, reader)

    expect(overview.signals).toMatchObject({ escalated: 1, escalatedItem: null })
    expect(overview.awaitingReply).toBeNull()
    expect(getInboxItems).not.toHaveBeenCalled()
  })
})
