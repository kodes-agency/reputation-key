import { describe, expect, it } from 'vitest'
import type { DashboardData } from './dashboard-types'
import { hideReplyWorkflowWithoutAuthority } from './reply-workflow-redaction'

const COMPUTED_AT = new Date('2026-09-01T12:00:00.000Z')

function dashboardWithReplyWorkflow(): DashboardData {
  return {
    kpis: {
      reviews: { value: 12, priorValue: 10, trend: 20 },
      avgRating: {
        value: 4.4,
        priorValue: 4.1,
        comparison: 0.3,
        sampleCount: 12,
        priorSampleCount: 10,
        evidence: {
          definitionVersionId: null,
          state: 'ready',
          verifiedThrough: COMPUTED_AT,
          latestActivity: COMPUTED_AT,
          computedAt: COMPUTED_AT,
          completeness: 1,
          availabilityReason: null,
          correctionHead: null,
          sampleCount: 12,
        },
      },
    },
    ratingDistribution: [{ stars: 5, count: 8 }],
    ratingTrend: [{ date: '2026-09-01', avgRating: 4.4 }],
    reviewVolume: [{ date: '2026-09-01', count: 12 }],
    replyPerformance: {
      reviews: 12,
      replied: 8,
      medianReplyHours: 12,
      timedReplies: 8,
    },
  }
}

describe('hideReplyWorkflowWithoutAuthority', () => {
  it('zeroes the reply metrics without reply.manage', () => {
    const dashboard = dashboardWithReplyWorkflow()
    const before = structuredClone(dashboard)

    const redacted = hideReplyWorkflowWithoutAuthority(false, dashboard)

    // Everything else, KPIs included, reaches the caller as it was.
    expect(redacted).toEqual({
      ...before,
      replyPerformance: {
        reviews: 0,
        replied: 0,
        medianReplyHours: null,
        timedReplies: 0,
      },
    })
    expect(dashboard).toEqual(before)
  })

  it('returns the dashboard untouched for a caller with reply.manage', () => {
    const dashboard = dashboardWithReplyWorkflow()

    expect(hideReplyWorkflowWithoutAuthority(true, dashboard)).toBe(dashboard)
  })
})
