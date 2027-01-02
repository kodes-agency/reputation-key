// Dashboard context — readDashboard against real PostgreSQL: the Dashboard
// Repository's Review reads decide what the reader sees. The reader's
// access to the Property is checked by the callers (see get-property-overview).

import { describe, it, expect } from 'vitest'
import { organizationId, propertyId } from '#/shared/domain/ids'
import { setupIntegrationDb } from '#/shared/testing/integration-helpers'
import { dashboardError } from '../domain/dashboard-errors'
import { buildTestAuthContext } from '#/shared/testing/fixtures'
import { createScopedAuthContext } from '#/shared/testing/scoped-auth-context'
import { getDb } from '#/shared/db'
import { createServingStats } from '#/contexts/reputation/reviews/serving-stats.server'
import {
  recordedDashboardRepo,
  seedDashboardProperty,
  seedDashboardReview,
} from '../infrastructure/testing/dashboard-fixtures'
import { getRatingsCheckIn } from '../ratings-check-in/get-ratings-check-in.server'
import { readDashboard } from './read-dashboard.server'

const NOW = new Date('2025-06-15T12:00:00.000Z')

const ORG_A = organizationId('org-dashboard-data-a')
const ORG_B = organizationId('org-dashboard-data-b')
// File-unique ids: the dashboard repository test seeds its own rows under the shared ones.
const PROP_A = propertyId('da5b0a00-0000-0000-0000-000000000001')
const ADMIN = buildTestAuthContext({ organizationId: ORG_A, role: 'AccountAdmin' })

const { getPool } = setupIntegrationDb({
  orgA: ORG_A,
  orgB: ORG_B,
  tables: ['replies', 'reviews', 'properties'],
})

/** 28 whole days: 18 May to 14 June. 15 June is still running. */
const last28Days = () => ({
  organizationId: ORG_A,
  propertyId: PROP_A,
  startDate: new Date('2025-05-18T00:00:00.000Z'),
  endDate: new Date('2025-06-15T00:00:00.000Z'),
  timeRange: '28d' as const,
  propertyTimezone: 'UTC',
})

const seedProperty = () =>
  seedDashboardProperty(getPool(), { id: PROP_A, organizationId: ORG_A })

const review = (daysBefore: number, rating: number, publishedReplyAfterHours?: number) =>
  seedDashboardReview(getPool(), {
    organizationId: ORG_A,
    propertyId: PROP_A,
    now: NOW,
    rating,
    daysBefore,
    publishedReplyAfterHours,
  })

/** Three Reviews in the window (two replied), one in the prior window. */
const seedActivity = async () => {
  await seedProperty()
  await review(1, 5, 6)
  await review(2, 4, 48)
  await review(3, 3)
  await review(40, 2)
}

