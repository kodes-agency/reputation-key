// A Property's reply settings, for the Review rights store. They are the
// choices saved for each review case, language and topic, the confirmed contact
// and signer details those choices name, and the order in which the reply
// library rotates its options. They belong to the Property and leave with the
// rest of its reply library.
//
// The export holds only what an admin saved or confirmed. Rotation is exported
// as the Property's current order. It names no review, reply or guest.

import { sql, type SQL } from 'drizzle-orm'
import type { Tx } from '#/shared/outbox/commit'
import {
  affected,
  scopedRows,
  utc,
  type RightsRow,
  type RightsScope,
} from './rights-primitives'

/**
 * In deletion order. A scenario choice names a detail, so choices go first.
 * Each table has `organization_id` and `property_id`.
 */
export const REPLY_VOICE_RIGHTS_TABLES = Object.freeze([
  'reply_scenario_voices',
  'reply_voice_details',
  'reply_library_rotation',
] as const)

export type ReplyVoiceExport = Readonly<{
  replyScenarioVoices: RightsRow[]
  replyVoiceDetails: RightsRow[]
  replyLibraryRotation: RightsRow[]
}>

/** One Organization's reply settings, each row under its Property. */
export async function readReplyVoiceExport(
  tx: Tx,
  organizationId: string,
): Promise<ReplyVoiceExport> {
  const rows = async (query: SQL) => (await tx.execute(query)).rows as RightsRow[]
  return {
    replyScenarioVoices: await rows(sql`
      SELECT organization_id, property_id, scenario, language, topic,
        settings::text AS settings, contact_id, signer_id
      FROM reply_scenario_voices
      WHERE organization_id = ${organizationId}
      ORDER BY property_id, scenario, language, topic`),
    replyVoiceDetails: await rows(sql`
      SELECT organization_id, property_id, id, kind, label, forms::text AS forms,
        revision, confirmed_by, ${utc('confirmed_at')}
      FROM reply_voice_details
      WHERE organization_id = ${organizationId}
      ORDER BY property_id, id`),
    replyLibraryRotation: await rows(sql`
      SELECT organization_id, property_id, set_key,
        array_to_json(ordered_keys)::text AS ordered_keys
      FROM reply_library_rotation
      WHERE organization_id = ${organizationId}
      ORDER BY property_id, set_key`),
  }
}

/** Deletes the scope's reply settings and returns the number of rows removed. */
export async function purgeReplyVoices(tx: Tx, scope: RightsScope): Promise<number> {
  let deleted = 0
  for (const table of REPLY_VOICE_RIGHTS_TABLES) {
    deleted += await affected(
      tx,
      sql`DELETE FROM ${sql.identifier(table)} WHERE ${scopedRows(scope)}`,
    )
  }
  return deleted
}
