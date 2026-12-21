import { describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  REPLY_SELECTION_EXPIRED_SUBJECT,
  REPLY_SELECTION_EXPIRY_ORDER,
  REPLY_SELECTION_RETENTION,
  countReplyLocalSelectionResidual,
  expireReplyLocalSelections,
} from './reply-local-selection-retention'

const CUTOFF = new Date('2026-12-16T03:00:00.000Z')
const dialect = new PgDialect()

type BatchRow = Readonly<{
  visited: number
  held: number
  deleted: number
  last_expires_at: string | null
  last_selection_id: string | null
}>

function batch(visited: number, held = 0, last = 'sel-last'): BatchRow {
  return {
    visited,
    held,
    deleted: visited - held,
    last_expires_at: visited ? '2026-12-01 00:00:00.123456+00' : null,
    last_selection_id: visited ? last : null,
  }
}

function fakeDb(rows: ReadonlyArray<BatchRow | Record<string, unknown>>) {
  const queue = [...rows]
  const execute = vi.fn(async (_query: SQL) => ({ rows: [queue.shift()] }))
  return { db: { execute } as unknown as Database, execute }
}

const text = (query: SQL) => dialect.sqlToQuery(query).sql.replace(/\s+/g, ' ')
const params = (query: SQL) => dialect.sqlToQuery(query).params

describe('reply selection expiry', () => {
  it('is the one released subject with a static, frozen binding', () => {
    expect(REPLY_SELECTION_EXPIRED_SUBJECT).toBe('reply_selection.expired')
    expect(Object.isFrozen(REPLY_SELECTION_RETENTION)).toBe(true)
    expect(REPLY_SELECTION_RETENTION).toEqual({
      subject: REPLY_SELECTION_EXPIRED_SUBJECT,
      expire: expireReplyLocalSelections,
      countResidual: countReplyLocalSelectionResidual,
    })
  })

  it('deletes in index order, skips locked rows and keeps rows under an active legal hold', async () => {
    const { db, execute } = fakeDb([batch(1, 0)])

    const result = await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 10 })

    expect(result).toEqual({ batches: 1, deleted: 1, held: 0, capped: false })
    const sql = text(execute.mock.calls[0]![0])
    expect(sql).toContain('FROM reply_local_selections AS selection')
    expect(sql).toContain('selection.expires_at <= $1')
    expect(sql).toContain(
      `ORDER BY ${REPLY_SELECTION_EXPIRY_ORDER.map((c) => `selection.${c}`).join(', ')}`,
    )
    expect(sql).toContain('FOR UPDATE OF selection SKIP LOCKED')
    expect(sql).toContain('operational_action_history_legal_holds AS hold')
    expect(sql).toContain('hold.organization_id = selection.organization_id')
    expect(sql).toContain('hold.released_at IS NULL')
    expect(sql).toContain('NOT candidate.held')
    expect(sql).not.toMatch(/\breplies\b/)
    expect(params(execute.mock.calls[0]![0])).toEqual([CUTOFF, 10])
  })

  it('resumes after the last visited row, held or not, so a held row never stalls the pass', async () => {
    const { db, execute } = fakeDb([batch(2, 2, 'sel-held'), batch(1, 0)])

    const result = await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 2 })

    expect(result).toEqual({ batches: 2, deleted: 1, held: 2, capped: false })
    const second = execute.mock.calls[1]![0]
    expect(text(second)).toContain(
      '(selection.expires_at, selection.selection_id) > ($2::timestamptz, $3::uuid)',
    )
    expect(params(second)).toEqual([
      CUTOFF,
      '2026-12-01 00:00:00.123456+00',
      'sel-held',
      2,
    ])
  })

  it('reports an empty pass as zero batches', async () => {
    const { db } = fakeDb([batch(0)])

    await expect(
      expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 5 }),
    ).resolves.toEqual({ batches: 0, deleted: 0, held: 0, capped: false })
  })

  it('stops at the batch cap and reports it', async () => {
    const { db, execute } = fakeDb([batch(2), batch(2), batch(2)])

    const result = await expireReplyLocalSelections(db, {
      cutoff: CUTOFF,
      batchSize: 2,
      maxBatches: 2,
    })

    expect(result).toEqual({ batches: 2, deleted: 4, held: 0, capped: true })
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it.each([
    { batchSize: 0 },
    { batchSize: 1.5 },
    { batchSize: 5_001 },
    { batchSize: 10, maxBatches: 0 },
  ])('refuses an unbounded or invalid pass %j before any statement', async (input) => {
    const { db, execute } = fakeDb([])

    await expect(
      expireReplyLocalSelections(db, { cutoff: CUTOFF, ...input }),
    ).rejects.toThrow(/reply selection retention/)
    expect(execute).not.toHaveBeenCalled()
  })

  it('refuses an invalid cutoff', async () => {
    const { db, execute } = fakeDb([])

    await expect(
      expireReplyLocalSelections(db, { cutoff: new Date(Number.NaN), batchSize: 10 }),
    ).rejects.toThrow(/reply selection retention/)
    expect(execute).not.toHaveBeenCalled()
  })

  it('fails on a batch row it cannot read rather than certify progress', async () => {
    const { db } = fakeDb([{ visited: 'x' }])

    await expect(
      expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 10 }),
    ).rejects.toThrow(/reply selection retention/)
  })
})

describe('reply selection residual', () => {
  it('counts every due row without skipping locks, holds apart', async () => {
    const { db, execute } = fakeDb([{ unheld: 3, held: 2 }])

    await expect(countReplyLocalSelectionResidual(db, CUTOFF)).resolves.toEqual({
      unheld: 3,
      held: 2,
    })
    const sql = text(execute.mock.calls[0]![0])
    expect(sql).toContain('selection.expires_at <= $1')
    expect(sql).toContain('hold.released_at IS NULL')
    expect(sql).not.toContain('SKIP LOCKED')
    expect(sql).not.toContain('LIMIT')
  })

  it('fails on an unreadable count', async () => {
    const { db } = fakeDb([{}])

    await expect(countReplyLocalSelectionResidual(db, CUTOFF)).rejects.toThrow(
      /reply selection retention/,
    )
  })
})