describe('readDashboard', () => {
  it('composes all dashboard sections from the stored Reviews and Replies', async () => {
    await seedActivity()
    const { repo, calls } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )

    const result = await readDashboard(repo, last28Days(), ADMIN)

    expect(result.kpis.reviews).toEqual({ value: 3, priorValue: 1, trend: 200 })
    expect(result.ratingDistribution).toEqual(
      [1, 2, 3, 4, 5].map((stars) => ({ stars, count: stars >= 3 ? 1 : 0 })),
    )
    expect(result.ratingTrend).toHaveLength(3)
    expect(result.volumeComparison).toEqual({
      start: '2025-05-18',
      end: '2025-06-14',
      priorStart: '2025-04-20',
      prior: [{ date: '2025-05-06', count: 1 }],
    })
    expect(result.reviewVolume.map((point) => point.count)).toEqual([1, 1, 1])
    expect(result.replyPerformance).toMatchObject({ reviews: 3, replied: 2 })

    expect(calls).toEqual(
      expect.arrayContaining([
        'getKPIs',
        'getRatingDistribution',
        'getRatingTrend',
        'getReviewVolume',
        'getReplyPerformance',
      ]),
    )
  })

  it('leaves a review from today out of both windows', async () => {
    await seedActivity()
    await review(0, 1)
    const { repo } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )

    const result = await readDashboard(repo, last28Days(), ADMIN)

    expect(result.kpis.reviews).toMatchObject({ value: 3, priorValue: 1 })
    expect(result.ratingDistribution.find(({ stars }) => stars === 1)?.count).toBe(0)
    expect(result.reviewVolume.map(({ date }) => date)).toEqual([
      '2025-06-12',
      '2025-06-13',
      '2025-06-14',
    ])
    expect(result.volumeComparison?.prior).toEqual([{ date: '2025-05-06', count: 1 }])
  })

  it('does not present all-time KPI self-comparisons as real trends', async () => {
    await seedActivity()
    const { repo } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )

    const result = await readDashboard(
      repo,
      { ...last28Days(), startDate: new Date(0), endDate: NOW, timeRange: 'all' },
      ADMIN,
    )

    expect(result.kpis.reviews.value).toBe(4)
    expect(result.kpis.reviews.trend).toBeNull()
    expect(result.kpis.avgRating.comparison).toBeNull()
    expect(result.volumeComparison).toBeUndefined()
  })
})

describe('readDashboard reply figures', () => {
  /** What Ratings says about the replies of its default period, the same 28 days. */
  const ratingsReplies = async () => {
    const result = await getRatingsCheckIn({
      logger: { warn: () => undefined },
      queryGoalMetric: async () => {
        throw new Error('The goal read is off')
      },
      serving: createServingStats({ db: getDb(), clock: () => NOW }),
      shownNumbers: { getShownNumberChanges: async () => [] },
      inbox: {
        getGoogleReviewTargetAnalytics: async () => {
          throw dashboardError('forbidden', 'Reply targets are not read here')
        },
      },
      facts: async () => ({ timezone: 'UTC', countryCode: 'US' }),
      propertyAccess: async () => null,
      clock: () => NOW,
    })(
      {
        organizationId: ORG_A,
        propertyId: PROP_A,
        goalReadEnabled: false,
        period: '28d',
        compare: 'off',
      },
      ADMIN,
    )
    if (result.status !== 'ready') throw new Error('Ratings is ready')
    if (result.report.replies.status !== 'ready') throw new Error('Replies are shown')
    const { onTime: _onTime, ...figures } = result.report.replies.current
    return figures
  }

  it('are the ones Ratings reads, and one very late reply does not move the time', async () => {
    await seedProperty()
    // Ten days late against one hour for the rest: the mean would be 41 hours.
    for (const [daysBefore, hours] of [1, 1, 1, 1, 1, 240].entries()) {
      await review(daysBefore + 12, 4, hours)
    }
    await review(20, 2)
    const { repo } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )

    const { replyPerformance } = await readDashboard(repo, last28Days(), ADMIN)

    expect(replyPerformance).toEqual({
      reviews: 7,
      replied: 6,
      medianReplyHours: 1,
      timedReplies: 6,
    })
    expect(replyPerformance).toEqual(await ratingsReplies())
  })
})

describe('readDashboard reply redaction', () => {
  it('hides the reply figures from a reader who may not manage replies', async () => {
    await seedActivity()
    const { repo } = recordedDashboardRepo(
      createServingStats({ db: getDb(), clock: () => NOW }),
    )
    const readOnly = createScopedAuthContext({
      organizationId: ORG_A,
      userId: ADMIN.userId,
      permissions: [['dashboard.read', 'organization']],
    })

    const result = await readDashboard(repo, last28Days(), readOnly)

    expect(result.replyPerformance).toEqual({
      reviews: 0,
      replied: 0,
      medianReplyHours: null,
      timedReplies: 0,
    })
    expect(result.kpis.reviews.value).toBe(3)
  })
})
