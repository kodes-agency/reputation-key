import { replyScopeEffects } from '#/contexts/reputation/public-api'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getEnv } from '#/shared/config/env'
import type { Database } from '#/shared/db'
import { ZERO_BACKUP_ERASURE_REPLAY_COUNTS } from '#/shared/db/lifecycle/backup-erasure-ledger'
import { encodeErasureJournalExport } from '#/shared/db/lifecycle/erasure-journal.server'
import { inspectRecoveryFence } from '#/shared/db/recovery/postgres-recovery-fence'
import {
  recoveryRuns,
  reviewLifecycleRecoveryExecutions,
} from '#/shared/db/schema/recovery.schema'
import {
  runRestoreVerifyAction,
  type RestoreReviewLifecycleRuntimeTarget,
} from '#/shared/ops/restore-verify'
import { readReplyLibraryRetirementReport } from '#/shared/ops/retention-library-retirement-report'
import { collectReviewSourceContentLifecycleReport } from './collect-source-content-lifecycle-report.server'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import { createRunReviewSourceContentLifecycle } from './run-source-content-lifecycle.server'
import { createReviewSourceContentLifecycleStore } from './source-content-lifecycle-store.server'
import {
  commitRecoveryRun,
  CREATED_AT,
  createInvocation,
  FIRST_RUN_ID,
  INTERRUPTED,
  LATER,
  NEXT_RUN_ID,
  NOW,
  readExecution,
  reviewIdAt,
  seedReviews,
  seedVerification,
  TARGET,
  withDisposableRecoveryDatabase,
} from './recovery-maintenance.test-fixtures'

function restoreCommand(
  db: Database,
  invocation: ReturnType<typeof createInvocation>,
  now: Date | (() => Date),
  interruptAfterFence = false,
  afterFence: () => void = () => {},
) {
  const io = { out: vi.fn(), err: vi.fn() }
  const clock = typeof now === 'function' ? now : () => now
  const countExpired = async () => {
    const report = await collectReviewSourceContentLifecycleReport(
      createRunReviewSourceContentLifecycle({
        store: createReviewSourceContentLifecycleStore(db, replyScopeEffects),
        clock,
      }),
      { mode: 'report', batchSize: 100 },
    )
    return report.lifecycle.expired
  }
  const run = () =>
    runRestoreVerifyAction(
      {
        operatorId: TARGET.operatorId,
        correlationId: TARGET.correlationId,
        dryRun: false,
        decision: {
          allowed: true,
          reason: 'allowed',
          action: 'system:ops',
          policyVersion: 'test',
        },
      },
      {
        env: {
          RESTORE_MODE: 'isolated',
          DATABASE_URL: getEnv().DATABASE_URL,
          RELEASE_SHA: TARGET.releaseSha,
          RELEASE_MANIFEST_SHA256: TARGET.releaseManifestSha256,
          RESTORE_POINT_AT: TARGET.restorePointAt.toISOString(),
          RESTORE_DATABASE_SERVICE_NAME: TARGET.restoreDatabaseServiceName,
          RAILWAY_PROJECT_ID: TARGET.railwayProjectId!,
          RAILWAY_ENVIRONMENT_ID: TARGET.railwayEnvironmentId!,
        },
        clock,
        confirmation: 'closed-beta-v2',
        erasureReplay: {
          journalFile: '/secure/erasure-journal.json',
          readFile: async () => encodeErasureJournalExport([], new Date()),
          // An empty journal: this proof is about the Review receipt, not replay.
          apply: async () => ({
            verified: true,
            counts: ZERO_BACKUP_ERASURE_REPLAY_COUNTS,
            unreplayedEntryIds: [],
            heldEntryIds: [],
          }),
        },
        reviewLifecycle: invocation.authority,
        countExpired,
        // This fixture has no import or retention-registry candidates.
        inspectGoogleImportLifecycle: async () => ({
          expiredItems: 0,
          purgeCandidates: 0,
          unreleasedExpiredReceipts: 0,
        }),
        sweepGoogleImportLifecycle: async () => {},
        inspectRetentionBacklog: async () => ({}),
        sweepRetentionBacklog: async () => {},
        inspectLibraryRetirement: () => readReplyLibraryRetirementReport(db),
        inspectRecoveryFence: () => inspectRecoveryFence(db),
        applyRecoveryFence: async (recoveryInput) => {
          const result = await commitRecoveryRun(db, { recoveryInput })
          afterFence()
          if (interruptAfterFence) throw INTERRUPTED
          return result
        },
        purgeEvidence: async () => [],
      },
      io,
    )
  return { run, countExpired, io }
}

