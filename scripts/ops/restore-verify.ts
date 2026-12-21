// Operator CLI (BQC-7.8): restore VERIFY — the restore drill's
// purge-before-serving proof, run INSIDE the isolated restored environment
// (runbook §8, docs/operations/backup-and-lifecycle.md). This is the step
// after ops:restore-preflight: the environment booted in isolated mode
// (RESTORE_MODE=isolated; worker down; web capabilities deny fail-closed)
// now runs every current retention lifecycle, invalidates restored authority,
// fences unpublished effects, and records a durable cell recovery generation.
//
//   - Hard gates: RESTORE_MODE=isolated in this env, an attested loopback
//     or exact Railway PITR sibling DATABASE_URL, and no Redis, queue or
//     bucket setting — refusal happens before the harness opens anything.
//   - All work runs IN-PROCESS through the production repository/handler
//     paths — never a BullMQ enqueue; the drill has no worker and no queue.
//   - Erasure replay: journal=<file> names the local erasure journal export;
//     apply re-applies it through applyRestoreResurrectionFence and refuses
//     without it.
//   - Reply library retirement: composition's installed binding only. After
//     verified replay the admitted recovery runs the shared pass (or, with no
//     binding, only counts); a dry run reports the independent count.
//
// The restore-only apply path requires the typed beta environment name;
// the confirmation is logged with the operator and time before mutation.
//
// Usage:
//   pnpm ops restore-verify --operator <id> journal=<file>            — dry-run report
//   pnpm ops restore-verify --operator <id> journal=<file> --reason <text> --apply --yes closed-beta-v2
//
// Requires DATABASE_URL (pointed at the ISOLATED restore target) and
// RESTORE_MODE=isolated. Policy-evaluated like every operator command (the
// decision is printed, not stored). Cutover afterwards = pin the printed recovery run/generation,
// UNSET RESTORE_MODE, and redeploy; normal PITR sibling boot re-verifies it.

import { readFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { getEnv } from '../../src/shared/config/env'
import {
  RESTORE_VERIFY_PURGE_SUBJECT,
  RESTORE_VERIFY_SPEC,
  runRestoreVerifyAction,
  type RestoreVerifyEvidenceRow,
} from '../../src/shared/ops/restore-verify'
import {
  applyRecoveryFence,
  inspectRecoveryFence,
} from '../../src/shared/db/recovery/postgres-recovery-fence'
import { createRetentionSweepHandler } from '../../src/shared/jobs/retention-sweep.job'
import {
  installedLibraryRetirement,
  RETENTION_RULES,
} from '../../src/composition/retention-rules'
import { readReplyLibraryRetirementReport } from '../../src/shared/ops/retention-library-retirement-report'
import { countRetentionRuleCandidates } from '../../src/shared/db/retention/execute-retention-rule'
import { retentionRuleCutoff } from '../../src/shared/db/retention/retention-cutoff'
import {
  collectReviewSourceContentLifecycleReport,
  REVIEW_SOURCE_CONTENT_LIFECYCLE_MAX_BATCH_SIZE,
} from '../../src/contexts/reputation/public-api'
import { reputationReplyScopeEffects } from '../../src/composition/reply-scope-effects'
import {
  composeRightsReplayers,
  rightsReplayRefusal,
} from '../../src/composition/rights-executors'
import { applyRestoreResurrectionFence } from '../../src/shared/db/lifecycle/backup-erasure-ledger'
import { loadNotificationRightsReplayers } from '../../src/contexts/feed/public-api'
import { runOperatorCommand } from './operator-command'

async function main(): Promise<void> {
  const result = await runOperatorCommand(RESTORE_VERIFY_SPEC, async (ctx, args, io) => {
    const env = getEnv()
    const { container } = ctx
    // The same installed retirement binding as the scheduled worker; null keeps
    // a legacy, inactive restore. No argument or environment value supplies it.
    const reviewLifecycle = container.reviewMaintenanceRuntime.recovery.createAuthority({
      environmentConfirmation: ctx.dryRun ? undefined : args.yes,
      libraryRetirement: installedLibraryRetirement(),
    })

    const retentionHandler = createRetentionSweepHandler({
      db: container.db,
      clock: container.clock,
      rules: RETENTION_RULES,
    })
    return runRestoreVerifyAction(
      ctx,
      {
        env,
        confirmation: args.yes,
        clock: container.clock,
        erasureReplay: {
          journalFile:
            args.positionals.find((token) => token.startsWith('journal='))?.slice(8) ??
            null,
          readFile: (path) => readFile(path, 'utf8'),
          refusal: (entries) =>
            rightsReplayRefusal(entries, {
              auditPseudonymSecret: env.AUDIT_PSEUDONYM_SECRET,
            }),
          apply: async (input) => {
            const replayers = composeRightsReplayers({
              db: container.db,
              now: container.clock,
              auditPseudonymSecret: env.AUDIT_PSEUDONYM_SECRET,
              notificationReplayers: await loadNotificationRightsReplayers(),
            })
            return container.db.transaction((tx) =>
              applyRestoreResurrectionFence(tx, { ...input, replayers }),
            )
          },
        },
        reviewLifecycle,
        countExpired: async () => {
          const report = await collectReviewSourceContentLifecycleReport(
            container.reviewMaintenanceRuntime.runSourceContentLifecycle,
            {
              mode: 'report',
              batchSize: REVIEW_SOURCE_CONTENT_LIFECYCLE_MAX_BATCH_SIZE,
            },
          )
          return report.lifecycle.expired
        },
        inspectGoogleImportLifecycle: () =>
          container.integrationMaintenanceRuntime.imports.inspectBacklog(),
        sweepGoogleImportLifecycle: async () => {
          await container.integrationWorkerRuntime.sweepImportLifecycle()
        },
        inspectRetentionBacklog: async () => {
          const now = container.clock()
          return Object.fromEntries(
            await Promise.all(
              RETENTION_RULES.map(
                async (rule) =>
                  [
                    rule.subject,
                    await countRetentionRuleCandidates(
                      container.db,
                      rule,
                      retentionRuleCutoff(rule, now),
                    ),
                  ] as const,
              ),
            ),
          )
        },
        sweepRetentionBacklog: async () => {
          await retentionHandler({} as never)
        },
        inspectLibraryRetirement: () => readReplyLibraryRetirementReport(container.db),
        inspectRecoveryFence: () => inspectRecoveryFence(container.db),
        applyRecoveryFence: (input) =>
          applyRecoveryFence(
            container.db,
            input,
            container.integrationWorkerRuntime.completeImportsForRestore,
            reputationReplyScopeEffects,
          ),
        purgeEvidence: async (): Promise<ReadonlyArray<RestoreVerifyEvidenceRow>> => {
          const rows = await container.db.execute(sql`
            SELECT subject, rows_deleted, outcome, started_at
            FROM retention_runs
            WHERE subject = ${RESTORE_VERIFY_PURGE_SUBJECT}
            ORDER BY started_at DESC
            LIMIT 5
          `)
          return rows.rows.map((row) => {
            const r = row as {
              subject: string
              rows_deleted: number
              outcome: string
              started_at: Date | string
            }
            return {
              subject: r.subject,
              rowsDeleted: r.rows_deleted,
              outcome: r.outcome,
              startedAt:
                r.started_at instanceof Date
                  ? r.started_at.toISOString()
                  : String(r.started_at),
            }
          })
        },
      },
      io,
    )
  })
  process.exit(result.exitCode)
}

main().catch((err) => {
  console.error('ops:restore-verify failed', err)
  process.exit(1)
})
