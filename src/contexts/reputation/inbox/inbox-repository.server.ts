// Inbox context — Drizzle inbox repository implementation
// Per architecture: factory function returning Readonly<{ method }>).
// Wrapped in trace() for observability.
//
// Cross-context data (review/feedback/property) is fetched via lookup ports
// defined in application/ports/ — never via direct table JOINs. One predicate
// looks at the Property row all the same: whether a Review is older than the day
// its Property's Inbox starts. It comes from shared/db/older-reviews.ts, the one
// place of that rule, because other areas count with it too.

import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  sql,
} from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import type { Tx } from '#/shared/outbox/commit'
import { olderReviewSql } from '#/shared/db/older-reviews'
import { inboxItems } from '#/shared/db/schema/inbox.schema'
import type {
  InboxRepository,
  InboxFilters,
  InboxSourceScope,
  Cursor,
  PaginatedResult,
} from '#/contexts/reputation/inbox/inbox-repository.port.server'
import type { ReviewSnippet } from '#/contexts/reputation/inbox/review-lookup.port.server'
import type { FeedbackSnippet } from '#/contexts/reputation/inbox/feedback-lookup.port.server'
import type { InboxItem, SourceType } from '#/contexts/reputation/domain/inbox-types'
import type {
  InboxItemId,
  FeedbackId,
  OrganizationId,
  PropertyId,
  ReviewId,
} from '#/shared/domain/ids'
import { reviewId, feedbackId, inboxItemId, propertyId } from '#/shared/domain/ids'
import { inboxItemFromRow } from '#/contexts/reputation/inbox/inbox-mapper.server'
import {
  findSuggestedRowLevels,
  inboxSourceIdMatchesAny,
  resolveAnalysisNarrowing,
  resolveContentNarrowing,
  type LookupPorts,
} from './inbox-list-narrowing.server'
import {
  feedbackItemDetail,
  reviewItemDetail,
} from '#/contexts/reputation/inbox/inbox-detail-mapper.server'
import { trace } from '#/shared/observability/trace'

/**
 * Source rows are actionable only while they carry a current Handling Cycle.
 * An item that never opened one (an orphan or a legacy projection) is
 * deliberately invisible. `findBySource` remains the raw repair/materialization
 * seam.
 */
const hasActiveHandlingAuthority = isNotNull(inboxItems.currentCycleNumber)

/** Only eligible live content can supply the words or rating shown in the list. */
function listContent(
  review: ReviewSnippet | undefined,
  feedback: FeedbackSnippet | undefined,
  unavailableReason: InboxItem['unavailableReason'],
) {
  const text = review?.text ?? feedback?.comment
  const rating = review?.rating ?? feedback?.ratingValue ?? null
  const snippet = typeof text === 'string' && text.trim().length > 0 ? text : null
  const contentAvailability: InboxItem['contentAvailability'] =
    snippet !== null ? 'text' : rating !== null ? 'rating_only' : 'unavailable'
  return {
    reviewSourceRevision: review?.sourceRevision ?? null,
    rating,
    snippet,
    contentAvailability,
    unavailableReason: unavailableReason ?? null,
    reviewerName: review?.reviewerName ?? null,
    reviewLanguageCode: review?.languageCode ?? null,
  }
}

/**
 * Count inbox items matching `conditions`, optionally narrowed to a property
 * set (single source for the count-with-optional-property-filter shape).
 */
async function countWhere(
  db: Database,
  orgId: OrganizationId,
  propertyIds: ReadonlyArray<PropertyId> | undefined,
  sourceScopes: ReadonlyArray<InboxSourceScope> | undefined,
  ...conditions: SQL[]
): Promise<number> {
  if (propertyIds?.length === 0 || sourceScopes?.length === 0) return 0
  const all: SQL[] = [eq(inboxItems.organizationId, orgId), ...conditions]
  if (propertyIds) {
    all.push(inArray(inboxItems.propertyId, [...propertyIds] as string[]))
  }
  const sourceScope = sourceScopeCondition(sourceScopes)
  if (sourceScope === null) return 0
  if (sourceScope) {
    all.push(sourceScope)
  }
  const result = await db
    .select({ count: sql<number>`count(*)` })
    .from(inboxItems)
    .where(and(hasActiveHandlingAuthority, ...all))
  return Number(result[0]?.count ?? 0)
}