describe('typed-confirmation recovery receipt discovery (PostgreSQL)', () => {
  let maintenance: TestLease

  beforeAll(async () => {
    maintenance = await acquireTestLease(getEnv().DATABASE_URL)
  })
  afterAll(async () => {
    await maintenance?.release()
  })

  const withCommittedDatabase = (
    proof: (db: Database, freshDb: Database) => Promise<void>,
  ) => withDisposableRecoveryDatabase(maintenance.pool, proof)

  it('rotates survivors once across an interrupted restore and rechecks the markers at completion', async () => {
    await withCommittedDatabase(async (db, freshDb) => {
      await seedReviews(db, 0, 3)
      await db.execute(sql`UPDATE review_source_contents
        SET content_expires_at = GREATEST(content_expires_at, clock_timestamp() + interval '1 day')`)
      const read = async () =>
        (
          await db.execute<{
            version: string
            marker: string | null
            expiry: string
          }>(sql`SELECT
          reply_input_version AS version,reply_input_recovery_run_id AS marker,content_expires_at::text AS expiry
          FROM review_source_contents ORDER BY review_id`)
        ).rows
      const old = await read()
      await db.execute(sql`
        WITH inserted AS (INSERT INTO replies(review_id,organization_id,text,status,source,reply_language_tag,origin_kind,origin_input_version,origin_selection_id)
          SELECT review_id,organization_id,'Approved words','draft','internal','en-Latn','local',reply_input_version,gen_random_uuid()
          FROM review_source_contents RETURNING *)
        INSERT INTO reply_local_selections (selection_id,organization_id,property_id,review_id,reply_id,input_version,route,choice,expires_at)
          SELECT i.origin_selection_id,i.organization_id,c.property_id,c.review_id,i.id,c.reply_input_version,'rating','{"version":1,"wordingId":"fixture"}',c.content_expires_at
          FROM inserted i JOIN review_source_contents c USING (review_id,organization_id)
      `)
      const countSelections = async () =>
        (await db.execute(sql`SELECT 1 FROM reply_local_selections`)).rows.length
      expect(await countSelections()).toBe(3)
      const first = createInvocation(db)
      first.createRecoveryRunId.mockReturnValue(FIRST_RUN_ID)
      const approval = await first.authority.admit(TARGET)
      await approval.applyReviewLifecycle()
      const recovery = await commitRecoveryRun(db, approval)
      await expect(approval.complete(recovery)).rejects.toThrow('retirement step')
      await approval.retireLibraryLinks(recovery)
      await expect(approval.complete(recovery)).rejects.toThrow('rotation')
      await expect(
        approval.rotateReplyInputs({ ...recovery, generation: recovery.generation + 1 }),
      ).rejects.toThrow('tuple')
      await db.execute(sql`CREATE FUNCTION fail_rotation_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          RAISE EXCEPTION 'synthetic rollback';
        END $$`)
      await db.execute(sql`CREATE TRIGGER stop_rotation_test AFTER UPDATE ON review_source_contents
        FOR EACH ROW WHEN (NEW.review_id = '10000000-0000-4000-8000-000000000002'::uuid)
        EXECUTE FUNCTION fail_rotation_test()`)
      await expect(approval.rotateReplyInputs(recovery)).rejects.toMatchObject({
        cause: expect.objectContaining({ message: 'synthetic rollback' }),
      })
      const partial = await read()
      expect(partial[0]?.marker).toBe(FIRST_RUN_ID)
      expect(partial[0]?.version).not.toEqual(old[0]?.version)
      expect(await countSelections()).toBe(2)
      expect(partial.slice(1)).toEqual(old.slice(1))
      await db.execute(sql`DROP TRIGGER stop_rotation_test ON review_source_contents`)
      const resumed = await createInvocation(freshDb).authority.admit(TARGET)
      const replay = await commitRecoveryRun(freshDb, resumed)
      await resumed.retireLibraryLinks(replay)
      const evidence = await resumed.rotateReplyInputs(replay)
      expect(evidence).toMatchObject({
        rotated: 2,
        generation: replay.generation,
        runId: replay.id,
      })
      expect(await countSelections()).toBe(0)
      expect(
        (
          await db.execute(
            sql`SELECT 1 FROM replies WHERE text='Approved words' AND origin_kind='local'`,
          )
        ).rows,
      ).toHaveLength(3)
      const rotated = await read()
      expect(rotated[0]).toEqual(partial[0])
      expect(rotated.map((row) => row.expiry)).toEqual(old.map((row) => row.expiry))
      rotated.forEach((row, i) => {
        expect(row.marker).toBe(FIRST_RUN_ID)
        expect(row.version).not.toEqual(old[i]?.version)
      })
      expect(await resumed.rotateReplyInputs(replay)).toMatchObject({ rotated: 0 })
      expect(await read()).toEqual(rotated)
      await db.execute(sql`UPDATE review_source_contents SET reply_input_recovery_run_id=gen_random_uuid()
        WHERE review_id=${reviewIdAt(3)}::uuid`)
      await expect(resumed.complete(replay)).rejects.toThrow('rotation')
      expect(await resumed.rotateReplyInputs(replay)).toMatchObject({ rotated: 1 })
      await resumed.complete(replay)
      await expect(resumed.rotateReplyInputs(replay)).rejects.toThrow(
        'has no exact recovery run',
      )
      const second = await createInvocation(db).authority.admit({
        ...TARGET,
        restorePointAt: new Date('2026-08-28T09:30:00Z'),
      })
      await second.applyReviewLifecycle()
      const next = await commitRecoveryRun(db, second)
      await second.retireLibraryLinks(next)
      expect(await second.rotateReplyInputs(next)).toMatchObject({ rotated: 3 })
      expect((await read()).every((row) => row.marker === NEXT_RUN_ID)).toBe(true)
      await second.complete(next)
    })
  }, 60_000)

  it('resumes a committed checkpoint in a fresh invocation with its frozen evidence', async () => {
    await withCommittedDatabase(async (db, freshDb) => {
      await seedReviews(db, 101, 1)
      const first = createInvocation(db, { interruptAfterPage: true })
      first.createRecoveryRunId.mockReturnValue(FIRST_RUN_ID)
      const admitted = await first.authority.admit(TARGET)
      await expect(admitted.applyReviewLifecycle()).rejects.toBe(INTERRUPTED)
      expect(await freshDb.select().from(recoveryRuns)).toEqual([])
      const checkpointed = await readExecution(freshDb)
      expect(checkpointed).toMatchObject({
        state: 'applying',
        pages: 1,
        scanned: 100,
        rowsRedacted: 100,
        reportExpired: 101,
        checkpointCreatedAt: CREATED_AT,
        checkpointReviewId: reviewIdAt(100),
        errorCode: 'review_lifecycle_apply_failed',
        operatorId: TARGET.operatorId,
        correlationId: TARGET.correlationId,
        approverIdentity: TARGET.operatorId,
      })

      const fresh = createInvocation(freshDb, { now: LATER })
      const resumed = await fresh.authority.admit({
        ...TARGET,
        operatorId: 'fresh-confirmer@example.invalid',
        correlationId: 'fresh-invocation',
      })
      expect(resumed).toMatchObject({
        recoveryInput: admitted.recoveryInput,
        expired: 101,
        approvalId: admitted.approvalId,
        approvalBundleSha256: admitted.approvalBundleSha256,
        reportSha256: admitted.reportSha256,
      })
      expect(fresh.createRecoveryRunId).not.toHaveBeenCalled()
      expect(fresh.loadNextRecoveryGeneration).not.toHaveBeenCalled()
      expect(fresh.runLifecycle).not.toHaveBeenCalled()
      await resumed.applyReviewLifecycle()
      expect(fresh.runLifecycle).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          mode: 'apply',
          checkpoint: expect.objectContaining({
            evaluatedAt: NOW.toISOString(),
            after: { createdAt: CREATED_AT.toISOString(), reviewId: reviewIdAt(100) },
          }),
        }),
      )
      expect(fresh.runLifecycle).toHaveBeenCalledTimes(3)
      expect(fresh.runLifecycle).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ mode: 'apply' }),
      )
      expect(fresh.runLifecycle.mock.calls[1]![0].checkpoint).toBeUndefined()
      expect(fresh.runLifecycle.mock.calls[2]![0].checkpoint?.evaluatedAt).toBe(
        LATER.toISOString(),
      )
      expect(await readExecution(db)).toMatchObject({
        state: 'lifecycle_applied',
        pages: 2,
        scanned: 102,
        rowsRedacted: 101,
        reportExpired: 101,
        checkpointCreatedAt: null,
        checkpointReviewId: null,
        reportSha256: checkpointed.reportSha256,
        evaluatedAt: NOW,
        errorCode: null,
      })
      const content = await db.execute(sql`
        SELECT count(*)::int AS retained,
               min(review_id::text) AS review_id FROM review_source_contents
      `)
      expect(content.rows).toEqual([{ retained: 0, review_id: null }])

      const recovery = await commitRecoveryRun(freshDb, resumed)
      expect(recovery).toMatchObject({
        id: FIRST_RUN_ID,
        generation: checkpointed.recoveryGeneration,
        replayed: false,
      })
      expect(recovery.counts.verificationTokensInvalidated).toBeGreaterThanOrEqual(1)
      expect((await db.execute(sql`SELECT id FROM verification`)).rows).toEqual([])
      await resumed.retireLibraryLinks(recovery)
      await resumed.complete(recovery)
      expect(await readExecution(db)).toMatchObject({
        id: FIRST_RUN_ID,
        recoveryGeneration: checkpointed.recoveryGeneration,
        state: 'completed',
        recoveryReplayed: false,
        operatorId: TARGET.operatorId,
        correlationId: TARGET.correlationId,
        approverIdentity: TARGET.operatorId,
      })
      expect(await db.select().from(recoveryRuns)).toEqual([
        expect.objectContaining({
          id: FIRST_RUN_ID,
          generation: checkpointed.recoveryGeneration,
          operatorId: TARGET.operatorId,
          correlationId: TARGET.correlationId,
        }),
      ])
      expect(await db.select().from(reviewLifecycleRecoveryExecutions)).toHaveLength(1)
    })
  }, 180_000)

  it('replays a committed fence in a fresh invocation and completes its original receipt', async () => {
    await withCommittedDatabase(async (db, freshDb) => {
      await seedReviews(db, 1)
      const first = createInvocation(db)
      first.createRecoveryRunId.mockReturnValue(FIRST_RUN_ID)
      const admitted = await first.authority.admit(TARGET)
      await admitted.applyReviewLifecycle()
      const applied = await readExecution(db)
      expect(applied).toMatchObject({
        state: 'lifecycle_applied',
        pages: 1,
        rowsRedacted: 1,
      })

      const recovery = await commitRecoveryRun(db, admitted)
      expect(recovery).toMatchObject({ id: FIRST_RUN_ID, replayed: false })
      expect(recovery.counts.verificationTokensInvalidated).toBeGreaterThanOrEqual(1)
      expect(await readExecution(freshDb)).toEqual(applied)
      expect(await freshDb.select().from(recoveryRuns)).toEqual([
        expect.objectContaining({
          id: FIRST_RUN_ID,
          generation: applied.recoveryGeneration,
          operatorId: TARGET.operatorId,
          correlationId: TARGET.correlationId,
        }),
      ])
      await seedVerification(db, 'recovery-proof-after-fence')
      const fresh = createInvocation(freshDb, { now: LATER })
      const resumed = await fresh.authority.admit({
        ...TARGET,
        operatorId: 'another-confirmer@example.invalid',
        correlationId: 'after-fence-interruption',
      })
      expect(resumed.recoveryInput).toEqual(admitted.recoveryInput)
      expect(resumed.expired).toBe(1)
      expect(resumed.reportSha256).toBe(admitted.reportSha256)
      await resumed.applyReviewLifecycle()
      expect(fresh.runLifecycle).toHaveBeenCalledExactlyOnceWith({
        mode: 'apply',
        batchSize: 100,
        applyConfirmation: 'apply-review-source-content-lifecycle-v1',
      })
      expect(fresh.createRecoveryRunId).not.toHaveBeenCalled()
      expect(fresh.loadNextRecoveryGeneration).not.toHaveBeenCalled()
      expect(await readExecution(db)).toEqual(applied)
      const replay = await commitRecoveryRun(freshDb, resumed)
      expect(replay).toMatchObject({
        id: recovery.id,
        generation: recovery.generation,
        replayed: true,
      })
      expect(replay.counts.verificationTokensInvalidated).toBe(
        recovery.counts.verificationTokensInvalidated + 1,
      )
      expect((await db.execute(sql`SELECT id FROM verification`)).rows).toEqual([])
      await resumed.retireLibraryLinks(replay)
      await resumed.complete(replay)
      expect(await readExecution(db)).toMatchObject({
        state: 'completed',
        recoveryReplayed: true,
        id: FIRST_RUN_ID,
        recoveryGeneration: recovery.generation,
        operatorId: TARGET.operatorId,
        correlationId: TARGET.correlationId,
        approverIdentity: TARGET.operatorId,
      })
      expect(await db.select().from(recoveryRuns)).toEqual([
        expect.objectContaining({
          id: FIRST_RUN_ID,
          generation: recovery.generation,
          operatorId: TARGET.operatorId,
          correlationId: TARGET.correlationId,
        }),
      ])
      expect(await db.select().from(reviewLifecycleRecoveryExecutions)).toHaveLength(1)
    })
  }, 180_000)

  it.each(['page', 'fence', 'catchup', 'expiry-during-fence'] as const)(
    'drains Reviews expiring after a committed %s interruption through restore-verify',
    async (interruption) => {
      await withCommittedDatabase(async (db, freshDb) => {
        await seedReviews(db, 101, 2)
        // A newly expired row lies before the saved cursor; another remains live.
        await db.execute(sql`
        UPDATE review_source_contents SET content_expires_at = ${NOW}::timestamptz + interval '1 day'
        WHERE review_id = ${reviewIdAt(1)}::uuid
      `)
        await db.execute(sql`
        UPDATE review_source_contents SET content_expires_at = ${LATER}::timestamptz + interval '1 day'
        WHERE review_id = ${reviewIdAt(103)}::uuid
      `)
        const first = createInvocation(db, {
          interruptAfterPage: interruption === 'page',
        })
        first.createRecoveryRunId.mockReturnValue(FIRST_RUN_ID)
        if (interruption === 'expiry-during-fence') {
          let now = NOW
          const command = restoreCommand(
            db,
            first,
            () => now,
            false,
            () => {
              now = LATER
            },
          )
          expect(await command.run()).toBe(1)
          expect(command.io.err).toHaveBeenCalledWith(
            expect.stringContaining('2 expired-content row(s) remain'),
          )
        } else {
          await expect(
            restoreCommand(db, first, NOW, interruption !== 'page').run(),
          ).rejects.toBe(INTERRUPTED)
        }
        const interrupted = await readExecution(freshDb)
        expect(interrupted).toMatchObject({
          state: interruption === 'page' ? 'applying' : 'lifecycle_applied',
          evaluatedAt: NOW,
          reportExpired: 100,
          ...(interruption === 'page'
            ? { checkpointReviewId: reviewIdAt(100), pages: 1 }
            : {}),
        })

        if (interruption === 'catchup') {
          const catchup = createInvocation(freshDb, {
            now: LATER,
            interruptAfterPage: true,
          })
          await expect(restoreCommand(freshDb, catchup, LATER).run()).rejects.toBe(
            INTERRUPTED,
          )
          expect(await readExecution(db)).toMatchObject({
            state: 'lifecycle_applied',
            pages: interrupted.pages,
            rowsRedacted: interrupted.rowsRedacted,
            evaluatedAt: NOW,
            errorCode: 'review_lifecycle_apply_failed',
          })
        }

        const fresh = createInvocation(freshDb, { now: LATER })
        const command = restoreCommand(freshDb, fresh, LATER)
        expect(await command.countExpired()).toBe(
          interruption === 'page' ? 3 : interruption === 'catchup' ? 1 : 2,
        )
        expect(await command.run()).toBe(0)
        expect(command.io.err).not.toHaveBeenCalled()
        expect(await command.countExpired()).toBe(0)
        expect(await readExecution(db)).toMatchObject({
          state: 'completed',
          evaluatedAt: NOW,
          reportExpired: 100,
          reportSha256: interrupted.reportSha256,
          approvalBundleSha256: interrupted.approvalBundleSha256,
          checkpointCreatedAt: null,
          checkpointReviewId: null,
          recoveryReplayed: interruption !== 'page',
        })
        expect(
          (await db.execute(sql`SELECT review_id::text FROM review_source_contents`))
            .rows,
        ).toEqual([{ review_id: reviewIdAt(103) }])
        expect(
          (
            await db.execute(sql`
          SELECT count(*)::int AS reviews,
                 count(*) FILTER (WHERE source_content_state = 'source_expired')::int AS expired
          FROM reviews
        `)
          ).rows,
        ).toEqual([{ reviews: 103, expired: 102 }])
        expect(await db.select().from(recoveryRuns)).toEqual([
          expect.objectContaining({
            id: FIRST_RUN_ID,
            generation: interrupted.recoveryGeneration,
          }),
        ])
        expect(await db.select().from(reviewLifecycleRecoveryExecutions)).toHaveLength(1)
        expect(fresh.createRecoveryRunId).not.toHaveBeenCalled()
        expect(fresh.loadNextRecoveryGeneration).not.toHaveBeenCalled()
      })
    },
    180_000,
  )

  it('excludes a completed receipt and admits a distinct restore with a new generation', async () => {
    await withCommittedDatabase(async (db, freshDb) => {
      await seedReviews(db, 1)
      const first = createInvocation(db)
      first.createRecoveryRunId.mockReturnValue(FIRST_RUN_ID)
      const admitted = await first.authority.admit(TARGET)
      await admitted.applyReviewLifecycle()
      const fenced = await commitRecoveryRun(db, admitted)
      await admitted.retireLibraryLinks(fenced)
      await admitted.complete(fenced)
      const completed = await readExecution(db)

      const fresh = createInvocation(freshDb, { now: LATER })
      const next = await fresh.authority.admit({
        ...TARGET,
        restorePointAt: new Date('2026-08-29T09:00:00.000Z'),
      })
      expect(next.recoveryInput).toMatchObject({
        runId: NEXT_RUN_ID,
        generation: completed.recoveryGeneration + 1,
      })
      expect(next.expired).toBe(0)
      expect(next.approvalId).not.toBe(admitted.approvalId)
      expect(fresh.createRecoveryRunId).toHaveBeenCalledOnce()
      expect(fresh.loadNextRecoveryGeneration).toHaveBeenCalledOnce()
      expect(fresh.runLifecycle.mock.calls.map(([input]) => input.mode)).toEqual([
        'report',
        'shadow',
        'report',
        'shadow',
      ])
      expect(await readExecution(db)).toEqual(completed)
      expect(await readExecution(db, NEXT_RUN_ID)).toMatchObject({
        state: 'applying',
        pages: 0,
        rowsRedacted: 0,
      })
    })
  }, 180_000)

  it('refuses changed restore targets while preserving the active receipt and content', async () => {
    await withCommittedDatabase(async (db, freshDb) => {
      await seedReviews(db, 1)
      const first = createInvocation(db)
      first.createRecoveryRunId.mockReturnValue(FIRST_RUN_ID)
      await first.authority.admit(TARGET)
      const before = await readExecution(db)
      const changes: Partial<RestoreReviewLifecycleRuntimeTarget>[] = [
        { releaseSha: 'c'.repeat(40) },
        { releaseManifestSha256: 'd'.repeat(64) },
        { restorePointAt: new Date('2026-08-28T09:01:00.000Z') },
        { restoreDatabaseServiceName: 'Postgres-another-restore' },
        { railwayProjectId: 'another-project' },
        { railwayEnvironmentId: 'another-environment' },
      ]
      for (const change of changes) {
        const fresh = createInvocation(freshDb, { now: LATER })
        await expect(fresh.authority.admit({ ...TARGET, ...change })).rejects.toThrow(
          'wrong_target',
        )
        expect(fresh.runLifecycle).not.toHaveBeenCalled()
        expect(fresh.createRecoveryRunId).not.toHaveBeenCalled()
        expect(fresh.loadNextRecoveryGeneration).not.toHaveBeenCalled()
        expect(await readExecution(db)).toEqual(before)
      }
      const content = await db.execute(sql`
        SELECT review.source_content_state, source.text AS cached_text
        FROM reviews AS review JOIN review_source_contents AS source ON source.review_id = review.id
        WHERE review.id = ${reviewIdAt(1)}::uuid
      `)
      expect(content.rows).toEqual([
        {
          source_content_state: 'active',
          cached_text: 'Private review text',
        },
      ])
    })
  }, 180_000)
})
