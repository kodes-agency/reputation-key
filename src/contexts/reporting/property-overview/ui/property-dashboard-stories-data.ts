import type {
  AttentionSignals,
  AwaitingReply,
  DashboardData,
  RatingKPIValue,
} from '#/contexts/reporting/public-api'
import { inboxItemId } from '#/shared/domain/ids'

// Seed data for property-dashboard.stories.tsx — extracted for line-count compliance.
export const property = {
  id: 'prop-00000000-0000-0000-0000-000000000001',
  name: 'Harborline Suites',
  timezone: 'Europe/Sofia',
  googleBindingState: 'active' as const,
}

const readyRatingEvidence: RatingKPIValue['evidence'] = {
  definitionVersionId: null,
  state: 'ready',
  verifiedThrough: new Date('2026-07-01T12:00:00.000Z'),
  latestActivity: new Date('2026-07-01T10:00:00.000Z'),
  computedAt: new Date('2026-07-01T12:00:00.000Z'),
  completeness: 1,
  availabilityReason: null,
  correctionHead: null,
  sampleCount: 142,
}

const insufficientRatingEvidence: RatingKPIValue['evidence'] = {
  ...readyRatingEvidence,
  state: 'insufficient_data',
  verifiedThrough: null,
  latestActivity: null,
  sampleCount: 0,
}

export const populatedDashboard: DashboardData = {
  kpis: {
    reviews: { value: 142, priorValue: 120, trend: 18.3 },
    avgRating: {
      value: 4.3,
      priorValue: 4.1,
      comparison: 0.2,
      sampleCount: 142,
      priorSampleCount: 120,
      evidence: readyRatingEvidence,
    },
  },
  ratingDistribution: [
    { stars: 5, count: 80 },
    { stars: 4, count: 40 },
    { stars: 3, count: 12 },
    { stars: 2, count: 6 },
    { stars: 1, count: 4 },
  ],
  ratingTrend: [
    { date: '2026-06-01', avgRating: 4.1 },
    { date: '2026-06-15', avgRating: 4.3 },
    { date: '2026-07-01', avgRating: 4.4 },
  ],
  reviewVolume: [
    { date: '2026-06-01', count: 12 },
    { date: '2026-06-15', count: 18 },
    { date: '2026-07-01', count: 15 },
  ],
  replyPerformance: {
    reviews: 142,
    replied: 111,
    medianReplyHours: 6.5,
    timedReplies: 108,
  },
}

/** Three reviews that wait for a reply, the longest wait first, as Inbox lists them. */
export const waitingReviews: readonly AwaitingReply[] = [
  {
    inboxItemId: inboxItemId('30000000-0000-4000-8000-000000000001'),
    rating: 2,
    reviewerName: 'Jane Doe',
    snippet:
      'Slow response from the front desk. We waited forty minutes for a second key, and nobody called to say the room was ready.',
    contentAvailability: 'text',
    reviewedAt: new Date('2026-06-28T14:30:00Z'),
  },
  {
    inboxItemId: inboxItemId('30000000-0000-4000-8000-000000000004'),
    rating: 1,
    reviewerName: null,
    snippet: null,
    contentAvailability: 'rating_only',
    reviewedAt: new Date('2026-06-30T08:00:00Z'),
  },
  {
    inboxItemId: inboxItemId('30000000-0000-4000-8000-000000000005'),
    rating: 5,
    reviewerName: 'John Doe',
    snippet: 'Amazing service and spotless rooms!',
    contentAvailability: 'text',
    reviewedAt: new Date('2026-07-01T10:00:00Z'),
  },
]

export const activeSignals: AttentionSignals = {
  overdue: 3,
  oldestOverdueItemId: inboxItemId('30000000-0000-4000-8000-000000000002'),
  itemsToTriage: 7,
  goalsBehindPace: 1,
  escalated: 2,
  closedEscalated: 0,
  escalatedItem: null,
}

export const noDataDashboard: DashboardData = {
  kpis: {
    reviews: { value: 0, priorValue: 0, trend: null },
    avgRating: {
      value: null,
      priorValue: null,
      comparison: null,
      sampleCount: 0,
      priorSampleCount: 0,
      evidence: insufficientRatingEvidence,
    },
  },
  ratingDistribution: [],
  ratingTrend: [],
  reviewVolume: [],
  replyPerformance: {
    reviews: 0,
    replied: 0,
    medianReplyHours: null,
    timedReplies: 0,
  },
}

export const calmSignals: AttentionSignals = {
  overdue: 0,
  oldestOverdueItemId: null,
  itemsToTriage: 0,
  goalsBehindPace: 0,
  escalated: 0,
  closedEscalated: 0,
  escalatedItem: null,
}
