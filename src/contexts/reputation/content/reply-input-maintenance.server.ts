import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { properties } from '#/shared/db/schema/property.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import { lockReviewSourceMutationScope } from '../reviews/review-source-mutation-serialization.server'
import { lockReplyTruthReview } from '../reviews/reply-truth-serialization.server'
import { readReplyInputCheckpoint } from './reply-input-checkpoint.server'

const ids = {
  organizationId: contents.organizationId,
  propertyId: contents.propertyId,
  reviewId: contents.reviewId,
}
type Scope = Pick<typeof contents.$inferSelect, keyof typeof ids>
type PropertyScope = Pick<Scope, 'organizationId' | 'propertyId'>

function listPendingReplyInputScopes(
  db: Pick<Database, 'select'>,
  scope: PropertyScope,
  limit: number,
) {
  return db
    .select(ids)
    .from(contents)
    .where(
      and(
        eq(contents.organizationId, scope.organizationId),
        eq(contents.propertyId, scope.propertyId),
        isNull(contents.replyInputVersion),
      ),
    )
    .orderBy(asc(contents.reviewId))
    .limit(limit)
}

export function listUnrotatedReplyInputs(tx: Tx, runId: string, after: string | null) {
  return tx
    .select(ids)
    .from(contents)
    .where(
      and(
        after == null ? undefined : gt(contents.reviewId, after),
        or(
          isNull(contents.replyInputVersion),
          sql`${contents.replyInputRecoveryRunId} IS DISTINCT FROM ${runId}::uuid`,
        ),
      ),
    )
    .orderBy(asc(contents.reviewId))
    .limit(100)
}

export async function boundReplyInputMaintenance(tx: Tx) {
  await tx.execute(sql`SET LOCAL lock_timeout='5s'`)
  await tx.execute(sql`SET LOCAL statement_timeout='10s'`)
}

/** Always enter through the current Property epoch, even for an old source.
 * A losing backfill must never replace a version supplied by another writer. */
export async function maintainReplyInput(tx: Tx, scope: Scope, recoveryRunId?: string) {
  const [property] = await tx
    .select({ sourceEpoch: properties.sourceEpoch })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, scope.organizationId),
        eq(properties.id, scope.propertyId),
      ),
    )
    .limit(1)
  const binding = {
    organizationId: organizationId(scope.organizationId),
    propertyId: propertyId(scope.propertyId),
    reviewId: reviewId(scope.reviewId),
  }
  if (
    property &&
    !(await lockReviewSourceMutationScope(tx, {
      ...binding,
      sourceEpoch: property.sourceEpoch,
    }))
  ) {
    throw new Error('Property changed during reply input maintenance')
  }
  const review = property && (await lockReplyTruthReview(tx, binding))
  const where = and(
    eq(contents.organizationId, binding.organizationId),
    eq(contents.propertyId, binding.propertyId),
    eq(contents.reviewId, binding.reviewId),
  )
  const version = {
    value: contents.replyInputVersion,
    marker: contents.replyInputRecoveryRunId,
  }
  const [before] = await tx
    .select(version)
    .from(contents)
    .where(where)
    .for('update')
    .limit(1)
  if (!before) return false
  if (!review) throw new Error('Invalid reply input scope')
  if (recoveryRunId === undefined && before.value !== null) return false
  if (recoveryRunId !== undefined && before.marker === recoveryRunId) {
    if (!before.value) throw new Error('Unversioned recovery marker')
    return false
  }
  const [after] = await tx
    .update(contents)
    .set(
      recoveryRunId === undefined
        ? { replyInputVersion: sql`gen_random_uuid()` }
        : { replyInputRecoveryRunId: recoveryRunId },
    )
    .where(
      and(
        where,
        recoveryRunId === undefined ? isNull(contents.replyInputVersion) : undefined,
      ),
    )
    .returning(version)
  if (
    !after?.value ||
    after.value === before.value ||
    after.marker !== (recoveryRunId ?? before.marker)
  ) {
    throw new Error('Reply input rotation failed')
  }
  return true
}

export async function backfillReplyInputs(
  db: Database,
  options: Readonly<PropertyScope & { limit: number; apply: boolean }>,
) {
  const { organizationId, propertyId, limit, apply } = options
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new Error('Invalid backfill limit')
  if (!organizationId || !propertyId)
    throw new Error('Missing reply input property scope')
  const { ready, journalHead } = await readReplyInputCheckpoint(db, 'backfill')
  if (apply && !ready) throw new Error('Reply input checkpoint is incomplete')
  const [property] = await db
    .select({ id: properties.id })
    .from(properties)
    .where(
      and(eq(properties.organizationId, organizationId), eq(properties.id, propertyId)),
    )
    .limit(1)
  if (!property) throw new Error('Invalid reply input property scope')
  const scope = { organizationId, propertyId }
  const candidates = await listPendingReplyInputScopes(db, scope, limit)
  let changed = 0,
    skipped = 0,
    failed = 0
  if (apply) {
    for (const source of candidates) {
      try {
        const wrote = await db.transaction(async (tx) => {
          await boundReplyInputMaintenance(tx)
          return maintainReplyInput(tx, source)
        })
        if (wrote) changed++
        else skipped++
      } catch {
        failed++
        break
      }
    }
  }
  const remaining = apply
    ? (await listPendingReplyInputScopes(db, scope, 1)).length !== 0
    : candidates.length !== 0
  return {
    journalHead,
    ready,
    scanned: apply ? changed + skipped + failed : candidates.length,
    changed,
    skipped,
    failed,
    remaining,
  }
}
