// The restore's binding of the shared retirement pass. Database proof lives in
// recovery-maintenance.integration.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tx } from '#/shared/outbox/commit'
import {
  REPLY_LIBRARY_RETIREMENT_OPERATION,
  type ReplyLibraryRetirementApproval,
} from '#/shared/db/retention/reply-library-retirement-approval'
import { runReplyLibraryRetirement } from '#/shared/db/retention/reply-library-retirement'
import type { RestoreLibraryRetirementBinding } from '#/shared/ops/restore-verify'

const lockAdmittedRun = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./reply-input-recovery.server', () => ({ lockAdmittedRun }))

const {
  assertLibraryRetirementComplete,
  recoveryLibraryRetirementPass,
  UNREADABLE_JOURNAL_HEAD,
} = await import('./lifecycle-recovery-library-retirement.server')

const RECOVERY = Object.freeze({
  recoveryRunId: '10000000-0000-4000-8000-000000002001',
  recoveryGeneration: 3,
  approvalId: 'restore:10000000-0000-4000-8000-000000002001',
  approvalBundleSha256: 'c'.repeat(64),
  recoveryCompletedAt: new Date('2026-08-28T11:00:00.000Z'),
})

const APPROVAL: ReplyLibraryRetirementApproval = Object.freeze({
  operation: REPLY_LIBRARY_RETIREMENT_OPERATION,
  version: 1,
  targetEnvironment: 'closed-beta-v2',
  journalHead: '0174_retire_library_links',
  releaseRef: 'release-2026-12-20',
  decisionRef: 'decision-1',
  trialRef: 'trial-1',
  backupVerificationRef: 'backup-1',
  isolatedRestoreRef: 'restore-1',
  replayCheckRef: 'replay-1',
  writerDrainRef: 'drain-1',
  scope: Object.freeze({ kind: 'all' as const }),
  limits: Object.freeze({ pageSize: 100, maxPages: 100 }),
})

const TX = { execute: vi.fn() } as unknown as Tx

function harness(binding: Partial<RestoreLibraryRetirementBinding> = {}) {
  const writer = { retireLegacyLibraryLinks: vi.fn() }
  const transaction = vi.fn(async (work: (tx: Tx) => Promise<unknown>) => work(TX))
  const evidence = {
    open: vi.fn(async (_subject: string, _batch: number, _at: Date) => 'run-1'),
    close: vi.fn(async () => {}),
  }
  const full: RestoreLibraryRetirementBinding = {
    writer,
    fixed: APPROVAL,
    supplied: APPROVAL,
    ...binding,
  }
  return { writer, transaction, evidence, binding: full }
}

beforeEach(() => {
  lockAdmittedRun.mockClear()
})

describe('restore retirement binding', () => {
  it('admits the run as a restore of this recovery and re-locks it in every transaction', async () => {
    const h = harness()
    const deps = recoveryLibraryRetirementPass({
      recovery: RECOVERY,
      binding: h.binding,
      journalHead: APPROVAL.journalHead,
      evidence: h.evidence,
      transactions: { transaction: h.transaction as never },
      clock: () => new Date('2026-08-28T11:05:00.000Z'),
    })

    expect(deps.approved).toBe(APPROVAL)
    expect(deps.binding).toBe(APPROVAL)
    expect(deps.effects).toBe(h.writer)
    expect(deps.admission).toMatchObject({
      trigger: 'restore',
      recoveryRunId: RECOVERY.recoveryRunId,
      journalHead: APPROVAL.journalHead,
    })
    const admission = deps.admission as { revalidate: (tx: Tx) => Promise<boolean> }
    expect(await admission.revalidate(TX)).toBe(true)
    expect(lockAdmittedRun).toHaveBeenCalledWith(TX, RECOVERY)
  })

  it('loses the admission when the exact recovery run no longer holds', async () => {
    const h = harness()
    lockAdmittedRun.mockRejectedValueOnce(new Error('no exact recovery run'))
    const deps = recoveryLibraryRetirementPass({
      recovery: RECOVERY,
      binding: h.binding,
      journalHead: APPROVAL.journalHead,
      evidence: h.evidence,
      transactions: { transaction: h.transaction as never },
      clock: () => new Date(),
    })

    const run = await runReplyLibraryRetirement(deps)

    expect(run).toMatchObject({ outcome: 'failed', code: 'retirement_admission_lost' })
    expect(h.writer.retireLegacyLibraryLinks).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing approval', { fixed: undefined as never }, 'retirement_unapproved'],
    [
      'a substituted reference',
      { supplied: { ...APPROVAL, trialRef: 'trial-2' } },
      'retirement_binding_mismatch',
    ],
    ['a missing writer', { writer: {} as never }, 'retirement_unwired'],
  ])('refuses %s before any transaction or writer call', async (_label, patch, code) => {
    const h = harness(patch)
    const run = await runReplyLibraryRetirement(
      recoveryLibraryRetirementPass({
        recovery: RECOVERY,
        binding: h.binding,
        journalHead: APPROVAL.journalHead,
        evidence: h.evidence,
        transactions: { transaction: h.transaction as never },
        clock: () => new Date(),
      }),
    )

    expect(run).toMatchObject({ outcome: 'refused', code, changed: 0, residual: null })
    expect(h.transaction).not.toHaveBeenCalled()
    expect(h.writer.retireLegacyLibraryLinks).not.toHaveBeenCalled()
    expect(h.evidence.close).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({ outcome: 'failed', errorCode: code }),
    )
    expect(h.evidence.open.mock.calls[0]![0]).toBe(
      'reply_library.legacy_links_retired:restore',
    )
  })

  it('refuses a restored database whose journal head is not the approved one', async () => {
    const h = harness()
    for (const journalHead of ['0175_later_head', UNREADABLE_JOURNAL_HEAD]) {
      const run = await runReplyLibraryRetirement(
        recoveryLibraryRetirementPass({
          recovery: RECOVERY,
          binding: h.binding,
          journalHead,
          evidence: h.evidence,
          transactions: { transaction: h.transaction as never },
          clock: () => new Date(),
        }),
      )
      expect(run).toMatchObject({
        outcome: 'refused',
        code: 'retirement_target_mismatch',
      })
    }
    expect(h.transaction).not.toHaveBeenCalled()
  })
})

describe('completion check', () => {
  const inspect = (remaining: number) =>
    ({
      execute: vi.fn(async () => ({
        rows: [
          {
            remaining,
            malformed: 0,
            held: 0,
            orphaned: 0,
            active_dependencies: 0,
            voice_only: 0,
          },
        ],
      })),
    }) as unknown as Tx & { execute: ReturnType<typeof vi.fn> }

  it('repeats the independent zero count for a certified retirement', async () => {
    const tx = inspect(0)
    await assertLibraryRetirementComplete(tx, 'certified')
    expect(tx.execute).toHaveBeenCalledOnce()
  })

  it('refuses completion when a link reappeared after certification', async () => {
    await expect(
      assertLibraryRetirementComplete(inspect(1), 'certified'),
    ).rejects.toThrow(/legacy library link/)
  })

  it('leaves an inactive legacy restore unchecked', async () => {
    const tx = inspect(5)
    await assertLibraryRetirementComplete(tx, 'inactive')
    expect(tx.execute).not.toHaveBeenCalled()
  })

  it('refuses any other completion mode', async () => {
    await expect(
      assertLibraryRetirementComplete(inspect(0), 'skipped' as never),
    ).rejects.toThrow(/completion mode/)
  })
})
