// Aggregation queries against review/reply data.
// Dashboard never imports review/reply tables directly — this port is the boundary.

import type { OrganizationId, PropertyId } from '#/shared/domain/ids'

/** Stats for a single period (count + average rating). */
export type ReviewPeriodStats = Readonly<{
  count: number
  avgRating: number | null
}>

/** Star-rating bucket for distribution chart. */
export type StarBucket = Readonly<{
  stars: number
  count: number
}>

/** Daily average-rating point for trend chart. */
export type RatingTrendRow = Readonly<{
  date: string // YYYY-MM-DD
  avgRating: number
}>

/** Daily review-count point for volume chart. */
export type VolumeRow = Readonly<{
  date: string // YYYY-MM-DD
  count: number
}>

/** How many reviews have a reply, and the typical (median) time one took. */
export type ReplyFiguresRow = Readonly<{
  totalReviews: number
  repliedCount: number
  medianReplyHours: number | null
  medianTimedCount: number
}>

export type ReviewStatsPort = Readonly<{
  /** Count + avg rating for a period. */
  getPeriodStats(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<ReviewPeriodStats>

  /** Star-rating distribution for a period. */
  getRatingDistribution(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<readonly StarBucket[]>

  /** Daily avg rating for a period. */
  getRatingTrend(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<readonly RatingTrendRow[]>

  /** Daily review count for a period. */
  getReviewVolume(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<readonly VolumeRow[]>

  /** Reply count and typical reply time for a period, the read of the Ratings page. */
  getReplyFigures(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<ReplyFiguresRow>
}>
