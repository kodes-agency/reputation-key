import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { getDb } from '#/shared/db'
import {
  installAiOperationFixture,
  type AiOperationFixture,
} from '../testing/ai-operation-fixture'

const db = getDb()
let fixture: AiOperationFixture
let id: string
beforeAll(async () => {
  fixture = await installAiOperationFixture({
    db,
    organizationId: 'draft-stages-constraints',
    propertyId: '7c001000-1000-4000-8000-000000000001',
    actorUserId: 'draft-stage-constraints-actor',
    now: new Date(Date.now() - 1000),
  })
  id = await fixture.seedOperation({
    state: 'pending',
    executionAttempt: 0,
    executionPermitId: null,
  })
})
afterAll(async () => {
  await fixture?.remove()
})

describe('Stage metadata is closed and scoped to new reply operations', () => {
  it('validates existing rows with independently named checks and references', async () => {
    const result = await db.execute(
      sql`SELECT conname,convalidated FROM pg_constraint WHERE conrelid='public.ai_operations'::regclass AND conname LIKE 'ai_operations_draft_%' ORDER BY conname`,
    )
    expect(result.rows).toEqual(
      ['classifier_fk', 'repair_fk', 'settlement_valid', 'stage_valid'].map((name) => ({
        conname: 'ai_operations_draft_' + name,
        convalidated: true,
      })),
    )
  })
  it('keeps all previous operations readable with empty stage metadata', async () => {
    const result = await db.execute(
      sql`SELECT draft_request_key, draft_stage, draft_settlement FROM ai_operations WHERE id=${id}`,
    )
    expect(result.rows).toEqual([
      { draft_request_key: null, draft_stage: null, draft_settlement: null },
    ])
    for (const statement of [
      sql`draft_stage='write'`,
      sql`draft_request_key=${randomUUID()}`,
      sql`draft_repair_faults=ARRAY['max_words']`,
      sql`repair_parent_operation_id=${id}`,
      sql`draft_is_first=false`,
      sql`draft_settlement='known_success'`,
      sql`draft_eligible_faults=ARRAY['max_words']`,
      sql`draft_interactive=true`,
    ]) {
      await expect(
        db.execute(sql`UPDATE ai_operations SET ${statement} WHERE id=${id}`),
      ).rejects.toMatchObject({ cause: { code: '23514' } })
    }
  })
})
