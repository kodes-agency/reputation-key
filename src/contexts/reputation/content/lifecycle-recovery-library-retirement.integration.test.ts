// The isolated restore's reply library retirement step against PostgreSQL.
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { replyScopeEffects } from '#/contexts/reputation/public-api'
import { getEnv } from '#/shared/config/env'
import type { Database } from '#/shared/db'
import { replies } from '#/shared/db/schema/review.schema'
import {
  REPLY_LIBRARY_RETIREMENT_OPERATION,
  type ReplyLibraryRetirementApproval,
} from '#/shared/db/retention/reply-library-retirement-approval'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import { readRestoredJournalHead } from './lifecycle-recovery-library-retirement.server'
import {
  commitRecoveryRun,
  createInvocation,
  FIRST_RUN_ID,
  NOW,
  readExecution,
  reviewIdAt,
  seedReviews,
  TARGET,
  withDisposableRecoveryDatabase,
} from './recovery-maintenance.test-fixtures'

const LEGACY_TUPLE = {
  templateLayer: 'builtin',
  templateRef: 'builtin:P-GEN',
  templateRevision: 1,
  templateWordingKey: 'p-gen-1',
  voiceDigest: 'a'.repeat(64),
  voiceChoices: {
    closing: 1,
    signOff: 0,
    contactSentence: 0,
    emoji: 0,
    includeContact: false,
  },
} as const

const libraryApproval = (journalHead: string): ReplyLibraryRetirementApproval => ({
  operation: REPLY_LIBRARY_RETIREMENT_OPERATION,
  version: 1,
  targetEnvironment: 'closed-beta-v2',
  journalHead,
  releaseRef: 'release-proof',
  decisionRef: 'decision-proof',
  trialRef: 'trial-proof',
  backupVerificationRef: 'backup-proof',
  isolatedRestoreRef: 'restore-proof',
  replayCheckRef: 'replay-proof',
  writerDrainRef: 'drain-proof',
  scope: { kind: 'all' },
  limits: { pageSize: 100, maxPages: 100 },
})

describe('restore reply library retirement (PostgreSQL)', () => {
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

  it('retires library links only under the installed binding and rechecks zero at completion', async () => {
    await withCommittedDatabase(async (db, freshDb) => {
      await seedReviews(db, 0, 2)
      const seedLinked = async (ordinal: number) => {
        const [row] = await db
          .insert(replies)
          .values({
            organizationId: 'recovery-proof',
            reviewId: reviewIdAt(ordinal),
            text: 'Approved words',
            status: 'draft',
            source: 'internal',
            ...LEGACY_TUPLE,
          })
          .returning({ id: replies.id })
        if (!row) throw new Error('The linked reply was not seeded')
        return row.id
      }
      const readReply = async (id: string) =>
        (
          await db
            .select({
              text: replies.text,
              status: replies.status,
              stateRevision: replies.stateRevision,
              publicationCycle: replies.publicationCycle,
              templateRef: replies.templateRef,
              voiceDigest: replies.voiceDigest,
            })
            .from(replies)
            .where(eq(replies.id, id))
        )[0]
      const linked = await seedLinked(1)
      const before = await readReply(linked)
      const approval = libraryApproval(await readRestoredJournalHead(db))
      const writer = {
        retireLegacyLibraryLinks: vi.fn(replyScopeEffects.retireLegacyLibraryLinks),
      }

      // A substituted reference refuses before any row write and keeps the receipt open.
      const refused = createInvocation(db, {
        libraryRetirement: {
          writer,
          fixed: approval,
          supplied: { ...approval, trialRef: 'trial-substituted' },
        },
      })
      refused.createRecoveryRunId.mockReturnValue(FIRST_RUN_ID)
      const admitted = await refused.authority.admit(TARGET)
      await admitted.applyReviewLifecycle()
      const fenced = await commitRecoveryRun(db, admitted)
      expect(await admitted.retireLibraryLinks(fenced)).toMatchObject({
        kind: 'retired',
        run: { outcome: 'refused', code: 'retirement_binding_mismatch', changed: 0 },
      })
      expect(writer.retireLegacyLibraryLinks).not.toHaveBeenCalled()
      await expect(admitted.rotateReplyInputs(fenced)).rejects.toThrow('did not certify')
      await expect(admitted.complete(fenced)).rejects.toThrow('did not certify')
      expect(await readReply(linked)).toEqual(before)

      // The exact binding in a fresh invocation retires only the metadata.
      const resumed = await createInvocation(freshDb, {
        // Preserve the actual order across invocations with the test clock.
        now: new Date(NOW.getTime() + 1_000),
        libraryRetirement: { writer, fixed: approval, supplied: approval },
      }).authority.admit(TARGET)
      const replay = await commitRecoveryRun(freshDb, resumed)
      expect(await resumed.retireLibraryLinks(replay)).toMatchObject({
        kind: 'retired',
        run: { outcome: 'certified', changed: 1, residual: { remaining: 0 } },
      })
      expect(await readReply(linked)).toEqual({
        ...before,
        templateRef: null,
        voiceDigest: null,
      })
      await resumed.rotateReplyInputs(replay)

      // A link that reappears after certification blocks completion; a retry
      // starts again from the beginning and clears it.
      await seedLinked(2)
      await expect(resumed.complete(replay)).rejects.toThrow('legacy library link')
      expect(await resumed.retireLibraryLinks(replay)).toMatchObject({
        run: { outcome: 'certified', changed: 1 },
      })
      await resumed.complete(replay)
      expect(await readExecution(db)).toMatchObject({ state: 'completed' })
      expect(
        (
          await db.execute(sql`
            SELECT subject, outcome, error_code FROM retention_runs
            WHERE subject LIKE 'reply_library.%' ORDER BY started_at, id
          `)
        ).rows,
      ).toEqual([
        {
          subject: 'reply_library.legacy_links_retired:restore',
          outcome: 'failed',
          error_code: 'retirement_binding_mismatch',
        },
        {
          subject: 'reply_library.legacy_links_retired:restore',
          outcome: 'completed',
          error_code: null,
        },
        {
          subject: 'reply_library.legacy_links_retired:restore',
          outcome: 'completed',
          error_code: null,
        },
      ])
    })
  }, 60_000)
})
