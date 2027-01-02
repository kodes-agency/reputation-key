// Older reviews (ADR 0057, amended 2027-01-02): the one definition of "this open
// Review is from before the day its Property's Inbox starts, and nobody took it
// up as work". Every list and number that leaves these Reviews out, or shows only
// them, adds this predicate to its own statement, so none can drift from another.
//
// It is read, never stored: nothing is written to an item, and no clock is
// involved, so no Review becomes older by waiting. The level AI suggests is not
// part of it. Private feedback is never older, and neither is a later Handling
// Cycle: a customer's edit, a reply gone from Google or a reopening is new work.
// The one later cycle that is no new work is a second one that Google opened by
// sending the same Review in another form: nobody edited it, and the exclusion
// ledger says so (migration 0069).

import { sql, type SQL } from 'drizzle-orm'
import { excludedFromResponseTargetReporting } from './inbox-response-target-exclusions'
import { properties } from './schema/property.schema'

/**
 * True or false for every Inbox item, never null, so it can be negated.
 *
 * Every condition is inside the EXISTS, so that `NOT` in front of it is a plain
 * NOT EXISTS, which PostgreSQL joins once instead of looking a Property up per
 * item. That holds only for a condition of its own in WHERE: a list or a count
 * never puts it inside an OR, a CASE or a FILTER.
 *
 * `alias` names `inbox_items` as the caller's statement does. The item's columns
 * are always written with it: drizzle leaves column names unqualified in a
 * single-table select, and inside the EXISTS an unqualified `organization_id`
 * would bind to the Property and compare it with itself. The Property's id is
 * compared as text, because an item may still hold a key that is no UUID.
 */
export function olderReviewSql(alias: 'inbox_items' | 'item'): SQL<boolean> {
  const item = (column: string) => sql.raw(`${alias}.${column}`)
  const openedByRestatement = excludedFromResponseTargetReporting({
    inboxItemId: item('id'),
    cycleNumber: item('current_cycle_number'),
    organizationId: item('organization_id'),
  })
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${properties} AS property
    WHERE property.id::text = ${item('property_id')}
      AND property.organization_id = ${item('organization_id')}
      AND ${item('source_date')} < property.inbox_starts_at
      AND ${item('source_type')} = 'review'
      AND ${item('status')} = 'open'
      AND (
        ${item('current_cycle_number')} = 1
        OR (${item('current_cycle_number')} = 2 AND ${openedByRestatement})
      )
      AND NOT (${item('is_escalated')} AND ${item('escalation_resolved_at')} IS NULL)
      AND ${item('manager_priority')} IS DISTINCT FROM 'urgent'
  )`
}
