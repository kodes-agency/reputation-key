// Local reply selection expiry against PostgreSQL: the deletion walk, legal
// holds, rows another transaction has locked, the batch cap and the independent
// residual. Fixtures expire in 1990, far before any other suite's rows, so the
// global walk with a 1991 cutoff reaches only this file's selections.

import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getEnv } from '#/shared/config/env'
import type { Database } from '#/shared/db'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import {
  bindPool,
  cleanup,
  q,
  seedReplySelection,
  seedTenant,
  tenants,
  type Tenant,
} from '#/shared/testing/review-inbox-rights-counts-fixtures'
import {
  countReplyLocalSelectionResidual,
  expireReplyLocalSelections,
} from './reply-local-selection-retention'

const CUTOFF = new Date('1991-01-01T00:00:00.000Z')
const LIVE_UNTIL = '2099-01-01T00:00:00.000Z'
const CHOICE = JSON.stringify({ version: 1, wordingId: 'retention-wording-example' })

let lease: TestLease
let db: Database

type Selection = Readonly<{ selectionId: string; expiresAt: string }>

/** One selection per reply of the tenant; each fixture Property has two replies. */
async function seedSelections(
  tenant: Tenant,
  expiries: ReadonlyArray<string>,
): Promise<Selection[]> {
  const replies = await q(
    `SELECT reply.id, reply.review_id, review.property_id
       FROM replies AS reply
       JOIN reviews AS review ON review.id = reply.review_id
       JOIN review_source_contents AS source ON source.review_id = review.id
      WHERE reply.organization_id = $1
      ORDER BY reply.id
      LIMIT $2`,
    [tenant.organizationId, expiries.length],
  )
  expect(replies.rows.length, 'fixture replies').toBe(expiries.length)
  const seeded: Selection[] = []
  for (const [index, reply] of replies.rows.entries()) {
    const expiresAt = expiries[index]!
    const { selectionId } = await seedReplySelection({
      organizationId: tenant.organizationId,
      propertyId: String(reply.property_id),
      reviewId: String(reply.review_id),
      replyId: String(reply.id),
      route: 'rating',
      choice: CHOICE,
      expiresAt,
    })
    seeded.push({ selectionId, expiresAt })
  }
  return seeded
}

async function remaining(tenant: Tenant): Promise<string[]> {
  const rows = await q(
    `SELECT selection_id FROM reply_local_selections WHERE organization_id = $1
      ORDER BY selection_id`,
    [tenant.organizationId],
  )
  return rows.rows.map((row) => String(row.selection_id))
}

async function replySnapshot(tenant: Tenant): Promise<string[]> {
  const rows = await q(
    `SELECT row_to_json(reply)::text AS row FROM replies AS reply
      WHERE reply.organization_id = $1 ORDER BY reply.id`,
    [tenant.organizationId],
  )
  return rows.rows.map((row) => String(row.row))
}

async function placeHold(tenant: Tenant): Promise<string> {
  const id = randomUUID()
  await q(
    `INSERT INTO operational_action_history_legal_holds (
       id, organization_id, reason_code, protects_from, placed_at, placed_by_actor_id)
     VALUES ($1, $2, 'counsel.retention-test', '1980-01-01T00:00:00Z', now(), 'test-operator')`,
    [id, tenant.organizationId],
  )
  return id
}

/** Holds are append-only evidence: a test releases, never deletes, its hold. */
async function releaseHold(id: string): Promise<void> {
  await q(
    `UPDATE operational_action_history_legal_holds
        SET released_at = now(), released_by_actor_id = 'test-operator',
            release_reason_code = 'test.released'
      WHERE id = $1`,
    [id],
  )
}

const ids = (rows: ReadonlyArray<Selection>) => rows.map((row) => row.selectionId).sort()