/** Resolve every governed list/count predicate through the same path. */
async function resolveFilterConditions(
  ports: LookupPorts,
  orgId: OrganizationId,
  filters: InboxFilters,
): Promise<SQL[] | null> {
  const conditions = buildFilterConditions(filters, orgId)
  if (conditions === null) return null

  const contentNarrowing = await resolveContentNarrowing(ports, orgId, filters)
  if (contentNarrowing === null) return null
  conditions.push(...contentNarrowing)

  const analysisNarrowing = await resolveAnalysisNarrowing(ports, orgId, filters)
  if (analysisNarrowing === null) return null
  conditions.push(...analysisNarrowing)
  return conditions
}

export const createInboxRepository = (
  db: Database,
  ports: LookupPorts,
): InboxRepository => {
  const readItemRow = async (
    id: InboxItemId,
    orgId: OrganizationId,
  ): Promise<InboxItem | null> => {
    const rows = await db
      .select()
      .from(inboxItems)
      .where(
        and(
          hasActiveHandlingAuthority,
          eq(inboxItems.id, id),
          eq(inboxItems.organizationId, orgId),
        ),
      )
      .limit(1)
    return rows[0] ? inboxItemFromRow(rows[0]) : null
  }

  return {
    findById: async (id: InboxItemId, orgId: OrganizationId) => {
      return trace('inbox.findById', async () => {
        return readItemRow(id, orgId)
      })
    },

    findByIds: async (ids: ReadonlyArray<InboxItemId>, orgId: OrganizationId) => {
      return trace('inbox.findByIds', async () => {
        if (ids.length === 0) return []
        const rows = await db
          .select()
          .from(inboxItems)
          .where(
            and(
              hasActiveHandlingAuthority,
              eq(inboxItems.organizationId, orgId),
              inArray(inboxItems.id, [...ids] as string[]),
            ),
          )
        return rows.map(inboxItemFromRow)
      })
    },

    findBySource: async (
      sourceType: SourceType,
      sourceId: string,
      orgId: OrganizationId,
      tx?: Tx,
    ) => {
      return trace('inbox.findBySource', async () => {
        const rows = await (tx ?? db)
          .select()
          .from(inboxItems)
          .where(
            and(
              eq(inboxItems.sourceType, sourceType),
              eq(inboxItems.sourceId, sourceId),
              eq(inboxItems.organizationId, orgId),
            ),
          )
          .limit(1)
        return rows[0] ? inboxItemFromRow(rows[0]) : null
      })
    },

    findActiveReviewItemIds: async (
      orgId: OrganizationId,
      pid: PropertyId,
      reviewIds: ReadonlyArray<ReviewId>,
      openOnly = false,
    ) => {
      return trace('inbox.findActiveReviewItemIds', async () => {
        if (reviewIds.length === 0) return new Map<ReviewId, InboxItemId>()
        const rows = await db
          .select({ id: inboxItems.id, sourceId: inboxItems.sourceId })
          .from(inboxItems)
          .where(
            and(
              hasActiveHandlingAuthority,
              eq(inboxItems.organizationId, orgId),
              eq(inboxItems.propertyId, pid),
              eq(inboxItems.sourceType, 'review'),
              inboxSourceIdMatchesAny(reviewIds),
              openOnly ? eq(inboxItems.status, 'open') : undefined,
            ),
          )
        return new Map(rows.map((row) => [reviewId(row.sourceId), inboxItemId(row.id)]))
      })
    },

    findFilteredPaginated: async (
      filters: InboxFilters,
      orgId: OrganizationId,
      cursor?: Cursor,
      limit: number = 50,
    ) => {
      return trace('inbox.findFilteredPaginated', async () => {
        const conditions = await resolveFilterConditions(ports, orgId, filters)
        if (conditions === null)
          return {
            items: [],
            nextCursor: null,
            totalCount: cursor ? null : 0,
          } as PaginatedResult

        const pageConditions = [...conditions]
        const sort = filters.sort ?? 'newest'

        // Cursor-based pagination: sourceDate DESC, id DESC
        // The tuple comparison mirrors the selected ordering so page boundaries
        // remain stable even when several reviews share the same source date.
        if (cursor) {
          pageConditions.push(
            sort === 'newest'
              ? sql`(${inboxItems.sourceDate}, ${inboxItems.id}) < (${cursor.sourceDate}, ${cursor.id})`
              : sql`(${inboxItems.sourceDate}, ${inboxItems.id}) > (${cursor.sourceDate}, ${cursor.id})`,
          )
        }

        // Count and page use the same governed filter predicates. The count is
        // intentionally evaluated before the cursor predicate.
        // Only the first page carries the total: later pages skip the count.
        const [countRows, rows] = await Promise.all([
          cursor
            ? null
            : db
                .select({ count: sql<number>`count(*)` })
                .from(inboxItems)
                .where(and(...conditions)),
          db
            .select()
            .from(inboxItems)
            .where(and(...pageConditions))
            .orderBy(
              ...(sort === 'newest'
                ? [desc(inboxItems.sourceDate), desc(inboxItems.id)]
                : [asc(inboxItems.sourceDate), asc(inboxItems.id)]),
            )
            .limit(limit + 1),
        ])
        const totalCount = countRows ? Number(countRows[0]?.count ?? 0) : null

        const sliced = rows.slice(0, limit)

        // Enrich with live eligible review content + property names (batch)
        const reviewIdsToFetch = sliced
          .filter((r) => r.sourceType === 'review')
          .map((r) => r.sourceId)
        const feedbackIdsToFetch = sliced
          .filter((r) => r.sourceType === 'feedback')
          .map((r) => feedbackId(r.sourceId))

        const propertyIdsToFetch = [...new Set(sliced.map((r) => r.propertyId))]

        const [reviewSnippets, feedbackSnippets, propertyNames, suggestedLevels] =
          await Promise.all([
            batchReviewSnippets(ports, reviewIdsToFetch, orgId),
            batchFeedbackSnippets(ports, feedbackIdsToFetch, orgId),
            batchPropertyNames(ports, propertyIdsToFetch, orgId),
            findSuggestedRowLevels(ports, sliced, propertyIdsToFetch, orgId),
          ])
        const unavailableReasons = await batchUnavailableReasons(
          ports,
          reviewIdsToFetch.filter((id) => !reviewSnippets.has(id)),
          orgId,
        )

        const items = sliced.map((row) => {
          const item = inboxItemFromRow(row)
          const review =
            row.sourceType === 'review' ? reviewSnippets.get(row.sourceId) : undefined
          const feedback =
            row.sourceType === 'feedback' ? feedbackSnippets.get(row.sourceId) : undefined
          return {
            ...item,
            ...listContent(review, feedback, unavailableReasons.get(row.sourceId)),
            propertyName: propertyNames.get(row.propertyId) ?? null,
            // The AI suggestion the row shows (ADR 0071): `urgent` or `high`,
            // only for a review with no level a person set.
            attention: suggestedLevels.get(row.sourceId) ?? null,
          }
        })

        const hasNext = rows.length > limit
        const lastItem = items[items.length - 1]

        const nextCursor: Cursor | null =
          hasNext && lastItem
            ? { sourceDate: lastItem.sourceDate, id: lastItem.id }
            : null

        return { items, nextCursor, totalCount } as PaginatedResult
      })
    },

    countFiltered: async (filters: InboxFilters, orgId: OrganizationId) => {
      return trace('inbox.countFiltered', async () => {
        const conditions = await resolveFilterConditions(ports, orgId, filters)
        if (conditions === null) return 0
        const rows = await db
          .select({ count: sql<number>`count(*)` })
          .from(inboxItems)
          .where(and(...conditions))
        return Number(rows[0]?.count ?? 0)
      })
    },

    countFilteredByProperty: async (filters: InboxFilters, orgId: OrganizationId) => {
      return trace('inbox.countFilteredByProperty', async () => {
        const conditions = await resolveFilterConditions(ports, orgId, filters)
        if (conditions === null) return []
        const rows = await db
          .select({ propertyId: inboxItems.propertyId, count: sql<number>`count(*)` })
          .from(inboxItems)
          .where(and(...conditions))
          .groupBy(inboxItems.propertyId)
        return rows.map((row) => ({
          propertyId: propertyId(row.propertyId),
          count: Number(row.count),
        }))
      })
    },

    stampReplyMilestones: async (
      id: InboxItemId,
      orgId: OrganizationId,
      milestones: Readonly<{
        firstReplySubmittedAt?: Date
        firstReplyPublishedAt?: Date
      }>,
      now: Date,
    ) => {
      return trace('inbox.stampReplyMilestones', async () => {
        // No `status` key is constructible here — that is the whole point.
        // The first-reply time only moves earlier; a submit-only stamp that
        // would not change it writes nothing and leaves commandRevision alone.
        const { firstReplySubmittedAt: submittedAt, ...rest } = milestones
        const conditions: SQL[] = [
          eq(inboxItems.id, id),
          eq(inboxItems.organizationId, orgId),
        ]
        if (submittedAt && !rest.firstReplyPublishedAt) {
          conditions.push(
            sql`(${inboxItems.firstReplySubmittedAt} IS NULL OR ${inboxItems.firstReplySubmittedAt} > ${submittedAt})`,
          )
        }
        const result = await db
          .update(inboxItems)
          .set({
            ...rest,
            ...(submittedAt
              ? {
                  firstReplySubmittedAt: sql`LEAST(${inboxItems.firstReplySubmittedAt}, ${submittedAt})`,
                }
              : {}),
            commandRevision: sql<number>`${inboxItems.commandRevision} + 1`,
            updatedAt: now,
          })
          .where(and(...conditions))
          .returning()
        return result[0] ? inboxItemFromRow(result[0]) : null
      })
    },

    countOpenSince: async (
      orgId: OrganizationId,
      since: Date | null,
      propertyIds?: ReadonlyArray<PropertyId>,
      sourceScopes?: ReadonlyArray<InboxSourceScope>,
    ) => {
      return trace('inbox.countOpenSince', async () => {
        const conditions: SQL[] = [
          eq(inboxItems.status, 'open'),
          not(olderReviewSql('inbox_items')),
        ]
        if (since) conditions.push(gte(inboxItems.createdAt, since))
        return countWhere(db, orgId, propertyIds, sourceScopes, ...conditions)
      })
    },

    scanReviewItems: async (
      orgId: OrganizationId,
      opts: Readonly<{ propertyId?: PropertyId; cursor?: InboxItemId; limit: number }>,
    ) => {
      return trace('inbox.scanReviewItems', async () => {
        const conditions: SQL[] = [
          eq(inboxItems.organizationId, orgId),
          eq(inboxItems.sourceType, 'review'),
        ]
        if (opts.propertyId) conditions.push(eq(inboxItems.propertyId, opts.propertyId))
        if (opts.cursor) conditions.push(gt(inboxItems.id, opts.cursor))
        const rows = await db
          .select()
          .from(inboxItems)
          .where(and(...conditions))
          .orderBy(inboxItems.id)
          .limit(opts.limit)
        return rows.map(inboxItemFromRow)
      })
    },

    findDetailById: async (
      id: InboxItemId,
      orgId: OrganizationId,
      loaded?: InboxItem,
    ) => {
      return trace('inbox.findDetailById', async () => {
        const item = loaded ?? (await readItemRow(id, orgId))
        if (!item) return null

        // Enrich with property name via lookup port
        const propertyName = await ports.propertyLookup.getPropertyNameById(
          propertyId(item.propertyId),
          orgId,
        )

        if (item.sourceType === 'review') {
          // Content comes only from the eligibility-enforcing lookup
          // (`reviewItemDetail`): expired/missing yields a typed status.
          const result = await ports.reviewLookup.getReviewSnippetById(
            reviewId(item.sourceId),
            orgId,
          )
          return reviewItemDetail({ ...item, propertyName }, result)
        }

        // sourceType === 'feedback'
        const snippet = await ports.feedbackLookup.getFeedbackSnippetById(
          feedbackId(item.sourceId),
          orgId,
        )
        return feedbackItemDetail({ ...item, propertyName }, snippet)
      })
    },
  }
}

