import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'

/** These replacements need the prior compatible reader release on both surfaces. */
export async function installReplyDeliveryTriggers(
  tx: Pick<Database, 'execute'>,
): Promise<void> {
  const body = readFileSync('src/shared/db/testing/reply-delivery-triggers.sql', 'utf8')
  for (const statement of body.split('--> statement-breakpoint')) {
    await tx.execute(sql.raw(statement))
  }
}
