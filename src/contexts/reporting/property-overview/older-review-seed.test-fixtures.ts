// Test-only: what an import leaves behind at a Property whose Inbox starts later.
// It serves the cases whose name begins with "Older rule:" and goes with them.

import type { ClientBase } from 'pg'

/**
 * Two open Reviews in their first Handling Cycle, both from the day before the
 * Inbox starts: one nobody took up and one a manager escalated.
 */
export async function seedReviewsFromBeforeTheInbox(
  client: Pick<ClientBase, 'query'>,
  input: Readonly<{ organizationId: string; propertyId: string; inboxStartsAt: Date }>,
): Promise<void> {
  await client.query('UPDATE properties SET inbox_starts_at = $2 WHERE id = $1', [
    input.propertyId,
    input.inboxStartsAt,
  ])
  await client.query(
    `INSERT INTO inbox_items (
       organization_id, property_id, source_type, source_id, status, source_date,
       is_escalated, escalated_at,
       current_cycle_number, current_source_revision, state_revision
     )
     SELECT $1, $2, 'review', gen_random_uuid(), 'open',
            $3::timestamptz - interval '1 day',
            escalated, CASE WHEN escalated THEN $3::timestamptz END, 1, 1, 1
     FROM unnest(ARRAY[false, true]) AS escalated`,
    [input.organizationId, input.propertyId, input.inboxStartsAt],
  )
}