function propertyFilterCondition(filters: InboxFilters): SQL | null | undefined {
  if (filters.propertyIds?.length === 0) return null
  if (filters.propertyId) return eq(inboxItems.propertyId, filters.propertyId)
  if (filters.propertyIds) {
    return inArray(inboxItems.propertyId, [...filters.propertyIds] as string[])
  }
  return undefined
}

function statusFilterCondition(filters: InboxFilters): SQL | undefined {
  if (!filters.status) return undefined
  return typeof filters.status === 'string'
    ? eq(inboxItems.status, filters.status)
    : inArray(inboxItems.status, [...filters.status])
}

function escalationFilterConditions(filters: InboxFilters): SQL[] {
  if (filters.isEscalated === undefined) return []
  const conditions = [eq(inboxItems.isEscalated, filters.isEscalated)]
  if (filters.isEscalated) conditions.push(isNull(inboxItems.escalationResolvedAt))
  return conditions
}

function replyStageFilterConditions(filters: InboxFilters): SQL[] | null {
  if (!filters.replyStage) return []
  const conditions = [eq(inboxItems.sourceType, 'review')]
  if (filters.replyStage.match === 'include') {
    if (filters.replyStage.reviewIds.length === 0) return null
    conditions.push(inboxSourceIdMatchesAny(filters.replyStage.reviewIds))
  } else if (filters.replyStage.reviewIds.length > 0) {
    conditions.push(not(inboxSourceIdMatchesAny(filters.replyStage.reviewIds)))
  }
  return conditions
}

