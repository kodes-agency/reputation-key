// Count queries for Dashboard-owned property attention reasons.
// Inbox supplies overdue Google response-target counts at the use-case boundary;
// this adapter owns only current Inbox work, escalations and Goal pace. Goal pace
// is the live month to date of the Property's running count goals held to
// `goalsBehindPaceByProperty`.

import type { Database } from '#/shared/db'
import { olderReviewSql } from '#/shared/db/older-reviews'
import { inboxItems } from '#/shared/db/schema'
import { sql } from 'drizzle-orm'
import { trace } from '#/shared/observability/trace'
import type { AttentionSignalsPort } from './attention-signals.port.server'
import type { Clock } from '#/shared/domain/clock'
import { goalsBehindPaceByProperty } from '../domain/goal-pace'
import { readRunningCountMonths } from './goal-running-months.server'
import {
  DASHBOARD_READ_BUDGET_MS,
  inboxScopeWhere,
  withStatementTimeout,
} from './read-facade.server'

export const createAttentionSignalsAdapter = (
  db: Database,
  clock: Clock,
): AttentionSignalsPort => ({
  async getAttentionCounts(organizationId, propertyId) {
    return trace('dashboard.attention.counts', async () => {
      // One clock read, and both reads in one transaction, keep the overlapping
      // reasons together while preserving the injected-time rule (ADR 0017).
      const now = clock()
      const { result, goalMonths } = await withStatementTimeout(
        db,
        DASHBOARD_READ_BUDGET_MS,
        async (tx) => ({
          result: await tx.execute(sql`
            WITH inbox_work AS MATERIALIZED (
              SELECT ${inboxItems.status} AS status,
                ${inboxItems.sourceType} AS source_type,
                ${inboxItems.isEscalated} AS is_escalated,
                ${inboxItems.escalationResolvedAt} AS escalation_resolved_at
              FROM ${inboxItems}
              WHERE ${inboxScopeWhere(organizationId, propertyId)}
                AND (
                  ${inboxItems.status} = 'open'
                  OR (
                    ${inboxItems.isEscalated} = true
                    AND ${inboxItems.escalationResolvedAt} IS NULL
                  )
                )
                AND NOT ${olderReviewSql('inbox_items')}
            )
            SELECT
              (SELECT count(*) FROM inbox_work WHERE status = 'open')
                AS items_to_triage,
              (SELECT count(*) FROM inbox_work WHERE status = 'open' AND source_type = 'feedback')
                AS private_feedback,
              (SELECT count(*) FROM inbox_work
                WHERE status = 'open'
                  AND is_escalated = true AND escalation_resolved_at IS NULL)
                AS escalated,
              (SELECT count(*) FROM inbox_work
                WHERE status <> 'open'
                  AND is_escalated = true AND escalation_resolved_at IS NULL)
                AS closed_escalated
          `),
          goalMonths: await readRunningCountMonths(tx, {
            organizationId,
            properties: sql`results.property_id = ${propertyId}`,
            now,
          }),
        }),
      )
      const row = result.rows[0] as
        | {
            items_to_triage?: string | number
            private_feedback?: string | number
            escalated?: string | number
            closed_escalated?: string | number
          }
        | undefined
      return {
        // The use-case boundary replaces this neutral value from Inbox's target read.
        overdue: 0,
        privateFeedback: Number(row?.private_feedback ?? 0),
        itemsToTriage: Number(row?.items_to_triage ?? 0),
        escalated: Number(row?.escalated ?? 0),
        closedEscalated: Number(row?.closed_escalated ?? 0),
        goalsBehindPace: goalsBehindPaceByProperty(goalMonths, now).get(propertyId) ?? 0,
      }
    })
  },
})
