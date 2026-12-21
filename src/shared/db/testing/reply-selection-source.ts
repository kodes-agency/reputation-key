import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { journalConcurrentIndex } from '../journal-concurrent-index'

const INDEX_FILE = 'src/shared/db/testing/reply-selection-source-index.sql'
const CHECKPOINT_FILE = 'src/shared/db/testing/reply-selection-source.sql'
const SCOPE_INDEX = 'reply_input_version_scope_unique'

/**
 * Pending protected release, after the rotation and delivery fixtures. Builds
 * the reviewed concurrent index body in its transactional form, since a held
 * rollback transaction cannot run CONCURRENTLY, then the protected checkpoint.
 */
export async function installReplySelectionSource(
  tx: Pick<Database, 'execute'>,
): Promise<void> {
  const index = journalConcurrentIndex(readFileSync(INDEX_FILE, 'utf8'))
  if (!index || index.name !== SCOPE_INDEX || !index.unique || index.hasPredicate) {
    throw new Error('The selection source index must be one unique, unpredicated build')
  }
  const columns = index.columns.map((column) => `"${column}"`).join(', ')
  await tx.execute(
    sql.raw(`CREATE UNIQUE INDEX "${index.name}" ON "${index.table}" (${columns})`),
  )
  const checkpoint = readFileSync(CHECKPOINT_FILE, 'utf8')
  for (const statement of checkpoint.split('--> statement-breakpoint')) {
    await tx.execute(sql.raw(statement))
  }
}
