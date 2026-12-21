// A Reply's expiring wording choice, for the Review rights store. The choice
// can name wording that only matches one star rating, so it lives no longer
// than the review it was made for and never leaves in an export.
//
// An access export lists each live selection under its Property: which reply,
// how it was chosen and until when. The choice itself, the selection ID and
// the input version stay out: one could reveal the rating after the selection
// has expired, the others could be used to act on it again. An expired
// selection is never exported, even while cleanup has not yet removed it.
// Closure removes every selection of the scope, expired or not.

import { sql } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import {
  affected,
  scopedRows,
  utc,
  type RightsRow,
  type RightsScope,
} from './rights-primitives'

export const REPLY_SELECTION_RIGHTS_TABLE = 'reply_local_selections'

/** What the Review export withholds for reply selections and library use. */
export const REPLY_SELECTION_EXCLUDED_RECORD_CLASSES = Object.freeze([
  {
    recordClass: 'reply_local_selection_choice',
    reasonCode: 'reversible_rating_material',
  },
  {
    recordClass: 'legacy_reply_library_links',
    reasonCode: 'reversible_rating_material',
  },
] as const)

export type ReplySelectionExport = Readonly<{ replyLocalSelections: RightsRow[] }>

/** One Organization's live reply selections, each under its Property. */
export async function readReplySelectionExport(
  tx: Tx,
  organizationId: string,
): Promise<ReplySelectionExport> {
  const result = await tx.execute(sql`
    SELECT selection.property_id, selection.review_id, selection.reply_id,
      selection.route, ${utc('selection.expires_at')}
    FROM reply_local_selections AS selection
    JOIN replies AS reply
      ON reply.organization_id = selection.organization_id
     AND reply.review_id = selection.review_id
     AND reply.id = selection.reply_id
    WHERE selection.organization_id = ${organizationId}
      AND reply.source = 'internal'
      AND selection.expires_at > transaction_timestamp()
    ORDER BY selection.property_id, selection.review_id, selection.reply_id`)
  return { replyLocalSelections: result.rows as RightsRow[] }
}

/** Deletes the scope's reply selections and returns the number of rows removed. */
export async function purgeReplySelections(tx: Tx, scope: RightsScope): Promise<number> {
  return affected(tx, sql`DELETE FROM reply_local_selections WHERE ${scopedRows(scope)}`)
}
