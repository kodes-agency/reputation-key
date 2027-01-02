import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  aliasedResponseTargetKey,
  notExcludedFromResponseTargetReporting,
} from '#/shared/db/inbox-response-target-exclusions'
import { olderReviewSql } from '#/shared/db/older-reviews'
import {
  inboxItems,
  inboxHandlingCycleResponseTargets,
} from '#/shared/db/schema/inbox.schema'
import { inboxItemId, propertyId, type PropertyId } from '#/shared/domain/ids'
import { trace } from '#/shared/observability/trace'
import type {
  GoogleReviewTargetAnalytics,
  GoogleReviewTargetCounts,
  PrivateFeedbackTargetAnalytics,
  ResponseTargetStore,
  ResponseTargetWindow,
} from '#/contexts/reputation/response-targets/store.port.server'

type AnalyticsStore = Pick<
  ResponseTargetStore,
  | 'getPrivateFeedbackAnalytics'
  | 'getGoogleReviewAnalytics'
  | 'getGoogleReviewTargetCountsByProperty'
>

/** Every target with its Inbox item and cycle, as `target`, `item` and `cycle`. */
const targetCycles = sql`FROM ${inboxHandlingCycleResponseTargets} target
  INNER JOIN ${inboxItems} item
    ON item.id = target.inbox_item_id
  INNER JOIN inbox_handling_cycles cycle
    ON cycle.inbox_item_id = target.inbox_item_id
   AND cycle.cycle_number = target.cycle_number`

/**
 * Restricts a target query to cycles that started in the window; none means all.
 * `start_at` is a range filter inside the (organization, property, kind) part of
 * the property/result index (its `result` column sits between them and has no
 * predicate here), not a seek bound; that is cheap at one Property's cycle count.
 */
const targetWindowFilter = (window: ResponseTargetWindow | undefined) =>
  window === undefined
    ? sql``
    : sql`AND target.start_at >= ${window.from} AND target.start_at < ${window.to}`

/** Restricts a target query to the given Properties; null means every Property. */
const targetPropertyFilter = (propertyIds: readonly PropertyId[] | null) =>
  propertyIds === null
    ? sql``
    : sql`AND target.property_id IN (${sql.join(
        propertyIds.map((id) => sql`${id}`),
        sql`, `,
      )})`

/**
 * The reply target on the newest measured cycle in scope. Read only when a
 * window is asked for (the Ratings page); the fleet and overview readers skip
 * the aggregate. Ties on the start break by item and cycle, and a cancelled
 * cycle is never the newest.
 */
const latestTargetMinutesColumn = (window: ResponseTargetWindow | undefined) =>
  window === undefined
    ? sql`NULL::integer AS latest_target_minutes`
    : sql`(array_agg(target.duration_minutes
            ORDER BY target.start_at DESC, target.inbox_item_id, target.cycle_number)
            FILTER (
              WHERE target.performance_eligibility = 'measured'
                AND target.result IS DISTINCT FROM 'cancelled'
            ))[1]::integer AS latest_target_minutes`

const NO_GOOGLE_REVIEW_TARGETS: GoogleReviewTargetAnalytics = {
  targetKind: 'google_review_response',
  measuredCycleCount: 0,
  activeCount: 0,
  currentOverdueCount: 0,
  respondedOnTimeCount: 0,
  respondedLateCount: 0,
  reopenCount: 0,
  historicalOnboardingExcludedCount: 0,
  legacyUnknownExcludedCount: 0,
  averageTimeToResponseMinutes: null,
  latestTargetMinutes: null,
}

/**
 * The counting readers of the Response Target tables: the two analytics and the
 * per-Property overdue figures. A Google review cycle with a row in
 * `inbox_response_target_exclusions` is left out of every Google figure (it
 * stays a row in the table, and its target still closes with the cycle).
 * Split out of store.server.ts for the file-length ratchet.
 */
