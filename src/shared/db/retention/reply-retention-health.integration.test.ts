// Scheduled retention health of local reply selections against PostgreSQL:
// scheduled evidence only, the open row's pending state, capped and labelled
// runs, the release policy, holds kept apart from overdue work and recovery
// after a restore. Every fixture lives in 1985 and the read is pinned there
// (`asOf`), so no other suite's runs or selections reach it.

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
import { closeRetentionRun, openRetentionRun, retentionRunSubject } from './evidence'
import {
  expireReplyLocalSelections,
  REPLY_SELECTION_EXPIRED_SUBJECT,
} from './reply-local-selection-retention'
import {
  readReplyRetentionHealth,
  retentionSweepSchedule,
} from './reply-retention-health'

const SUBJECT = REPLY_SELECTION_EXPIRED_SUBJECT
const MINUTE = 60_000
const DAY = 86_400_000
const SCHEDULE = retentionSweepSchedule({
  schedule: 'every:86400000,offset:10800000',
  timeoutMs: 900_000,
})
const ACTIVATED_AT = new Date('1985-03-01T12:00:00.000Z')
const FIRST_SLOT = Date.parse('1985-03-02T03:00:00.000Z')
const AFTER_DUE = new Date(FIRST_SLOT + SCHEDULE.timeoutMs + MINUTE)
const CHOICE = JSON.stringify({ version: 1, wordingId: 'health-wording-example' })

let lease: TestLease
let db: Database

const read = (asOf: Date = AFTER_DUE) =>
  readReplyRetentionHealth(db, { activatedAt: ACTIVATED_AT, schedule: SCHEDULE, asOf })

async function seedSelections(tenant: Tenant, expiries: ReadonlyArray<string>) {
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
  for (const [index, reply] of replies.rows.entries()) {
    await seedReplySelection({
      organizationId: tenant.organizationId,
      propertyId: String(reply.property_id),
      reviewId: String(reply.review_id),
      replyId: String(reply.id),
      route: 'rating',
      choice: CHOICE,
      expiresAt: expiries[index]!,
    })
  }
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

async function releaseHold(id: string): Promise<void> {
  await q(
    `UPDATE operational_action_history_legal_holds
        SET released_at = now(), released_by_actor_id = 'test-operator',
            release_reason_code = 'test.released'
      WHERE id = $1`,
    [id],
  )
}

/** A closed run as the sweep records it, started `offsetMs` after the first slot. */
async function recordRun(
  subject: string,
  offsetMs: number,
  close: 'completed' | 'failed' | null,
  errorCode?: string,
): Promise<string> {
  const startedAt = new Date(FIRST_SLOT + offsetMs)
  const id = await openRetentionRun(db, subject, 500, startedAt)
  if (close) {
    await closeRetentionRun(db, id, {
      finishedAt: new Date(startedAt.getTime() + MINUTE),
      outcome: close,
      ...(errorCode ? { errorCode } : {}),
    })
  }
  return id
}

describe('reply retention health', () => {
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
    await q(
      `DELETE FROM retention_runs
        WHERE (subject = $1 OR subject LIKE $1 || ':%')
          AND started_at < '1986-01-01T00:00:00Z'`,
      [SUBJECT],
    )
    for (const tenant of tenants) await cleanup(tenant)
    tenants.length = 0
  })

  it('owes nothing before the first firing after activation', async () => {
    const health = await read(new Date(FIRST_SLOT + 5 * MINUTE))
    expect(health).toMatchObject({ run: 'not_due', backlog: 'clear', policyVersion: 14 })
  })

  it('reports no run as a missing start', async () => {
    expect((await read()).run).toBe('missing_start')
  })

  it('reads a crash after open as unfinished and a later close as completed', async () => {
    const id = await recordRun(SUBJECT, 5_000, null)
    expect((await read()).run).toBe('unfinished')

    await closeRetentionRun(db, id, {
      finishedAt: new Date(FIRST_SLOT + 2 * MINUTE),
      outcome: 'completed',
    })
    expect((await read()).run).toBe('completed')
  })

  it('reports a capped run apart from a failed one', async () => {
    await recordRun(SUBJECT, 5_000, 'failed', 'retention_capped')
    expect((await read()).run).toBe('capped')

    await recordRun(SUBJECT, 10_000, 'failed', 'retention_failed')
    expect((await read()).run).toBe('failed')
  })

  it('never takes an operator, trial or restore run as scheduled completion', async () => {
    for (const trigger of ['operator', 'trial', 'restore'] as const) {
      await recordRun(retentionRunSubject(SUBJECT, trigger), 5_000, 'completed')
    }
    expect((await read()).run).toBe('missing_start')
  })

  it('never takes a run stamped before the subject’s release policy', async () => {
    const id = await recordRun(SUBJECT, 5_000, 'completed')
    await q(`UPDATE retention_runs SET policy_version = 13 WHERE id = $1`, [id])
    expect((await read()).run).toBe('missing_start')
  })

  it('keeps held rows apart and lets no hold hide overdue unheld work', async () => {
    const heldTenant = await seedTenant([2])
    const freeTenant = await seedTenant([2])
    await seedSelections(heldTenant, ['1985-01-01T00:00:00Z', '1985-01-02T00:00:00Z'])
    await seedSelections(freeTenant, ['1985-02-01T00:00:00Z'])
    holds.push(await placeHold(heldTenant))
    await recordRun(SUBJECT, 5_000, 'completed')

    const health = await read()

    expect(health).toMatchObject({
      run: 'completed',
      backlog: 'overdue',
      unheldDueCount: 1,
      overdueByMs: MINUTE,
      heldDueCount: 2,
      oldestHeldAgeMs: AFTER_DUE.getTime() - Date.parse('1985-01-01T00:00:00Z'),
    })
  })

  it('clears after a restore only once expiry ran and a scheduled pass completed', async () => {
    const tenant = await seedTenant([2])
    await seedSelections(tenant, ['1985-02-01T00:00:00Z', '1985-02-02T00:00:00Z'])
    // The restored database carries an old success; the restore's own pass is
    // recorded under its label and proves nothing scheduled.
    await recordRun(SUBJECT, -10 * DAY, 'completed')
    await recordRun(retentionRunSubject(SUBJECT, 'restore'), 4 * MINUTE, 'completed')

    expect(await read()).toMatchObject({ run: 'missing_start', backlog: 'overdue' })

    const expired = await expireReplyLocalSelections(db, {
      cutoff: new Date(FIRST_SLOT),
      batchSize: 100,
    })
    expect(expired).toMatchObject({ deleted: 2, capped: false })
    await recordRun(SUBJECT, 5 * MINUTE, 'completed')

    expect(await read()).toMatchObject({
      run: 'completed',
      backlog: 'clear',
      unheldDueCount: 0,
    })
  })
})