function olderReviewsCondition(filters: InboxFilters): SQL | undefined {
  if (!filters.olderReviews) return undefined
  const isOlder = olderReviewSql('inbox_items')
  return filters.olderReviews === 'only' ? isOlder : not(isOlder)
}

/** Builds the WHERE conditions for the inbox list query. Returns `null` when
 *  the filter is provably empty (an empty propertyIds list matches no rows). */
const buildFilterConditions = (
  filters: InboxFilters,
  orgId: OrganizationId,
): SQL[] | null => {
  const conditions: SQL[] = [
    eq(inboxItems.organizationId, orgId),
    hasActiveHandlingAuthority,
  ]

  const propertyCondition = propertyFilterCondition(filters)
  if (propertyCondition === null) return null
  if (propertyCondition) conditions.push(propertyCondition)

  const sourceScope = sourceScopeCondition(filters.sourceScopes)
  if (sourceScope === null) return null
  if (sourceScope) conditions.push(sourceScope)

  const statusCondition = statusFilterCondition(filters)
  if (statusCondition) conditions.push(statusCondition)
  conditions.push(...escalationFilterConditions(filters))

  // Simple equality / range filters
  if (filters.sourceType) conditions.push(eq(inboxItems.sourceType, filters.sourceType))
  if (filters.assignedTo) conditions.push(eq(inboxItems.assignedTo, filters.assignedTo))
  if (filters.matchingReviewIds !== undefined) {
    conditions.push(
      eq(inboxItems.sourceType, 'review'),
      inboxSourceIdMatchesAny(filters.matchingReviewIds),
    )
  }
  const replyStageConditions = replyStageFilterConditions(filters)
  if (replyStageConditions === null) return null
  conditions.push(...replyStageConditions)
  const olderCondition = olderReviewsCondition(filters)
  if (olderCondition) conditions.push(olderCondition)
  if (filters.platform) conditions.push(eq(inboxItems.platform, filters.platform))
  // Rating range and free-text search are applied via
  // reviewLookup.findEligibleReviewIds at the call site — never against
  // denormalized copies.
  if (filters.sourceDateFrom)
    conditions.push(gte(inboxItems.sourceDate, filters.sourceDateFrom))
  if (filters.sourceDateTo)
    conditions.push(lte(inboxItems.sourceDate, filters.sourceDateTo))

  return conditions
}