describe('local reply selection expiry', () => {
  const holds: string[] = []

  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL, 2)
    bindPool(lease.pool)
    db = drizzle(lease.pool) as Database
  })

  afterAll(async () => {
    await lease.release()
  })

  afterEach(async () => {
    for (const id of holds.splice(0)) await releaseHold(id)
    for (const tenant of tenants) await cleanup(tenant)
    tenants.length = 0
  })

  it('deletes due selections at their deadline, keeps live ones and never touches a Reply', async () => {
    const tenant = await seedTenant([2, 2])
    const [, , live] = await seedSelections(tenant, [
      CUTOFF.toISOString(),
      '1990-06-01T00:00:00.000Z',
      LIVE_UNTIL,
    ])
    const before = await replySnapshot(tenant)

    const result = await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 10 })

    expect(result).toEqual({ batches: 1, deleted: 2, held: 0, capped: false })
    expect(await remaining(tenant)).toEqual([live!.selectionId])
    expect(await replySnapshot(tenant)).toEqual(before)
    await expect(countReplyLocalSelectionResidual(db, CUTOFF)).resolves.toEqual({
      unheld: 0,
      held: 0,
    })
  })

  it('keeps a held Organization’s due rows, still clears others, and resumes past the held rows', async () => {
    const heldTenant = await seedTenant([2])
    const freeTenant = await seedTenant([2])
    // The held rows come first in the walk, so each batch of one starts on them.
    const held = await seedSelections(heldTenant, [
      '1990-01-01T00:00:00.000Z',
      '1990-01-02T00:00:00.000Z',
    ])
    await seedSelections(freeTenant, [
      '1990-02-01T00:00:00.000Z',
      '1990-02-02T00:00:00.000Z',
    ])
    holds.push(await placeHold(heldTenant))

    const result = await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 1 })

    expect(result).toEqual({ batches: 4, deleted: 2, held: 2, capped: false })
    expect(await remaining(heldTenant)).toEqual(ids(held))
    expect(await remaining(freeTenant)).toEqual([])
    await expect(countReplyLocalSelectionResidual(db, CUTOFF)).resolves.toEqual({
      unheld: 0,
      held: 2,
    })
  })

  it('preserves a held expired selection across a routine source refresh', async () => {
    const tenant = await seedTenant([2])
    const [held] = await seedSelections(tenant, ['1990-03-01T00:00:00.000Z'])
    holds.push(await placeHold(tenant))
    const result = await q(
      `UPDATE review_source_contents
          SET updated_at = clock_timestamp()
        WHERE organization_id = $1 AND content_expires_at > clock_timestamp()
          AND review_id IN (SELECT review_id FROM reply_local_selections WHERE selection_id = $2)
        RETURNING reply_input_version`,
      [tenant.organizationId, held!.selectionId],
    )
    expect(result.rows).toHaveLength(1)
    expect(await remaining(tenant)).toEqual([held!.selectionId])
    await expect(countReplyLocalSelectionResidual(db, CUTOFF)).resolves.toEqual({
      unheld: 0,
      held: 1,
    })
  })

  it('deletes a formerly held row once its hold is released', async () => {
    const tenant = await seedTenant([2])
    await seedSelections(tenant, ['1990-03-01T00:00:00.000Z'])
    const hold = await placeHold(tenant)

    await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 10 })
    expect(await remaining(tenant)).toHaveLength(1)

    await releaseHold(hold)
    const result = await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 10 })

    expect(result).toMatchObject({ deleted: 1, held: 0 })
    expect(await remaining(tenant)).toEqual([])
  })

  it('skips a row another transaction holds and reports it in the residual until it is free', async () => {
    const tenant = await seedTenant([2])
    const [locked] = await seedSelections(tenant, [
      '1990-04-01T00:00:00.000Z',
      '1990-04-02T00:00:00.000Z',
    ])
    const writer = await lease.pool.connect()
    try {
      await writer.query('BEGIN')
      await writer.query(
        'SELECT 1 FROM reply_local_selections WHERE selection_id = $1 FOR UPDATE',
        [locked!.selectionId],
      )

      const first = await expireReplyLocalSelections(db, {
        cutoff: CUTOFF,
        batchSize: 10,
      })

      expect(first).toEqual({ batches: 1, deleted: 1, held: 0, capped: false })
      expect(await remaining(tenant)).toEqual([locked!.selectionId])
      await expect(countReplyLocalSelectionResidual(db, CUTOFF)).resolves.toEqual({
        unheld: 1,
        held: 0,
      })
    } finally {
      await writer.query('ROLLBACK')
      writer.release()
    }

    await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 10 })
    expect(await remaining(tenant)).toEqual([])
  })

  it('stops at the batch cap and leaves the rest for the next run', async () => {
    const tenant = await seedTenant([2, 2])
    await seedSelections(tenant, [
      '1990-05-01T00:00:00.000Z',
      '1990-05-02T00:00:00.000Z',
      '1990-05-03T00:00:00.000Z',
    ])

    const capped = await expireReplyLocalSelections(db, {
      cutoff: CUTOFF,
      batchSize: 1,
      maxBatches: 2,
    })

    expect(capped).toEqual({ batches: 2, deleted: 2, held: 0, capped: true })
    await expect(countReplyLocalSelectionResidual(db, CUTOFF)).resolves.toEqual({
      unheld: 1,
      held: 0,
    })

    await expireReplyLocalSelections(db, { cutoff: CUTOFF, batchSize: 1 })
    expect(await remaining(tenant)).toEqual([])
  })

  it('reads the walk through the expiry index', async () => {
    const plan = await q(
      `EXPLAIN (FORMAT JSON)
       SELECT selection_id FROM reply_local_selections
        WHERE expires_at <= $1
        ORDER BY expires_at, selection_id
        LIMIT 10`,
      [CUTOFF],
    )
    const text = JSON.stringify(plan.rows)
    // A seq scan is only acceptable on a table too small to matter; force the
    // planner off it to prove the index serves the order.
    if (!text.includes('reply_local_selections_expiry_idx')) {
      const client = await lease.pool.connect()
      try {
        await client.query('BEGIN')
        await client.query('SET LOCAL enable_seqscan = off')
        const forced = await client.query(
          `EXPLAIN (FORMAT JSON)
           SELECT selection_id FROM reply_local_selections
            WHERE expires_at <= $1
            ORDER BY expires_at, selection_id
            LIMIT 10`,
          [CUTOFF],
        )
        expect(JSON.stringify(forced.rows)).toContain('reply_local_selections_expiry_idx')
      } finally {
        await client.query('ROLLBACK')
        client.release()
      }
    }
  })
})
