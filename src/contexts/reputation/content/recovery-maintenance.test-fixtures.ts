// Shared PostgreSQL fixtures for the Review lifecycle recovery proofs. Each
// proof owns a migrated disposable database: receipts cannot be deleted, and
// page commits and fresh connections exercise the production safeguards.
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { Pool } from 'pg'
import { vi } from 'vitest'
import { replyScopeEffects } from '#/contexts/reputation/public-api'
import { completeImportsForRestore } from '#/contexts/integration/imports/import-completion.server'
import { createPropertyGoogleBindingStore } from '#/contexts/property/profile/google-binding-store.server'
import { getEnv } from '#/shared/config/env'
import { createDatabase, type Database } from '#/shared/db'
import { applyRecoveryFence } from '#/shared/db/recovery/postgres-recovery-fence'
import { organizationId, propertyId } from '#/shared/domain/ids'
import type { RecoveryFenceInput } from '#/shared/ops/recovery-fence'
import { reviewLifecycleRecoveryExecutions } from '#/shared/db/schema/recovery.schema'
import type {
  RestoreLibraryRetirementBinding,
  RestoreReviewLifecycleRuntimeTarget,
} from '#/shared/ops/restore-verify'
import { dropTestDatabase } from '#/shared/testing/drop-test-database'
import { ensureTestDatabase } from '#/shared/testing/test-db-setup'
import {
  acquireTestLease,
  type TestLease,
  validateTestDatabaseUrl,
} from '#/shared/testing/test-environment-lease'
import { createReviewLifecycleRecoveryAuthorityFactory } from './recovery-maintenance.server'
import {
  createRunReviewSourceContentLifecycle,
  type RunReviewSourceContentLifecycle,
} from './run-source-content-lifecycle.server'
import {
  createReviewLifecycleRecoveryExecutionRepository,
  createReviewLifecycleRecoveryPlanningQuery,
} from './lifecycle-recovery-execution-repository.server'
import { createReviewSourceContentLifecycleStore } from './source-content-lifecycle-store.server'
import { fixHistoryCutoff } from '../sync/review-provider-snapshot-repository.server'

export const NOW = new Date('2026-08-28T10:00:00.000Z')
export const LATER = new Date('2026-08-30T10:00:00.000Z')
export const CREATED_AT = new Date('2026-08-28T08:00:00.000Z')
const PROPERTY_ID = '10000000-0000-4000-8000-000000001000'
export const FIRST_RUN_ID = '10000000-0000-4000-8000-000000002001'
export const NEXT_RUN_ID = '10000000-0000-4000-8000-000000002002'
export const INTERRUPTED = new Error('interrupted after a committed lifecycle page')
export const TARGET: RestoreReviewLifecycleRuntimeTarget = {
  releaseSha: 'a'.repeat(40),
  releaseManifestSha256: 'b'.repeat(64),
  restorePointAt: new Date('2026-08-28T09:00:00.000Z'),
  restoreDatabaseServiceName: 'Postgres-restored-20260828-0900',
  railwayProjectId: 'project-proof',
  railwayEnvironmentId: 'environment-proof',
  operatorId: 'operator@example.invalid',
  correlationId: 'recovery-proof',
}

export const reviewIdAt = (ordinal: number) =>
  `10000000-0000-4000-8000-${String(ordinal).padStart(12, '0')}`

export function createInvocation(
  db: Database,
  options: {
    now?: Date
    interruptAfterPage?: boolean
    libraryRetirement?: RestoreLibraryRetirementBinding | null
  } = {},
) {
  const store = createReviewSourceContentLifecycleStore(db, replyScopeEffects)
  const runLifecycle = vi.fn<RunReviewSourceContentLifecycle>()
  const createRecoveryRunId = vi.fn(() => NEXT_RUN_ID)
  const loadNextRecoveryGeneration = vi.fn(
    createReviewLifecycleRecoveryPlanningQuery(db).loadNextRecoveryGeneration,
  )
  const factory = createReviewLifecycleRecoveryAuthorityFactory({
    clock: () => options.now ?? NOW,
    executions: createReviewLifecycleRecoveryExecutionRepository(db),
    createRecoveryRunId,
    loadNextRecoveryGeneration,
    createRunLifecycle: ({ clock, authorizeApply }) => {
      const run = createRunReviewSourceContentLifecycle({
        store,
        clock,
        ...(authorizeApply === undefined ? {} : { authorizeApply }),
      })
      return async (input) => {
        // The real store has committed before the simulated process interruption.
        runLifecycle.mockImplementation(run)
        const result = await runLifecycle(input)
        if (input.mode === 'apply' && options.interruptAfterPage) throw INTERRUPTED
        return result
      }
    },
  })
  const authority = factory.createAuthority({
    environmentConfirmation: 'closed-beta-v2',
    libraryRetirement: options.libraryRetirement ?? null,
  })
  if (authority.kind !== 'confirmed_apply') throw new Error('apply authority required')
  return { authority, runLifecycle, createRecoveryRunId, loadNextRecoveryGeneration }
}

