// Review context — ReviewServingStats implementation.
//
// Review-owned governed aggregate serving reads over reviews, replies and
// Google's reply truth (the current reply observation). The SQL moved here
// from the dashboard review-stats adapter, with ONE behavior change (the point
// of the move): EVERY review-content read now applies THE source-eligibility
// predicate — `contentExpiresAt IS NOT NULL AND contentExpiresAt > now` with
// `now` INJECTED from the composition clock (never DB now()). This
// mirrors isContentEligibleForRead (shared/domain/source-content-policy.ts,
// ADR 0031): clock-less rows fail closed. The reply joins apply the same
// eligibility on the review side — a reply of an expired review is not
// servable.
//
// A review is replied when Google shows a reply to it (its observation head
// is `live`) or RepKey published one. A reply written directly on Google is
// only an observation: the legacy `google_sync` mirror row is deleted once the
// observation is recorded, so `replies` alone undercounts.
//
// These reads take only the head's state and Google's reply time, never reply
// text, so they are gated by the review's eligibility alone. The Inbox shows
// the reply text and reads it through `createEligibleGoogleReplyReads`
// (eligible-reads.server.ts), which also drops an observation whose own
// content clock has lapsed. That clock moves with the review's: a fetch that
// finds the same reply moves the head row's clock, as it moves the review's.
// The two part when Google shows a reply without its text, which records
// nothing, so a servable review can count as replied here while the Inbox has
// no Google reply text to show.
//
// F055 NOTE: reviews table has no deletedAt column — soft-delete filtering is
// not needed here. If a soft-delete column is added, filter it in the
// where-builders below (one place per query family).

