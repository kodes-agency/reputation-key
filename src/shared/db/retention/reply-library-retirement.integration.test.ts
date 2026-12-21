// Legacy reply library retirement against PostgreSQL: the candidate walk and its
// order, the independent count, a refusal that writes nothing, holds and a lost
// admission. The Reply writer is a synthetic stand-in defined here; the real one
// belongs to Reputation. The pass and count are global, so every assertion about
// the count is relative to a baseline taken before this file's rows are linked.
// Every approval value is synthetic.

import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getEnv } from '#/shared/config/env'
import type { Database } from '#/shared/db'
import type { Tx } from '#/shared/outbox/commit'
import type {
  ReplyLibraryRetirementEffects,
  ReplyLibraryRetirementResult,
  ReplyLibraryRetirementScope,
} from '#/shared/db/reply-scope-effects'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import {
  bindPool,
  cleanup,
  q,
  seedTenant,
  tenants,
  type Tenant,
} from '#/shared/testing/review-inbox-rights-counts-fixtures'
import type { ReplyLibraryRetirementApproval } from './reply-library-retirement-approval'
import {
  inspectReplyLibraryRetirement,
  listReplyLibraryRetirementCandidates,
} from './reply-library-retirement-inspection'
import {
  replyLibraryRetirementEvidence,
  runReplyLibraryRetirement,
  type ReplyLibraryRetirementEvidence,
} from './reply-library-retirement'

const LEGACY_DIGEST = 'b'.repeat(64)
const CHOICES = JSON.stringify({
  closing: 1,
  signOff: 0,
  contactSentence: 0,
  emoji: 0,
  includeContact: false,
})

let lease: TestLease
let db: Database
const runIds: string[] = []
const holds: string[] = []

function approval(
  organizationIds: ReadonlyArray<string>,
): ReplyLibraryRetirementApproval {
  return {
    operation: 'reply_library.retire_legacy_links',
    version: 1,
    targetEnvironment: 'synthetic-env',
    journalHead: '0174_synthetic_head',
    releaseRef: 'synthetic-release-1',
    decisionRef: 'synthetic-decision-1',
    trialRef: 'synthetic-trial-1',
    backupVerificationRef: 'synthetic-backup-1',
    isolatedRestoreRef: 'synthetic-restore-1',
    replayCheckRef: 'synthetic-replay-1',
    writerDrainRef: 'synthetic-drain-1',
    scope: { kind: 'organizations', organizationIds: [...organizationIds].sort() },
    limits: { pageSize: 1, maxPages: 100 },
  }
}

/** Real retention_runs evidence, remembering each run so the test can remove it. */
function trackedEvidence(): ReplyLibraryRetirementEvidence {
  const real = replyLibraryRetirementEvidence(db)
  return {
    open: async (subject, batchSize, startedAt) => {
      const id = await real.open(subject, batchSize, startedAt)
      runIds.push(id)
      return id
    },
    close: real.close,
  }
}

/** Links every reply of the tenant to an old layered template, with its voice. */
async function linkReplies(tenant: Tenant): Promise<string[]> {
  const linked = await q(
    `UPDATE replies
        SET template_layer = 'builtin', template_ref = 'RETIRE-TEST', template_revision = 1,
            template_wording_key = 'RETIRE-TEST-THANKS', voice_digest = $2,
            voice_choices = $3::jsonb
      WHERE organization_id = $1
      RETURNING id`,
    [tenant.organizationId, LEGACY_DIGEST, CHOICES],
  )
  return linked.rows.map((row) => String(row.id)).sort()
}

async function placeHold(tenant: Tenant): Promise<void> {
  const inserted = await q(
    `INSERT INTO operational_action_history_legal_holds (
       id, organization_id, reason_code, protects_from, placed_at, placed_by_actor_id)
     VALUES (gen_random_uuid(), $1, 'counsel.retirement-test', '1980-01-01T00:00:00Z', now(),
             'test-operator')
     RETURNING id`,
    [tenant.organizationId],
  )
  holds.push(String(inserted.rows[0]?.id))
}

/** Holds are append-only evidence: a test releases, never deletes, its hold. */
async function releaseHolds(): Promise<void> {
  for (const id of holds.splice(0)) {
    await q(
      `UPDATE operational_action_history_legal_holds
          SET released_at = now(), released_by_actor_id = 'test-operator',
              release_reason_code = 'test.released'
        WHERE id = $1`,
      [id],
    )
  }
}

/** Authored words, approval and publication state: never touched by retirement. */
async function protectedFields(tenant: Tenant): Promise<string[]> {
  const rows = await q(
    `SELECT jsonb_build_object(
              'id', id, 'text', text, 'status', status, 'approved_by', approved_by,
              'publication_state', publication_state, 'publication_cycle', publication_cycle
            )::text AS row
       FROM replies WHERE organization_id = $1 ORDER BY id`,
    [tenant.organizationId],
  )
  return rows.rows.map((row) => String(row.row))
}