export async function seedVerification(db: Database, id: string) {
  await db.execute(sql`
    INSERT INTO verification (
      id, identifier, value, "expiresAt", "createdAt", "updatedAt"
    ) VALUES (
      ${id}, 'recovery-proof', 'opaque-proof-value',
      clock_timestamp() + interval '1 hour', clock_timestamp(), clock_timestamp()
    )
  `)
}

export async function seedReviews(db: Database, expired: number, eligible = 0) {
  await seedVerification(db, 'recovery-proof-verification')
  await db.execute(sql`
    INSERT INTO properties (id, organization_id, name, slug, timezone, source_epoch)
    VALUES (${PROPERTY_ID}::uuid, 'recovery-proof', 'Recovery proof',
            'recovery-proof', 'UTC', 1)
  `)
  await db.execute(sql`
    INSERT INTO reviews (
      id, organization_id, property_id, platform, external_id,
      external_location_id, first_fetched_at, source_epoch,
      source_revision, analysis_sequence, source_content_state, created_at,
      updated_at
    )
    SELECT ('10000000-0000-4000-8000-' || lpad(ordinal::text, 12, '0'))::uuid,
           'recovery-proof', ${PROPERTY_ID}::uuid, 'google',
           'provider-review-' || ordinal, 'locations/recovery-proof',
           ${CREATED_AT}::timestamptz, 0, 1, 0, 'active',
           ${CREATED_AT}::timestamptz, ${CREATED_AT}::timestamptz
    FROM generate_series(1, ${expired + eligible}) AS ordinal
  `)
  await db.execute(sql`
    INSERT INTO review_source_contents (
      review_id, organization_id, property_id, platform, external_id,
      external_location_id, reviewer_name, rating, text, reviewed_at,
      source_created_at, first_fetched_at, last_fetched_at,
      content_expires_at, content_hash, source_epoch, source_revision,
      ai_source_byte_length, ai_source_digest,
      created_at, updated_at
    )
    SELECT id, organization_id, property_id, platform, external_id,
           external_location_id, 'Private reviewer', 2, 'Private review text',
           ${CREATED_AT}::timestamptz, ${CREATED_AT}::timestamptz,
           first_fetched_at, ${CREATED_AT}::timestamptz,
           CASE WHEN substring(external_id from 17)::int <= ${expired}
             THEN ${NOW}::timestamptz - interval '1 minute'
             ELSE ${NOW}::timestamptz + interval '1 day' END,
           'content-hash', source_epoch, source_revision,
           19, ${'a'.repeat(64)},
           created_at, updated_at
    FROM reviews WHERE property_id = ${PROPERTY_ID}::uuid
  `)
}

export async function readExecution(db: Database, id = FIRST_RUN_ID) {
  const [row] = await db
    .select()
    .from(reviewLifecycleRecoveryExecutions)
    .where(eq(reviewLifecycleRecoveryExecutions.id, id))
  if (!row) throw new Error('expected durable recovery receipt')
  return row
}

export async function commitRecoveryRun(
  db: Database,
  admitted: Readonly<{ recoveryInput: RecoveryFenceInput }>,
) {
  // Built on the outer database: both methods take the fence transaction.
  const binding = createPropertyGoogleBindingStore(db, replyScopeEffects)
  return applyRecoveryFence(
    db,
    admitted.recoveryInput,
    (tx, now) =>
      completeImportsForRestore(
        tx,
        {
          ensureImportFollowUps: binding.ensureImportFollowUps,
          readReceipt: binding.readReceipt,
          prepareImportSync: (ownerTx, scope) =>
            fixHistoryCutoff(ownerTx, {
              ...scope,
              organizationId: organizationId(scope.organizationId),
              propertyId: propertyId(scope.propertyId),
            }),
        },
        now,
      ),
    replyScopeEffects,
  )
}

/** Runs `proof` on a fresh migrated database with two independent pools. */
export async function withDisposableRecoveryDatabase(
  maintenancePool: Pool,
  proof: (db: Database, freshDb: Database) => Promise<void>,
): Promise<void> {
  const target = new URL(getEnv().DATABASE_URL)
  const database = `${target.pathname.slice(1, 21)}_recovery_${randomUUID().replaceAll('-', '')}`
  target.pathname = `/${database}`
  const url = target.toString()
  validateTestDatabaseUrl(url)
  let lease: TestLease | undefined
  let freshLease: TestLease | undefined
  try {
    await ensureTestDatabase(url)
    lease = await acquireTestLease(url, 2)
    freshLease = await acquireTestLease(url, 2)
    await proof(createDatabase(lease.pool), createDatabase(freshLease.pool))
  } finally {
    await freshLease?.release()
    await lease?.release()
    await dropTestDatabase(maintenancePool, database)
  }
}