/** Build the OR-of-source/property authorization predicate. */
const sourceScopeCondition = (
  sourceScopes: ReadonlyArray<InboxSourceScope> | undefined,
): SQL | null | undefined => {
  if (sourceScopes === undefined) return undefined
  const predicates = sourceScopes.flatMap((scope) => {
    if (scope.propertyIds?.length === 0) return []
    const source = eq(inboxItems.sourceType, scope.sourceType)
    return scope.propertyIds === undefined
      ? [source]
      : [and(source, inArray(inboxItems.propertyId, [...scope.propertyIds] as string[]))!]
  })
  if (predicates.length === 0) return null
  return predicates.length === 1 ? predicates[0] : or(...predicates)
}

// ── Batch helpers ──────────────────────────────────────────────────

async function batchReviewSnippets(
  ports: LookupPorts,
  sourceIds: string[],
  orgId: OrganizationId,
): Promise<ReadonlyMap<string, ReviewSnippet>> {
  if (sourceIds.length === 0) return new Map<string, ReviewSnippet>()
  return ports.reviewLookup.getReviewSnippetsByIds(sourceIds.map(reviewId), orgId)
}

async function batchUnavailableReasons(
  ports: LookupPorts,
  sourceIds: string[],
  orgId: OrganizationId,
): ReturnType<LookupPorts['reviewLookup']['findUnavailableReasons']> {
  if (sourceIds.length === 0) return new Map()
  return ports.reviewLookup.findUnavailableReasons(sourceIds.map(reviewId), orgId)
}

async function batchFeedbackSnippets(
  ports: LookupPorts,
  sourceIds: ReadonlyArray<FeedbackId>,
  orgId: OrganizationId,
): Promise<ReadonlyMap<string, FeedbackSnippet>> {
  if (sourceIds.length === 0) return new Map<string, FeedbackSnippet>()
  return ports.feedbackLookup.getFeedbackSnippetsByIds(sourceIds, orgId)
}

async function batchPropertyNames(
  ports: LookupPorts,
  propertyIds: string[],
  orgId: OrganizationId,
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>()
  if (propertyIds.length === 0) return map
  const names = await ports.propertyLookup.getPropertyNamesByIds(
    propertyIds.map(propertyId),
    orgId,
  )
  for (const [id, name] of names) {
    map.set(id, name)
  }
  return map
}
