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
import { and, count, avg, eq, gte, gt, lt, desc, isNotNull, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { trace } from '#/shared/observability/trace'
import type { Clock } from '#/shared/domain/clock'
import type {
  ReviewServingStats,
  ServingRecentReviewRow,
} from './serving-stats.port.server'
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

/** Recent-reviews scope: tenant + property + eligibility (no date range). */
function servingRecentWhere(
  organizationId: OrganizationId,
  propertyId: PropertyId,
  now: Date,
) {
  return and(
    eq(reviews.organizationId, organizationId),
    eq(reviews.propertyId, propertyId),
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

/** A recent review as selected: both columns are nullable in the schema. */
type RecentReviewSelection = Omit<ServingRecentReviewRow, 'rating' | 'reviewedAt'> &
  Readonly<{ rating: number | null; reviewedAt: Date | null }>

/**
 * The serving row of a selected recent review. `contentEligible` already
 * requires a rating and a review instant, so every selected row has both; this
 * says so to the type, where a `sql<T>` cast used to. A row without one is not
 * servable content and is left out.
 */
const servableRecentReview = (row: RecentReviewSelection): ServingRecentReviewRow[] =>
  row.rating === null || row.reviewedAt === null
    ? []
    : [{ ...row, rating: row.rating, reviewedAt: row.reviewedAt }]

type ReplyFiguresRow = Readonly<{
  totalReviews: number
  repliedCount: number
  timedCount: number
  avgHours: number
  medianHours: number | null
  medianTimedCount: number
}>

/**
 * THE reply read over the serving scope: one pass for the replied count, the
 * mean the Overview rounds and, when asked for, the median the Ratings page
 * shows. The median sorts every timed reply, so the Overview leaves it out.
 */
async function readReplyFigures(
  deps: { db: Database; clock: Clock },
  organizationId: OrganizationId,
  propertyId: PropertyId,
  startDate: Date,
  endDate: Date,
  withMedian: boolean,
): Promise<ReplyFiguresRow> {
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
      timedCount: count(replyAt),
      avgHours: avg(hours),
      medianHours: withMedian
        ? sql<
            string | null
          >`percentile_cont(0.5) WITHIN GROUP (ORDER BY (${hours})::double precision) FILTER (WHERE ${hours} >= 0)`
        : sql<string | null>`NULL`,
      medianTimedCount: withMedian
        ? sql<string>`count(*) FILTER (WHERE ${hours} >= 0)`
        : sql<string>`0`,
    })
    .from(reviews)
    .innerJoin(reviewSourceContents, reviewContentJoin)
    .leftJoinLateral(repKeyReply, sql`true`)
    .leftJoin(googleReplyObservationHeads, liveGoogleReplyHead(organizationId))
    .leftJoin(googleReplyObservations, headObservation(organizationId))
    // A reply of an expired review is not servable.
    .where(
      servingPeriodWhere(organizationId, propertyId, startDate, endDate, deps.clock()),
    )
  const row = rows[0]
  return {
    totalReviews: Number(row?.totalReviews ?? 0),
    repliedCount: Number(row?.repliedCount ?? 0),
    timedCount: Number(row?.timedCount ?? 0),
    avgHours: Number(row?.avgHours ?? 0),
    medianHours: row?.medianHours == null ? null : Number(row.medianHours),
    medianTimedCount: Number(row?.medianTimedCount ?? 0),
  }
}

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
   * not the average: `observed_at` is when RepKey read Google, which for
   * history imported later would be far from the reply.
   */
  async getReplyPerformance(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getReplyPerformance', async () => {
      const row = await readReplyFigures(
        deps,
        organizationId,
        propertyId,
        startDate,
        endDate,
        false,
      )
      return {
        totalReviews: row.totalReviews,
        repliedCount: row.repliedCount,
        avgReplyHours: row.timedCount > 0 ? Math.round(row.avgHours) : null,
      }
    })
  },

  /**
   * The same scope and the same replied rule as `getReplyPerformance`, with the
   * typical (median) reply time in place of the whole-hour mean. Only a reply
   * that came after its review counts toward the time: a reply time before the
   * review (Google's last edit of a reply written first elsewhere) is not a
   * response time.
   */
  async getReplyFigures(organizationId, propertyId, startDate, endDate) {
    return trace('review.servingStats.getReplyFigures', async () => {
      const row = await readReplyFigures(
        deps,
        organizationId,
        propertyId,
        startDate,
        endDate,
        true,
      )
      return {
        totalReviews: row.totalReviews,
        repliedCount: row.repliedCount,
        medianReplyHours: row.medianHours,
        medianTimedCount: row.medianTimedCount,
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

  async getRecentReviews(organizationId, propertyId, limit) {
    return trace('review.servingStats.getRecentReviews', async () => {
      // F138: Replaced O(n) per-row EXISTS subqueries with a single LEFT JOIN.
      // COALESCE picks the most advanced reply status per review. A reply
      // Google shows (live observation head) is published whether or not
      // RepKey sent it, and outranks an open RepKey draft.
      //
      // `rating` and `reviewedAt` are the columns themselves. A raw
      // `sql<Date>` template is a type annotation with no decoder, and the
      // driver returns a timestamptz as text, so the dashboard was handed
      // "2026-09-12 11:30:00+03" typed as a Date.
      const rows = await deps.db
        .select({
          id: reviews.id,
          rating: reviewSourceContents.rating,
          text: reviewSourceContents.text,
          reviewedAt: reviewSourceContents.reviewedAt,
          replyStatus: sql<string>`
            COALESCE(
              (SELECT CASE
                WHEN EXISTS (
                  SELECT 1 FROM replies
                  WHERE replies.review_id = reviews.id
                  AND replies.organization_id = ${organizationId}
                  AND replies.status = 'published'
                ) OR EXISTS (
                  SELECT 1 FROM google_reply_observation_heads
                  WHERE google_reply_observation_heads.review_id = reviews.id
                  AND google_reply_observation_heads.organization_id = ${organizationId}
                  AND google_reply_observation_heads.state = 'live'
                ) THEN 'published'
                WHEN EXISTS (
                  SELECT 1 FROM replies
                  WHERE replies.review_id = reviews.id
                  AND replies.organization_id = ${organizationId}
                  AND replies.status IN ('draft', 'pending_approval', 'approved')
                  AND replies.text <> ''
                ) THEN 'draft'
                ELSE 'none'
              END),
              'none'
            )
          `.as('reply_status'),
        })
        .from(reviews)
        .innerJoin(reviewSourceContents, reviewContentJoin)
        .where(servingRecentWhere(organizationId, propertyId, deps.clock()))
        .orderBy(desc(reviewSourceContents.reviewedAt))
        .limit(limit)

      return rows.flatMap(servableRecentReview)
    })
  },
})
