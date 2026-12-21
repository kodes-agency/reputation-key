// The catalogue judgement behind assertReplyStageIndexes, on rows shaped like
// its pg_index read. reply-stage-indexes.integration.test.ts proves the read
// itself against real PostgreSQL.

import { describe, expect, it } from 'vitest'
import type { Database } from '#/shared/db'
import { assertReplyStageIndexes } from './reply-stage-indexes.server'

type CatalogRow = Readonly<{
  name: string
  method: string
  unique: boolean
  usable: boolean
  immediate: boolean
  nulls_not_distinct: boolean
  plain: boolean
  columns: readonly string[]
  predicate: string | null
}>

const correct = (
  name: string,
  columns: readonly string[],
  predicate: string,
): CatalogRow => ({
  name,
  method: 'btree',
  unique: true,
  usable: true,
  immediate: true,
  nulls_not_distinct: false,
  plain: true,
  columns,
  predicate,
})

const STAGE = correct(
  'ai_draft_stage_unique',
  ['organization_id', 'actor_user_id', 'draft_request_key', 'draft_stage'],
  '(draft_stage IS NOT NULL)',
)
const FIRST = correct(
  'ai_draft_first_unique',
  ['organization_id', 'actor_user_id', 'draft_request_key'],
  '(draft_is_first = true)',
)
const REPAIR = correct(
  'ai_draft_repair_unique',
  ['repair_parent_operation_id'],
  '(repair_parent_operation_id IS NOT NULL)',
)
const UNRELATED = correct('ai_operations_pkey', ['id'], '')

function catalog(rows: readonly unknown[]): Database {
  return { execute: async () => ({ rows }) } as unknown as Database
}

describe('assertReplyStageIndexes', () => {
  it('accepts the three exact, usable unique indexes among the table’s others', async () => {
    await expect(
      assertReplyStageIndexes(catalog([UNRELATED, STAGE, FIRST, REPAIR])),
    ).resolves.toBeUndefined()
  })

  it('tolerates whitespace the catalogue may add inside a predicate', async () => {
    const spaced = { ...FIRST, predicate: '(draft_is_first   =\ntrue)' }
    await expect(
      assertReplyStageIndexes(catalog([STAGE, spaced, REPAIR])),
    ).resolves.toBeUndefined()
  })

  it('refuses when the table or every index is missing', async () => {
    await expect(assertReplyStageIndexes(catalog([]))).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_stage_unique, ai_draft_first_unique, ai_draft_repair_unique',
    )
  })

  it('names only the missing index', async () => {
    await expect(assertReplyStageIndexes(catalog([STAGE, REPAIR]))).rejects.toThrow(
      'Reply stage indexes are not ready: ai_draft_first_unique',
    )
  })

  it.each<[string, Partial<CatalogRow>]>([
    ['not unique', { unique: false }],
    ['invalid, unready or being dropped', { usable: false }],
    ['deferrable', { immediate: false }],
    ['NULLS NOT DISTINCT', { nulls_not_distinct: true }],
    ['keyed by an expression or carrying INCLUDE columns', { plain: false }],
    ['not a btree', { method: 'hash' }],
    [
      'keyed in another order',
      {
        columns: ['actor_user_id', 'organization_id', 'draft_request_key', 'draft_stage'],
      },
    ],
    ['missing a key column', { columns: ['organization_id', 'actor_user_id'] }],
    [
      'carrying an extra key column',
      {
        columns: [
          'organization_id',
          'actor_user_id',
          'draft_request_key',
          'draft_stage',
          'id',
        ],
      },
    ],
    ['under another predicate', { predicate: '(draft_request_key IS NOT NULL)' }],
    ['without a predicate', { predicate: null }],
  ])('refuses an index %s', async (_label, fault) => {
    await expect(
      assertReplyStageIndexes(catalog([{ ...STAGE, ...fault }, FIRST, REPAIR])),
    ).rejects.toThrow('Reply stage indexes are not ready: ai_draft_stage_unique')
  })

  it('fails closed on a malformed catalogue row', async () => {
    const malformed = { ...REPAIR, unique: 't', columns: '{repair_parent_operation_id}' }
    await expect(
      assertReplyStageIndexes(catalog([STAGE, FIRST, malformed, null, 7])),
    ).rejects.toThrow('Reply stage indexes are not ready: ai_draft_repair_unique')
  })

  it('propagates a failed catalogue read', async () => {
    const failing = {
      execute: async () => {
        throw new Error('connection refused')
      },
    } as unknown as Database
    await expect(assertReplyStageIndexes(failing)).rejects.toThrow('connection refused')
  })
})
