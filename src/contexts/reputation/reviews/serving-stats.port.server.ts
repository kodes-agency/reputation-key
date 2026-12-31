// Review context — ReviewServingStats port.
//
// The review-owned governed interface for AGGREGATE serving reads over
// review/reply content (the dashboard's review stats). Every read applies THE
// source-eligibility rule (ADR 0031: a successful-fetch clock exists and has
// not passed; clock-less rows fail closed) in SQL, with `now` injected by the
// composition clock — never DB now(). A reply of an expired review
// is not servable either (the review side of the join is eligibility-gated).
//
// Composition wires the review-infrastructure implementation into foreign
// consumers (dashboard); they depend on this type via reputation/public-api.

import type { OrganizationId, PropertyId } from '#/shared/domain/ids'

/** Stats for a single period (count + average rating). */
export type ServingPeriodStats = Readonly<{
  count: number
  avgRating: number | null
}>

/** Star-rating bucket for distribution chart. */
export type ServingStarBucket = Readonly<{
  stars: number
  count: number
}>

/** Daily average-rating point for trend chart. */
export type ServingRatingTrendRow = Readonly<{
  date: string // YYYY-MM-DD
  avgRating: number
}>

/** Daily review-count point for volume chart. */
export type ServingVolumeRow = Readonly<{
  date: string // YYYY-MM-DD
  count: number
}>

/**
 * Reply performance aggregates. `repliedCount` counts reviews with a reply on
 * Google (Google shows one, or RepKey published one), each once.
 * `avgReplyHours` is null when no replied review has a reply time.
 */
export type ServingReplyPerformanceRow = Readonly<{
  totalReviews: number
  repliedCount: number
  avgReplyHours: number | null
}>

/**
 * The Ratings page's reply figures: the same replied count as
 * `ServingReplyPerformanceRow`, and the typical (median) time. The median is
 * of replies that came at or after their review; `medianTimedCount` says how
 * many that is, and `medianReplyHours` is null when none did.
 */
export type ServingReplyFiguresRow = Readonly<{
  totalReviews: number
  repliedCount: number
  medianReplyHours: number | null
  medianTimedCount: number
}>

/** Reviews created on one Property-local day with one star rating. */
export type ServingStarDayRow = Readonly<{
  written: number
  /** `YYYY-MM-DD` in the Property's time zone. */
  date: string
  stars: number
  count: number
}>

/** Recent review row with reply status ('published' when Google shows a reply). */
export type ServingRecentReviewRow = Readonly<{
  id: string
  rating: number
  text: string | null
  reviewedAt: Date
  replyStatus: string
}>

export type ReviewServingStats = Readonly<{
  /** Count + avg rating for a period (eligible content only). */
  getPeriodStats(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<ServingPeriodStats>

  /** Star-rating distribution for a period (eligible content only). */
  getRatingDistribution(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<readonly ServingStarBucket[]>

  /** Daily avg rating for a period (eligible content only). */
  getRatingTrend(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<readonly ServingRatingTrendRow[]>

  /** Daily review count for a period (eligible content only). */
  getReviewVolume(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<readonly ServingVolumeRow[]>

  /**
   * Reply rate + avg hours for a period (eligible reviews only). A reply's
   * time is when RepKey last confirmed its reply on Google, else the time
   * Google reports for the reply (its last edit); a replied review with
   * neither is left out of the average only.
   */
  getReplyPerformance(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<ServingReplyPerformanceRow>

  /** Reply count and typical reply time for a period (eligible reviews only). */
  getReplyFigures(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<ServingReplyFiguresRow>

  /** Reviews per Property-local day and star for a period (eligible content only). */
  getStarCountsByDay(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    startDate: Date,
    endDate: Date,
  ): Promise<readonly ServingStarDayRow[]>

  /**
   * The Property-local day (`YYYY-MM-DD`) of the oldest eligible review, or
   * null when there is none: where a Property's history begins.
   */
  getFirstReviewLocalDate(
    organizationId: OrganizationId,
    propertyId: PropertyId,
  ): Promise<string | null>

  /** Last N eligible reviews with reply status (no date filter). */
  getRecentReviews(
    organizationId: OrganizationId,
    propertyId: PropertyId,
    limit: number,
  ): Promise<readonly ServingRecentReviewRow[]>
}>
