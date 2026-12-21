import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'

/** Pending protected release. Exercise the exact SQL in a rollback transaction. */
export async function installReplyInputTrigger(
  tx: Pick<Database, 'execute'>,
): Promise<void> {
  const definition = readFileSync(
    'src/shared/db/testing/rotate-reply-input-version.sql',
    'utf8',
  )
  for (const statement of definition.split('--> statement-breakpoint')) {
    await tx.execute(sql.raw(statement))
  }
}
