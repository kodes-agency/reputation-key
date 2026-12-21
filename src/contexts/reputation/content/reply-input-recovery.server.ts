import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import type { Tx } from '#/shared/outbox/commit'
import { replyLocalSelections as selections } from '#/shared/db/schema/reply-local-selections.schema'
import { readReplyInputCheckpoint } from './reply-input-checkpoint.server'
import {
  boundReplyInputMaintenance,
  listUnrotatedReplyInputs,
  maintainReplyInput,
} from './reply-input-maintenance.server'
import type { ReplyInputRecovery } from './lifecycle-recovery-execution-repository.port.server'

/** Same locks as admission and the recovery fence. No caller-supplied marker
 * or earlier generation can advance the surviving sources or the receipt. */
export async function lockAdmittedRun(tx: Tx, input: ReplyInputRecovery) {
  await boundReplyInputMaintenance(tx)
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('repkey.review-lifecycle-recovery'),0)`,
  )
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('repkey.restore-recovery-fence'))`,
  )
  const result = await tx.execute<{ completed_at: Date | string }>(sql`
    SELECT r.completed_at
    FROM review_lifecycle_recovery_executions e
    JOIN recovery_runs r ON r.id=e.id AND r.generation=e.recovery_generation
      AND r.source_manifest_sha256=e.release_manifest_sha256 AND r.source_release_sha=e.release_sha
      AND r.restore_point_at=e.restore_point_at AND r.operator_id=e.operator_id AND r.correlation_id=e.correlation_id
    WHERE e.state='lifecycle_applied' AND e.id=${input.recoveryRunId}::uuid
      AND e.recovery_generation=${input.recoveryGeneration}
      AND e.approval_id=${input.approvalId} AND e.approval_bundle_sha256=${input.approvalBundleSha256}
      AND r.generation=(SELECT max(generation) FROM recovery_runs)
    FOR UPDATE OF e,r
  `)
  const run = result.rows[0]
  if (
    !run ||
    new Date(run.completed_at).getTime() !== input.recoveryCompletedAt.getTime()
  ) {
    throw new Error('Review lifecycle recovery completion has no exact recovery run')
  }
}

// The two probes below cross every tenant on purpose and answer only whether a
// row exists. The admitted recovery owns the whole restored database, and an
// orphan row under no live Organization must still block completion.

/** Whether any surviving source still carries a reply input version or marker. */
async function anyReplyInputAuthority(tx: Tx): Promise<boolean> {
  const found = await tx.execute(sql`SELECT 1 FROM review_source_contents
    WHERE reply_input_version IS NOT NULL OR reply_input_recovery_run_id IS NOT NULL LIMIT 1`)
  return found.rows.length > 0
}

/** Whether any local selection survives; each was bound to the old input. */
async function anySurvivingLocalSelection(tx: Tx): Promise<boolean> {
  const found = await tx.execute(sql`SELECT 1 FROM reply_local_selections LIMIT 1`)
  return found.rows.length > 0
}

async function requireRotation(tx: Tx) {
  const checkpoint = await readReplyInputCheckpoint(tx)
  if (checkpoint.ready) return true
  // A compatibility-only image has never issued versions. Refuse an incomplete
  // installation or a surviving authority even if every trigger was removed.
  if (checkpoint.installed || (await anyReplyInputAuthority(tx)))
    throw new Error('Reply input rotation checkpoint unavailable')
  return false
}

export async function assertReplyInputsRotated(tx: Tx, input: ReplyInputRecovery) {
  await lockAdmittedRun(tx, input)
  const active = await requireRotation(tx)
  const remaining =
    active && (await listUnrotatedReplyInputs(tx, input.recoveryRunId, null)).length > 0
  const stale = await anySurvivingLocalSelection(tx)
  if (remaining || stale) throw new Error('Reply input rotation incomplete')
}

export async function rotateSurvivingReplyInputs(
  db: Database,
  input: ReplyInputRecovery,
) {
  const runId = input.recoveryRunId
  let rotated = 0,
    scanned = 0
  let after: string | null = null
  for (;;) {
    const page = await db.transaction(async (tx) => {
      await lockAdmittedRun(tx, input)
      if (!(await requireRotation(tx))) return []
      return listUnrotatedReplyInputs(tx, runId, after)
    })
    if (page.length === 0) break
    for (const scope of page) {
      const changed = await db.transaction(async (tx) => {
        await lockAdmittedRun(tx, input)
        const wrote = await maintainReplyInput(tx, scope, runId)
        if (wrote)
          await tx
            .delete(selections)
            .where(
              and(
                eq(selections.organizationId, scope.organizationId),
                eq(selections.propertyId, scope.propertyId),
                eq(selections.reviewId, scope.reviewId),
              ),
            )
        return wrote
      })
      if (changed) rotated++
      scanned++
      after = scope.reviewId
    }
  }
  await db.transaction((tx) => assertReplyInputsRotated(tx, input))
  return { runId, generation: input.recoveryGeneration, scanned, rotated }
}
