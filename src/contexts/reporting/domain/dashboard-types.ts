import type { RatingKPIValue } from '../portal-results/contracts'
import type { RatingsReplyFigures } from '../ratings-check-in/contracts'
// Read-only aggregation surface. No domain rules, no events, no writes.

import type { InboxItemId } from '#/shared/domain/ids'

import type { GoogleNumbersView } from './google-numbers'
import type { RatingGoalMode, RatingGoalStatus } from './rating-goal'

// ─── KPI Strip ───

export type KPIValue = Readonly<{
  /** The Review-owned value for the current period. */
  value: number
  /** The Review-owned value for the prior period. */
  priorValue: number
  /** Percentage change vs prior period. Null when priorValue is 0. */
  trend: number | null
}>

export type MetricAvailabilityState =
  | 'ready'
  | 'updating'
  | 'insufficient_data'
  | 'temporarily_unavailable'

export type KPIs = Readonly<{
  reviews: KPIValue
  avgRating: RatingKPIValue
}>

// ─── Rating Distribution ───

export type RatingBucket = Readonly<{
  stars: number
  count: number
}>

export type RatingDistribution = readonly RatingBucket[]

// ─── Charts ───

export type RatingTrendPoint = Readonly<{
  date: string // YYYY-MM-DD
  avgRating: number
}>

export type ReviewVolumePoint = Readonly<{
  date: string // YYYY-MM-DD
  count: number
}>

// ─── Reply Performance ───

/** What Ratings says about the replies of the same days, so the two never disagree. */
export type ReplyPerformance = Omit<RatingsReplyFigures, 'onTime'>

// ─── Reviews waiting for a reply ───

/** One open review of the Inbox's "Needs reply" list, as the Overview shows it. */
export type AwaitingReply = Readonly<{
  inboxItemId: InboxItemId
  /** Null, with the name and the snippet, once the stored copy has expired. */
  rating: number | null
  reviewerName: string | null
  snippet: string | null
  /** Why a row has no words: the guest wrote none, or they cannot be shown. */
  contentAvailability: 'text' | 'rating_only' | 'unavailable'
  reviewedAt: Date
}>

// ─── Full Dashboard Response ───

export type DashboardData = Readonly<{
  kpis: KPIs
  ratingDistribution: RatingDistribution
  ratingTrend: RatingTrendPoint[]
  reviewVolume: ReviewVolumePoint[]
  /** Only the Overview pulse compares daily totals: whole days, both ends included. */
  volumeComparison?: Readonly<{
    start: string
    end: string
    priorStart: string
    prior: ReviewVolumePoint[]
  }>
  replyPerformance: ReplyPerformance
}>

export type {
  PortalKPIs,
  PortalEngagementFunnel,
  PortalMetricEvidence,
  PortalPriorUnavailableReason,
  PortalCountKPIValue,
  RatingComparisonWithheld,
  RatingKPIValue,
  PortalResponseIntegritySummary,
  PortalRatingLanguages,
  PortalResultsThresholds,
  PortalAnalyticsData,
} from '../portal-results/contracts'

// ─── Attention counts ───

/** What waits on one property, as the Daily brief on its Overview lists it. */
export type AttentionSignals = Readonly<{
  /** Open Google review handling cycles whose Response Target has passed. Inbox is the authority. */
  overdue: number
  /** The overdue item that was due first, so a link can open it; null when none is overdue. */
  oldestOverdueItemId: InboxItemId | null
  /** Current open Inbox work across Review and Private Feedback sources. */
  itemsToTriage: number
  /** Included in itemsToTriage. Only exposed to readers of private feedback. */
  privateFeedback?: number
  /** Active goals whose progress is behind the pro-rated pace. */
  goalsBehindPace: number
  /** Open Inbox items whose escalation is not resolved; included in itemsToTriage. */
  escalated: number
  /** Closed Inbox items whose escalation is still not resolved; in no other count. */
  closedEscalated: number
  /**
   * The open escalated item, when it is the only one: the brief names and opens
   * it. Only the all-time read carries it, and only for a reader whose own Inbox
   * list shows it, because its stars and date can be a private message's.
   */
  escalatedItem: Readonly<{
    inboxItemId: InboxItemId
    rating: number | null
    escalatedAt: Date | null
  }> | null
}>

// ─── Fleet Overview ───
/**
 * The Properties list's "Google goal" cell, from the stored goal (cheap; the
 * live evaluation stays on the goal's own pages): an active goal's target,
 * mode and the status it last stored, or no goal and whether one is offered
 * (an active Property Google counts ten reviews for).
 */
export type FleetRatingGoal =
  | Readonly<{
      kind: 'set'
      mode: RatingGoalMode
      /** The target as Google prints it: 4.5. */
      target: number
      status: RatingGoalStatus | null
    }>
  | Readonly<{ kind: 'none'; offered: boolean }>

/** One property row in the cross-property fleet overview (2+ properties). */
export type FleetEntry = Readonly<{
  propertyId: string
  name: string
  slug: string
  timezone: string
  attentionSignals: Pick<
    AttentionSignals,
    'overdue' | 'oldestOverdueItemId' | 'itemsToTriage' | 'escalated' | 'goalsBehindPace'
  >
  /** Open items plus goals behind pace, never the sum of overlapping signal counts. */
  totalAttention: number
  /**
   * Google's own rating and count, the list's headline (decision 16); null when
   * Google never sent numbers for the current binding.
   */
  google: GoogleNumbersView | null
  /** Null when the reader's goal read (`goal.use`) is off. */
  ratingGoal: FleetRatingGoal | null
}>

/** Org-total summary shown in the fleet overview strip. */
export type FleetTotals = Readonly<{
  propertyCount: number
  totalAttention: number
}>

export type FleetOverviewData = Readonly<{
  entries: readonly FleetEntry[]
  totals: FleetTotals
  nextCursor: string | null
}>