async function linkedIds(tenant: Tenant): Promise<string[]> {
  const rows = await q(
    `SELECT id FROM replies
      WHERE organization_id = $1
        AND num_nonnulls(template_layer, template_ref, template_revision, template_wording_key,
                         voice_digest, voice_choices) > 0
      ORDER BY id`,
    [tenant.organizationId],
  )
  return rows.rows.map((row) => String(row.id))
}

/**
 * Synthetic stand-in for the Reputation writer: locks the exact scope, rechecks
 * revision, cycle and hold, then clears the four layer fields and both voice
 * fields in one statement.
 */
function syntheticWriter(
  calls: ReplyLibraryRetirementScope[],
): ReplyLibraryRetirementEffects {
  return {
    async retireLegacyLibraryLinks(tx: Tx, scope): Promise<ReplyLibraryRetirementResult> {
      calls.push(scope)
      const locked = await tx.execute(sql`
        SELECT reply.state_revision::text AS revision,
               reply.publication_cycle::text AS cycle,
               num_nonnulls(reply.template_layer, reply.template_ref,
                            reply.template_revision, reply.template_wording_key) AS linked,
               EXISTS (
                 SELECT 1 FROM operational_action_history_legal_holds AS hold
                  WHERE hold.organization_id = reply.organization_id AND hold.released_at IS NULL
               ) AS held
          FROM replies AS reply
          JOIN reviews AS review
            ON review.id = reply.review_id AND review.organization_id = reply.organization_id
         WHERE reply.id = ${scope.replyId} AND reply.organization_id = ${scope.organizationId}
           AND reply.review_id = ${scope.reviewId} AND review.property_id = ${scope.propertyId}
         FOR UPDATE OF reply
      `)
      const row = locked.rows[0] as Record<string, unknown> | undefined
      if (!row) return 'blocked'
      if (
        Number(row.revision) !== scope.stateRevision ||
        Number(row.cycle) !== scope.publicationCycle
      )
        return 'stale'
      if (Number(row.linked) === 0) return 'already_clear'
      if (row.held === true) return 'held'
      await tx.execute(sql`
        UPDATE replies
           SET template_layer = NULL, template_ref = NULL, template_revision = NULL,
               template_wording_key = NULL, voice_digest = NULL, voice_choices = NULL
         WHERE id = ${scope.replyId} AND organization_id = ${scope.organizationId}
      `)
      return 'changed'
    },
  }
}

function deps(
  organizationIds: ReadonlyArray<string>,
  writer: ReplyLibraryRetirementEffects,
  revalidate: (tx: Tx) => Promise<boolean> = async (tx) => {
    await tx.execute(sql`SELECT 1`)
    return true
  },
) {
  const approved = approval(organizationIds)
  return {
    approved,
    binding: approved,
    admission: {
      trigger: 'scheduled' as const,
      environment: 'synthetic-env',
      journalHead: '0174_synthetic_head',
      revalidate,
    },
    effects: writer,
    evidence: trackedEvidence(),
    transactions: db,
    clock: () => new Date(),
  }
}

async function evidenceRow(subject: string) {
  const rows = await q(
    `SELECT subject, outcome, error_code, batches, rows_deleted, rows_redacted
       FROM retention_runs WHERE id = ANY($1::uuid[]) AND subject = $2
      ORDER BY started_at DESC LIMIT 1`,
    [runIds, subject],
  )
  return rows.rows[0]
}

const inspect = () => db.transaction((tx) => inspectReplyLibraryRetirement(tx))

