// assertReplyStageIndexes against the real PostgreSQL catalogue. Each case runs
// in one held transaction that always rolls back, on a TEMP `ai_operations`:
// the session's temporary schema is searched first, so it shadows the public
// table for the guard's unqualified lookup, and no public index is ever built.
// The temporary indexes use the same definitions without CONCURRENTLY, which
// a transaction refuses and which leaves the same catalogue entry.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  holdTransaction,
  type HeldTransaction,
} from '#/shared/db/testing/held-transaction'
import { STAGE, FIRST, REPAIR } from './reply-stage-indexes.test-fixtures'
import { assertReplyStageIndexes } from './reply-stage-indexes.server'

const COLUMNS = `
  "id" uuid PRIMARY KEY,
  "organization_id" text NOT NULL,
  "actor_user_id" text,
  "draft_request_key" uuid,
  "draft_stage" varchar(10),
  "draft_is_first" boolean,
  "repair_parent_operation_id" uuid`

let held: HeldTransaction

async function build(...statements: readonly string[]): Promise<void> {
  for (const statement of statements) await held.client.query(statement)
}

beforeEach(async () => {
  held = await holdTransaction()
  await held.client.query(`CREATE TEMP TABLE "ai_operations" (${COLUMNS})`)
})

afterEach(async () => {
  await held?.rollBack()
})

describe('assertReplyStageIndexes on PostgreSQL', () => {
  it('accepts the three indexes in the migrated public table', async () => {
    await held.client.query('DROP TABLE pg_temp.ai_operations')
    await expect(assertReplyStageIndexes(held.db)).resolves.toBeUndefined()
  })

  it('refuses a table with none of them', async () => {
    await expect(assertReplyStageIndexes(held.db)).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_stage_unique, ai_draft_first_unique, ai_draft_repair_unique',
    )
  })

  it('refuses when one is missing', async () => {
    await build(STAGE, REPAIR)
    await expect(assertReplyStageIndexes(held.db)).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_first_unique',
    )
  })

  it('refuses a key in another order', async () => {
    await build(
      FIRST,
      REPAIR,
      `CREATE UNIQUE INDEX "ai_draft_stage_unique" ON "ai_operations"
        ("actor_user_id", "organization_id", "draft_request_key", "draft_stage")
        WHERE draft_stage IS NOT NULL`,
    )
    await expect(assertReplyStageIndexes(held.db)).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_stage_unique',
    )
  })

  it('refuses another predicate', async () => {
    await build(
      STAGE,
      REPAIR,
      `CREATE UNIQUE INDEX "ai_draft_first_unique" ON "ai_operations"
        ("organization_id", "actor_user_id", "draft_request_key")
        WHERE draft_is_first IS NOT NULL`,
    )
    await expect(assertReplyStageIndexes(held.db)).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_first_unique',
    )
  })

  it('refuses an expression key', async () => {
    await build(
      STAGE,
      FIRST,
      `CREATE UNIQUE INDEX "ai_draft_repair_unique" ON "ai_operations"
        ((repair_parent_operation_id::text))
        WHERE repair_parent_operation_id IS NOT NULL`,
    )
    await expect(assertReplyStageIndexes(held.db)).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_repair_unique',
    )
  })

  it('refuses a nonunique index', async () => {
    await build(
      STAGE,
      FIRST,
      `CREATE INDEX "ai_draft_repair_unique" ON "ai_operations"
        ("repair_parent_operation_id")
        WHERE repair_parent_operation_id IS NOT NULL`,
    )
    await expect(assertReplyStageIndexes(held.db)).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_repair_unique',
    )
  })

  it('refuses correct indexes on another table', async () => {
    await held.client.query(`CREATE TEMP TABLE "ai_operations_elsewhere" (${COLUMNS})`)
    await build(
      ...[STAGE, FIRST, REPAIR].map((statement) =>
        statement.replace('ON "ai_operations"', 'ON "ai_operations_elsewhere"'),
      ),
    )
    await expect(assertReplyStageIndexes(held.db)).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_stage_unique, ai_draft_first_unique, ai_draft_repair_unique',
    )
  })
})