export const createResponseTargetAnalyticsStore = (db: Database): AnalyticsStore => ({
  getPrivateFeedbackAnalytics: async ({ organizationId: orgId, propertyIds, now }) =>
    trace('inbox.responseTarget.getPrivateFeedbackAnalytics', async () => {
      if (propertyIds !== null && propertyIds.length === 0) {
        return {
          targetKind: 'private_feedback_handling',
          measuredCycleCount: 0,
          activeCount: 0,
          currentOverdueCount: 0,
          handledOnTimeCount: 0,
          handledLateCount: 0,
          reopenCount: 0,
          averageTimeToFirstHandlingMinutes: null,
        }
      }
      const propertyFilter = targetPropertyFilter(propertyIds)
      const rows = await db.execute<{
        measured_cycle_count: number
        active_count: number
        current_overdue_count: number
        handled_on_time_count: number
        handled_late_count: number
        reopen_count: number
        average_time_to_first_handling_minutes: number | null
      }>(sql`
        SELECT
          count(*) FILTER (WHERE target.result IS DISTINCT FROM 'cancelled')::integer AS measured_cycle_count,
          count(*) FILTER (
            WHERE target.completion_at IS NULL
              AND item.current_cycle_number = target.cycle_number
              AND item.status = 'open'
          )::integer AS active_count,
          count(*) FILTER (
            WHERE target.completion_at IS NULL
              AND item.current_cycle_number = target.cycle_number
              AND item.status = 'open'
              AND target.due_at <= ${now}
          )::integer AS current_overdue_count,
          count(*) FILTER (WHERE target.result = 'on_time')::integer AS handled_on_time_count,
          count(*) FILTER (WHERE target.result = 'late')::integer AS handled_late_count,
          count(*) FILTER (
            WHERE cycle.opened_reason = 'manual_reopen'
              AND target.result IS DISTINCT FROM 'cancelled'
          )::integer AS reopen_count,
          avg(
            extract(epoch FROM (target.completion_at - target.start_at)) / 60
          ) FILTER (WHERE target.result IN ('on_time', 'late'))::real
            AS average_time_to_first_handling_minutes
        ${targetCycles}
        WHERE target.organization_id = ${orgId}
          AND target.target_kind = 'private_feedback_handling'
          AND target.performance_eligibility = 'measured'
          ${propertyFilter}
      `)
      const row = rows.rows[0]
      return {
        targetKind: 'private_feedback_handling',
        measuredCycleCount: row?.measured_cycle_count ?? 0,
        activeCount: row?.active_count ?? 0,
        currentOverdueCount: row?.current_overdue_count ?? 0,
        handledOnTimeCount: row?.handled_on_time_count ?? 0,
        handledLateCount: row?.handled_late_count ?? 0,
        reopenCount: row?.reopen_count ?? 0,
        averageTimeToFirstHandlingMinutes:
          row?.average_time_to_first_handling_minutes ?? null,
      } satisfies PrivateFeedbackTargetAnalytics
    }),

  getGoogleReviewAnalytics: async ({ organizationId: orgId, propertyIds, now, window }) =>
    trace('inbox.responseTarget.getGoogleReviewAnalytics', async () => {
      if (propertyIds !== null && propertyIds.length === 0) {
        return NO_GOOGLE_REVIEW_TARGETS
      }
      const propertyFilter = targetPropertyFilter(propertyIds)
      const rows = await db.execute<{
        measured_cycle_count: number
        active_count: number
        current_overdue_count: number
        responded_on_time_count: number
        responded_late_count: number
        reopen_count: number
        historical_onboarding_excluded_count: number
        legacy_unknown_excluded_count: number
        average_time_to_response_minutes: number | null
        latest_target_minutes: number | null
      }>(sql`
        SELECT
          count(*) FILTER (
            WHERE target.performance_eligibility = 'measured'
              AND target.result IS DISTINCT FROM 'cancelled'
          )::integer AS measured_cycle_count,
          count(*) FILTER (
            WHERE target.performance_eligibility = 'measured'
              AND target.completion_at IS NULL
              AND item.current_cycle_number = target.cycle_number
              AND item.status = 'open'
          )::integer AS active_count,
          count(*) FILTER (
            WHERE target.performance_eligibility = 'measured'
              AND target.completion_at IS NULL
              AND item.current_cycle_number = target.cycle_number
              AND item.status = 'open'
              AND target.due_at <= ${now}
          )::integer AS current_overdue_count,
          count(*) FILTER (WHERE target.result = 'on_time')::integer
            AS responded_on_time_count,
          count(*) FILTER (WHERE target.result = 'late')::integer
            AS responded_late_count,
          count(*) FILTER (
            WHERE target.performance_eligibility = 'measured'
              AND target.result IS DISTINCT FROM 'cancelled'
              AND cycle.opened_reason IN ('manual_reopen', 'provider_reply_deleted')
          )::integer AS reopen_count,
          count(*) FILTER (
            WHERE target.performance_eligibility = 'historical_onboarding'
          )::integer AS historical_onboarding_excluded_count,
          count(*) FILTER (
            WHERE target.performance_eligibility = 'legacy_unknown'
          )::integer AS legacy_unknown_excluded_count,
          avg(
            extract(epoch FROM (target.completion_at - target.start_at)) / 60
          ) FILTER (WHERE target.result IN ('on_time', 'late'))::real
            AS average_time_to_response_minutes,
          ${latestTargetMinutesColumn(window)}
        ${targetCycles}
        WHERE target.organization_id = ${orgId}
          AND target.target_kind = 'google_review_response'
          AND ${notExcludedFromResponseTargetReporting(aliasedResponseTargetKey('target'))}
          ${propertyFilter}
          ${targetWindowFilter(window)}
      `)
      // An aggregate without GROUP BY always yields its one row.
      const row = rows.rows[0]
      if (!row) return NO_GOOGLE_REVIEW_TARGETS
      return {
        targetKind: 'google_review_response',
        measuredCycleCount: row.measured_cycle_count,
        activeCount: row.active_count,
        currentOverdueCount: row.current_overdue_count,
        respondedOnTimeCount: row.responded_on_time_count,
        respondedLateCount: row.responded_late_count,
        reopenCount: row.reopen_count,
        historicalOnboardingExcludedCount: row.historical_onboarding_excluded_count,
        legacyUnknownExcludedCount: row.legacy_unknown_excluded_count,
        averageTimeToResponseMinutes: row.average_time_to_response_minutes,
        latestTargetMinutes: row.latest_target_minutes,
      } satisfies GoogleReviewTargetAnalytics
    }),

  getGoogleReviewTargetCountsByProperty: async ({
    organizationId: orgId,
    propertyIds,
    now,
  }) =>
    trace('inbox.responseTarget.getGoogleReviewTargetCountsByProperty', async () => {
      const counts = new Map<PropertyId, GoogleReviewTargetCounts>()
      for (const id of propertyIds) {
        counts.set(id, { activeCount: 0, overdueCount: 0, oldestOverdueItemId: null })
      }
      if (propertyIds.length === 0) return counts

      const active = sql`target.completion_at IS NULL
              AND item.current_cycle_number = target.cycle_number
              AND item.status = 'open'`
      const overdue = sql`${active}
              AND target.due_at <= ${now}`
      const rows = await db.execute<{
        property_id: string
        active_count: number
        overdue_count: number
        oldest_overdue_item_id: string | null
      }>(sql`
        SELECT
          target.property_id,
          count(*) FILTER (WHERE ${active})::integer AS active_count,
          count(*) FILTER (WHERE ${overdue})::integer AS overdue_count,
          (array_agg(item.id ORDER BY target.due_at, item.id)
            FILTER (WHERE ${overdue}))[1] AS oldest_overdue_item_id
        ${targetCycles}
        WHERE target.organization_id = ${orgId}
          AND target.target_kind = 'google_review_response'
          AND target.performance_eligibility = 'measured'
          AND ${notExcludedFromResponseTargetReporting(aliasedResponseTargetKey('target'))}
          AND NOT ${olderReviewSql('item')}
          AND target.property_id = ANY(${sql.param(propertyIds)}::uuid[])
        GROUP BY target.property_id
      `)

      for (const row of rows.rows) {
        counts.set(propertyId(row.property_id), {
          activeCount: row.active_count,
          overdueCount: row.overdue_count,
          oldestOverdueItemId:
            row.oldest_overdue_item_id === null
              ? null
              : inboxItemId(row.oldest_overdue_item_id),
        })
      }
      return counts
    }),
})