describe('legacy reply library retirement', () => {
  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL, 2)
    bindPool(lease.pool)
    db = drizzle(lease.pool) as Database
  })

  afterAll(async () => {
    await lease.release()
  })

  afterEach(async () => {
    await releaseHolds()
    for (const tenant of tenants) await cleanup(tenant)
    tenants.length = 0
    if (runIds.length > 0)
      await q(`DELETE FROM retention_runs WHERE id = ANY($1::uuid[])`, [runIds.splice(0)])
  })

  it('walks linked replies in organization, property, review and reply order and counts them independently', async () => {
    const before = await inspect()
    const tenant = await seedTenant([2, 2])
    const ids = await linkReplies(tenant)
    expect(ids.length).toBeGreaterThan(1)
    const after = await inspect()
    expect(after.remaining - before.remaining).toBe(ids.length)
    expect(after.malformed - before.malformed).toBe(0)
    expect(after.orphaned - before.orphaned).toBe(0)

    const expected = await q(
      `SELECT reply.id::text AS id, reply.state_revision::int AS revision
         FROM replies AS reply JOIN reviews AS review ON review.id = reply.review_id
        WHERE reply.organization_id = $1
        ORDER BY reply.organization_id, review.property_id, reply.review_id, reply.id`,
      [tenant.organizationId],
    )
    const walked: ReplyLibraryRetirementScope[] = []
    let cursor: ReplyLibraryRetirementScope | null = null
    for (let page = 0; page <= ids.length; page += 1) {
      const after: ReplyLibraryRetirementScope | null = cursor
      const rows: ReadonlyArray<ReplyLibraryRetirementScope> = await db.transaction(
        (tx) =>
          listReplyLibraryRetirementCandidates(tx, {
            scope: { kind: 'organizations', organizationIds: [tenant.organizationId] },
            after,
            limit: 1,
          }),
      )
      if (rows.length === 0) break
      walked.push(...rows)
      cursor = rows[0]!
    }
    expect(walked.map((scope) => scope.replyId)).toEqual(
      expected.rows.map((row) => String(row.id)),
    )
    expect(walked.map((scope) => scope.stateRevision)).toEqual(
      expected.rows.map((row) => Number(row.revision)),
    )
    expect(new Set(walked.map((scope) => scope.propertyId))).toEqual(
      new Set(tenant.propertyIds),
    )
  })

  it('counts a library voice without a tuple apart, never as a linked reply', async () => {
    const before = await inspect()
    const tenant = await seedTenant([2])
    await q(
      `UPDATE replies SET voice_digest = $2, voice_choices = $3::jsonb
        WHERE organization_id = $1`,
      [tenant.organizationId, LEGACY_DIGEST, CHOICES],
    )
    const after = await inspect()
    expect(after.remaining - before.remaining).toBe(0)
    expect(after.voiceOnly - before.voiceOnly).toBeGreaterThan(0)
  })

  it('refuses an unapproved run with evidence and changes no reply', async () => {
    const tenant = await seedTenant([2])
    await linkReplies(tenant)
    const before = await protectedFields(tenant)
    const linkedBefore = await linkedIds(tenant)
    const calls: ReplyLibraryRetirementScope[] = []
    const result = await runReplyLibraryRetirement({
      ...deps([tenant.organizationId], syntheticWriter(calls)),
      approved: null,
    })
    expect(result).toMatchObject({ outcome: 'refused', code: 'retirement_unapproved' })
    expect(calls).toEqual([])
    expect(await linkedIds(tenant)).toEqual(linkedBefore)
    expect(await protectedFields(tenant)).toEqual(before)
    expect(await evidenceRow(result.subject)).toMatchObject({
      outcome: 'failed',
      error_code: 'retirement_unapproved',
      rows_redacted: 0,
    })
  })

  it('retires unheld scopes, leaves held ones in place and reports them unresolved', async () => {
    const free = await seedTenant([2])
    const held = await seedTenant([2])
    const freeIds = await linkReplies(free)
    const heldIds = await linkReplies(held)
    await placeHold(held)
    const freeBefore = await protectedFields(free)
    const heldLinked = await linkedIds(held)
    const calls: ReplyLibraryRetirementScope[] = []

    const result = await runReplyLibraryRetirement(
      deps([free.organizationId, held.organizationId], syntheticWriter(calls)),
    )

    expect(result).toMatchObject({
      outcome: 'failed',
      code: 'retirement_unresolved',
      subject: 'reply_library.legacy_links_retired:scheduled',
      changed: freeIds.length,
      held: heldIds.length,
      errors: 0,
      capped: false,
    })
    expect(calls).toHaveLength(freeIds.length + heldIds.length)
    expect(await linkedIds(free)).toEqual([])
    expect(await protectedFields(free)).toEqual(freeBefore)
    expect(await linkedIds(held)).toEqual(heldLinked)
    expect(result.residual?.held).toBeGreaterThanOrEqual(heldIds.length)
    expect(await evidenceRow(result.subject)).toMatchObject({
      outcome: 'failed',
      error_code: 'retirement_unresolved',
      rows_deleted: 0,
      rows_redacted: freeIds.length,
    })

    // Released, a retry starts from the beginning and finds the free scopes clear.
    await releaseHolds()
    const baseline = await inspect()
    const retry = await runReplyLibraryRetirement(
      deps([free.organizationId, held.organizationId], syntheticWriter([])),
    )
    expect(retry).toMatchObject({ changed: heldIds.length, held: 0, alreadyClear: 0 })
    expect(await linkedIds(held)).toEqual([])
    const expectCertified = baseline.remaining - heldIds.length === 0
    expect(retry.outcome).toBe(expectCertified ? 'certified' : 'failed')
  })

  it('rolls back the scope whose transaction loses its admission and stops the run', async () => {
    const tenant = await seedTenant([2, 2])
    const ids = await linkReplies(tenant)
    let checks = 0
    const calls: ReplyLibraryRetirementScope[] = []
    const result = await runReplyLibraryRetirement(
      deps([tenant.organizationId], syntheticWriter(calls), async () => {
        checks += 1
        // Page read, first scope, second page read, then the second scope is refused.
        return checks <= 3
      }),
    )
    expect(result).toMatchObject({
      outcome: 'failed',
      code: 'retirement_admission_lost',
      changed: 1,
      residual: null,
    })
    expect(calls).toHaveLength(1)
    expect(await linkedIds(tenant)).toHaveLength(ids.length - 1)
  })
})
