import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'

/**
 * The three unique indexes that make one reply-stage request one chargeable
 * root. Migrations 0177–0179 build them concurrently before activation.
 * Predicates are as `pg_get_expr` deparses them.
 */
const REPLY_STAGE_INDEXES: readonly Readonly<{
  name: string
  columns: readonly string[]
  predicate: string
}>[] = [
  {
    name: 'ai_draft_stage_unique',
    columns: ['organization_id', 'actor_user_id', 'draft_request_key', 'draft_stage'],
    predicate: '(draft_stage IS NOT NULL)',
  },
  {
    name: 'ai_draft_first_unique',
    columns: ['organization_id', 'actor_user_id', 'draft_request_key'],
    predicate: '(draft_is_first = true)',
  },
  {
    name: 'ai_draft_repair_unique',
    columns: ['repair_parent_operation_id'],
    predicate: '(repair_parent_operation_id IS NOT NULL)',
  },
]

const sameText = (a: unknown, b: string) =>
  typeof a === 'string' && a.replace(/\s+/g, ' ').trim() === b

const sameColumns = (actual: unknown, expected: readonly string[]) =>
  Array.isArray(actual) &&
  actual.length === expected.length &&
  expected.every((column, position) => actual[position] === column)

function matches(row: unknown, expected: (typeof REPLY_STAGE_INDEXES)[number]): boolean {
  if (typeof row !== 'object' || row === null) return false
  const index = row as Record<string, unknown>
  return (
    index.name === expected.name &&
    index.method === 'btree' &&
    index.unique === true &&
    index.usable === true &&
    index.immediate === true &&
    index.nulls_not_distinct === false &&
    index.plain === true &&
    sameColumns(index.columns, expected.columns) &&
    sameText(index.predicate, expected.predicate)
  )
}

/**
 * Refuses unless the table the application writes as `ai_operations` (resolved
 * through the search path, like every unqualified query) carries all three
 * indexes: unique, non-deferrable btree, valid, ready and live, keyed by
 * exactly the named columns in order with no expression or INCLUDE column,
 * under exactly the expected predicate. Call before enabling reply stages.
 */
export async function assertReplyStageIndexes(db: Database): Promise<void> {
  const result = await db.execute(sql`
    SELECT c.relname::text AS name,
      am.amname::text AS method,
      i.indisunique AS "unique",
      i.indisvalid AND i.indisready AND i.indislive AS usable,
      i.indimmediate AS immediate,
      i.indnullsnotdistinct AS nulls_not_distinct,
      i.indexprs IS NULL AND i.indnatts = i.indnkeyatts AS plain,
      ARRAY(
        SELECT a.attname::text
          FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, position)
          LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
         ORDER BY k.position
      ) AS columns,
      pg_get_expr(i.indpred, i.indrelid) AS predicate
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_am am ON am.oid = c.relam
    WHERE i.indrelid = to_regclass('ai_operations')
  `)
  const missing = REPLY_STAGE_INDEXES.filter(
    (expected) => !result.rows.some((row) => matches(row, expected)),
  ).map((expected) => expected.name)
  if (missing.length > 0) {
    throw new Error(`Reply stage indexes are not ready: ${missing.join(', ')}`)
  }
}