import { reviewContentJoin } from '#/shared/db/review-content-join'
import type { Database } from '#/shared/db'
import {
  googleReplyObservationHeads,
  googleReplyObservations,
  properties,
  reviews,
  reviewSourceContents,
  replies,
} from '#/shared/db/schema'
import { and, count, avg, eq, gte, gt, lt, isNotNull, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { trace } from '#/shared/observability/trace'
import type { Clock } from '#/shared/domain/clock'
import type { ReviewServingStats } from './serving-stats.port.server'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'

/**
 * THE serving-eligibility predicate (ADR 0031). Kept next to the queries so
 * every serving read composes it; the dashboard's own attention-signals copy
 * is pinned equivalent by an integration test over a shared fixture set. The
 * rating goal reads (google-rating-reads.server.ts) compose this one.
 */
export const contentEligible = (now: Date) =>
  and(
    eq(reviews.sourceContentState, 'active'),
    isNotNull(reviewSourceContents.rating),
    isNotNull(reviewSourceContents.reviewedAt),
    isNotNull(reviewSourceContents.contentExpiresAt),
    gt(reviewSourceContents.contentExpiresAt, now),
  )

/** Period aggregate scope: tenant + property + reviewedAt range + eligibility. */
function servingPeriodWhere(
  organizationId: OrganizationId,
  propertyId: PropertyId,
  startDate: Date,
  endDate: Date,
  now: Date,
) {
  return and(
    eq(reviews.organizationId, organizationId),
    eq(reviews.propertyId, propertyId),
    gte(reviewSourceContents.reviewedAt, startDate),
    lt(reviewSourceContents.reviewedAt, endDate),
    contentEligible(now),
  )
}

/**
 * The calendar day of a review in its Property's zone. The window of every
 * period is opened at a Property-local instant and Portal Results count
 * Property-local days, so the series is bucketed the same way: a review written
 * at 18:30 in Los Angeles belongs to that day, not to the UTC day after it. The
 * pool pins the session zone to UTC, so a bare DATE() would be the UTC day.
 */
const reviewDate = sql`DATE(${reviewSourceContents.reviewedAt} AT TIME ZONE ${properties.timezone})`

type DailySeriesRow = Readonly<{ date: string; value: number | null }>

/**
 * THE daily-series skeleton over the serving scope: one row per reviewedAt
 * day of the Property's calendar, ordered chronologically. `aggregate` picks
 * the per-day value — avgRating (trend) or count (volume); consumers
 * round/project.
 */
async function queryDailySeries(
  db: Database,
  where: SQL | undefined,
  aggregate: 'avgRating' | 'count',
): Promise<readonly DailySeriesRow[]> {
  const rows = await db
    .select({
      date: sql<string>`TO_CHAR(${reviewDate}, 'YYYY-MM-DD')`.as('date'),
      value: aggregate === 'avgRating' ? avg(reviewSourceContents.rating) : count(),
    })
    .from(reviews)
    .innerJoin(reviewSourceContents, reviewContentJoin)
    .innerJoin(
      properties,
      and(
        eq(properties.id, reviews.propertyId),
        eq(properties.organizationId, reviews.organizationId),
      ),
    )
    .where(where)
    .groupBy(reviewDate)
    .orderBy(reviewDate)
  return rows.map((r) => ({
    date: r.date,
    value: r.value != null ? Number(r.value) : null,
  }))
}

/**
 * Per review, the `published_at` of its published reply: RepKey's own reply
 * first, else a legacy Google mirror's. For RepKey's reply that is when RepKey
 * confirmed it on Google: normally just after posting it, later when a publish
 * had an uncertain outcome, and again after an edit sent from RepKey. Read
 * LATERAL, one index lookup per review. An aggregate with no GROUP BY always
 * yields a row, so the join keeps every review; `publishedAt` is null when
 * nothing was published. Drizzle names the column unqualified in the outer
 * query, hence a name no joined table has.
 */
function publishedRepKeyReply(db: Database, organizationId: OrganizationId) {
  return db
    .select({
      publishedAt: sql<string | null>`COALESCE(
        max(${replies.publishedAt}) FILTER (WHERE ${replies.source} = 'internal'),
        max(${replies.publishedAt})
      )`.as('repkey_reply_published_at'),
    })
    .from(replies)
    .where(
      and(
        eq(replies.reviewId, reviews.id),
        eq(replies.organizationId, organizationId),
        eq(replies.status, 'published'),
        isNotNull(replies.publishedAt),
      ),
    )
    .as('published_repkey_reply')
}

/**
 * The review's current observation head, when Google shows a reply. The
 * organization predicates here and in `headObservation` restate what the
 * tenant foreign keys (head → observation → review) already guarantee; they
 * are kept so no join relies on that alone.
 */
const liveGoogleReplyHead = (organizationId: OrganizationId) =>
  and(
    eq(googleReplyObservationHeads.reviewId, reviews.id),
    eq(googleReplyObservationHeads.organizationId, organizationId),
    eq(googleReplyObservationHeads.propertyId, reviews.propertyId),
    eq(googleReplyObservationHeads.state, 'live'),
  )

/** The observation that head points at, which carries Google's reply time. */
const headObservation = (organizationId: OrganizationId) =>
  and(
    eq(googleReplyObservations.id, googleReplyObservationHeads.observationId),
    eq(googleReplyObservations.organizationId, organizationId),
    eq(googleReplyObservations.reviewId, reviews.id),
  )

export const createServingStats = (deps: {
  db: Database
  clock: Clock
}): ReviewServingStats => ({
  /**
   * RepKey's own count and average of the reviews it holds and may serve for
   * the period. It is not the number Google shows: Google's own rating and
   * count are the Current on Google snapshot (Reporting), which every headline
   * rating reads (ADR 0067, decision 16). The Ratings page's period averages
   * come from here.
   */
  async getPeriodStats(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getPeriodStats', async () => {
      const rows = await deps.db
        .select({ count: count(), avgRating: avg(reviewSourceContents.rating) })
        .from(reviews)
        .innerJoin(reviewSourceContents, reviewContentJoin)
        .where(
          servingPeriodWhere(
            organizationId,
            propertyId,
            startDate,
            endDate,
            deps.clock(),
          ),
        )

      return {
        count: Number(rows[0]?.count ?? 0),
        avgRating: rows[0]?.avgRating != null ? Number(rows[0].avgRating) : null,
      }
    })
  },

  async getRatingDistribution(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getRatingDistribution', async () => {
      const rows = await deps.db
        .select({ stars: reviewSourceContents.rating, count: count() })
        .from(reviews)
        .innerJoin(reviewSourceContents, reviewContentJoin)
        .where(
          servingPeriodWhere(
            organizationId,
            propertyId,
            startDate,
            endDate,
            deps.clock(),
          ),
        )
        .groupBy(reviewSourceContents.rating)

      const bucketMap = new Map(rows.map((r) => [r.stars, r.count]))
      return [1, 2, 3, 4, 5].map((stars) => ({
        stars,
        count: bucketMap.get(stars) ?? 0,
      }))
    })
  },

  async getRatingTrend(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getRatingTrend', async () => {
      const rows = await queryDailySeries(
        deps.db,
        servingPeriodWhere(organizationId, propertyId, startDate, endDate, deps.clock()),
        'avgRating',
      )
      return rows.map((r) => ({
        date: r.date,
        avgRating: Math.round((r.value ?? 0) * 100) / 100,
      }))
    })
  },

  async getReviewVolume(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getReviewVolume', async () => {
      const rows = await queryDailySeries(
        deps.db,
        servingPeriodWhere(organizationId, propertyId, startDate, endDate, deps.clock()),
        'count',
      )
      return rows.map((r) => ({ date: r.date, count: r.value ?? 0 }))
    })
  },

  /**
   * Of the period's servable reviews, how many have a reply on Google (a live
   * observation head, or a reply RepKey published) and how long a reply took.
   * Reviews are counted, never replies, so a review answered both ways counts
   * once. A reply's time is RepKey's `published_at` (see
   * `publishedRepKeyReply`), else the time Google reports for the reply (its
   * last edit). A replied review with neither still counts for the rate but
   * not the time: `observed_at` is when RepKey read Google, which for history
   * imported later would be far from the reply. The time is the median, so one
   * very late reply does not move it, and only of replies that came after their
   * review: a time before it (Google's last edit of a reply written first
   * elsewhere) is not a response time.
   */
  async getReplyFigures(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getReplyFigures', async () => {
      const repKeyReply = publishedRepKeyReply(deps.db, organizationId)
      const replyAt = sql`COALESCE(${repKeyReply.publishedAt}, ${googleReplyObservations.providerUpdatedAt})`
      const hours = sql`EXTRACT(EPOCH FROM (${replyAt} - ${reviewSourceContents.reviewedAt})) / 3600`
      const rows = await deps.db
        .select({
          totalReviews: count(),
          repliedCount: sql<string>`count(*) FILTER (
            WHERE ${repKeyReply.publishedAt} IS NOT NULL
              OR ${googleReplyObservationHeads.reviewId} IS NOT NULL
          )`,
          medianHours: sql<
            string | null
          >`percentile_cont(0.5) WITHIN GROUP (ORDER BY (${hours})::double precision) FILTER (WHERE ${hours} >= 0)`,
          medianTimedCount: sql<string>`count(*) FILTER (WHERE ${hours} >= 0)`,
        })
        .from(reviews)
        .innerJoin(reviewSourceContents, reviewContentJoin)
        .leftJoinLateral(repKeyReply, sql`true`)
        .leftJoin(googleReplyObservationHeads, liveGoogleReplyHead(organizationId))
        .leftJoin(googleReplyObservations, headObservation(organizationId))
        // A reply of an expired review is not servable.
        .where(
          servingPeriodWhere(
            organizationId,
            propertyId,
            startDate,
            endDate,
            deps.clock(),
          ),
        )
      const row = rows[0]
      return {
        totalReviews: Number(row?.totalReviews ?? 0),
        repliedCount: Number(row?.repliedCount ?? 0),
        medianReplyHours: row?.medianHours == null ? null : Number(row.medianHours),
        medianTimedCount: Number(row?.medianTimedCount ?? 0),
      }
    })
  },

  /** Reviews per Property-local day and star, for the period (eligible content only). */
  async getStarCountsByDay(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getStarCountsByDay', async () => {
      const rows = await deps.db
        .select({
          date: sql<string>`TO_CHAR(${reviewDate}, 'YYYY-MM-DD')`.as('date'),
          stars: reviewSourceContents.rating,
          written:
            sql<number>`count(*) filter (where length(trim(${reviewSourceContents.text})) > 0)`.mapWith(
              Number,
            ),
          count: count(),
        })
        .from(reviews)
        .innerJoin(reviewSourceContents, reviewContentJoin)
        .innerJoin(
          properties,
          and(
            eq(properties.id, reviews.propertyId),
            eq(properties.organizationId, reviews.organizationId),
          ),
        )
        .where(
          servingPeriodWhere(
            organizationId,
            propertyId,
            startDate,
            endDate,
            deps.clock(),
          ),
        )
        .groupBy(reviewDate, reviewSourceContents.rating)
        .orderBy(reviewDate)
      return rows.flatMap((row) =>
        row.stars === null
          ? []
          : [
              {
                date: row.date,
                stars: row.stars,
                count: row.count,
                written: row.written,
              },
            ],
      )
    })
  },

  /** The Property-local day of the oldest servable review, or null when none. */
  async getFirstReviewLocalDate(organizationId, propertyId) {
    return trace('review.servingStats.getFirstReviewLocalDate', async () => {
      const rows = await deps.db
        .select({
          date: sql<string | null>`TO_CHAR(MIN(${reviewDate}), 'YYYY-MM-DD')`,
        })
        .from(reviews)
        .innerJoin(reviewSourceContents, reviewContentJoin)
        .innerJoin(
          properties,
          and(
            eq(properties.id, reviews.propertyId),
            eq(properties.organizationId, reviews.organizationId),
          ),
        )
        .where(
          and(
            eq(reviews.organizationId, organizationId),
            eq(reviews.propertyId, propertyId),
            contentEligible(deps.clock()),
          ),
        )
      return rows[0]?.date ?? null
    })
  },
})
