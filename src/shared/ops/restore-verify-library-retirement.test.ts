// The isolated restore's reply library retirement step: after the recovery fence
// and verified erasure replay, before input rotation and receipt completion.
import { describe, expect, it, vi } from 'vitest'
import { encodeErasureJournalExport } from '#/shared/db/lifecycle/erasure-journal.server'
import { ZERO_BACKUP_ERASURE_REPLAY_COUNTS } from '#/shared/db/lifecycle/backup-erasure-ledger'
import type { ReplyLibraryRetirementRun } from '#/shared/db/retention/reply-library-retirement'
import type { ReplyLibraryRetirementInspection } from '#/shared/db/retention/reply-library-retirement-inspection'
import type { OperatorContext, OperatorIO } from './operator-command'
import type { RecoveryFenceResult } from './recovery-fence'
import {
  runRestoreVerifyAction,
  type RestoreLibraryRetirementStep,
  type RestoreVerifyDeps,
} from './restore-verify'

const RUN_ID = '10000000-0000-4000-8000-000000000001'

const ENV = {
  RESTORE_MODE: 'isolated',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/restored',
  RESTORE_DATABASE_SERVICE_NAME: 'Postgres-restored-20260825-1015',
  RESTORE_POINT_AT: '2026-07-31T00:00:00.000Z',
  RELEASE_SHA: 'a'.repeat(40),
  RELEASE_MANIFEST_SHA256: 'b'.repeat(64),
} as const

const JOURNAL = encodeErasureJournalExport([], new Date('2026-08-05T00:00:00.000Z'))

const INSPECTION: ReplyLibraryRetirementInspection = Object.freeze({
  remaining: 3,
  malformed: 1,
  held: 1,
  orphaned: 0,
  activeDependencies: 1,
  voiceOnly: 2,
})

const CLEAR: ReplyLibraryRetirementInspection = Object.freeze({
  remaining: 0,
  malformed: 0,
  held: 0,
  orphaned: 0,
  activeDependencies: 0,
  voiceOnly: 0,
})

function run(patch: Partial<ReplyLibraryRetirementRun> = {}): ReplyLibraryRetirementRun {
  return {
    pages: 1,
    visited: 2,
    changed: 2,
    alreadyClear: 0,
    blocked: 0,
    held: 0,
    stale: 0,
    errors: 0,
    capped: false,
    subject: 'reply_library.legacy_links_retired:restore',
    outcome: 'certified',
    code: null,
    residual: CLEAR,
    ...patch,
  }
}

const FENCE: RecoveryFenceResult = {
  id: RUN_ID,
  generation: 1,
  replayed: false,
  counts: {} as RecoveryFenceResult['counts'],
  completedAt: new Date('2026-07-31T00:01:00.000Z'),
}

function memoryIO(): OperatorIO & { outLines: string[]; errLines: string[] } {
  const outLines: string[] = []
  const errLines: string[] = []
  return {
    outLines,
    errLines,
    out: (line) => void outLines.push(line),
    err: (line) => void errLines.push(line),
  }
}

const ctx = (dryRun: boolean): OperatorContext => ({
  operatorId: 'op@example.com',
  correlationId: 'corr-1',
  dryRun,
  decision: {
    allowed: true,
    reason: 'allowed',
    action: 'system:ops',
    policyVersion: 't',
  },
})

function harness(step: RestoreLibraryRetirementStep | Error) {
  const calls: string[] = []
  const retireLibraryLinks = vi.fn(async (result: RecoveryFenceResult) => {
    calls.push(`retire:${result.id}`)
    if (step instanceof Error) throw step
    return step
  })
  const rotateReplyInputs = vi.fn(async (result: RecoveryFenceResult) => {
    calls.push('rotate')
    return { runId: result.id, generation: result.generation, scanned: 0, rotated: 0 }
  })
  const complete = vi.fn(async () => void calls.push('complete'))
  const replayApply = vi.fn(async () => {
    calls.push('replay')
    return {
      verified: true,
      counts: ZERO_BACKUP_ERASURE_REPLAY_COUNTS,
      unreplayedEntryIds: [] as string[],
      heldEntryIds: [] as string[],
    }
  })
  const inspectLibraryRetirement = vi.fn(async () => INSPECTION)
  const inspectRetentionBacklog = vi.fn(async () => ({}))
  const deps: RestoreVerifyDeps = {
    env: ENV,
    confirmation: 'closed-beta-v2',
    clock: () => new Date('2026-11-07T10:00:00.000Z'),
    erasureReplay: {
      journalFile: '/secure/erasure-journal.json',
      readFile: async () => JOURNAL,
      apply: replayApply,
    },
    reviewLifecycle: {
      kind: 'confirmed_apply',
      admit: async () => ({
        recoveryInput: {
          runId: RUN_ID,
          generation: 1,
          sourceReleaseSha: ENV.RELEASE_SHA,
          sourceManifestSha256: ENV.RELEASE_MANIFEST_SHA256,
          restorePointAt: new Date(ENV.RESTORE_POINT_AT),
          operatorId: 'op@example.com',
          correlationId: 'corr-1',
        },
        expired: 0,
        approvalId: 'restore:approval',
        approvalBundleSha256: 'c'.repeat(64),
        reportSha256: 'd'.repeat(64),
        applyReviewLifecycle: async () => {},
        retireLibraryLinks,
        rotateReplyInputs,
        complete,
      }),
    },
    countExpired: async () => 0,
    purgeEvidence: async () => [],
    inspectGoogleImportLifecycle: async () => ({
      expiredItems: 0,
      purgeCandidates: 0,
      unreleasedExpiredReceipts: 0,
    }),
    sweepGoogleImportLifecycle: async () => {},
    inspectRetentionBacklog,
    sweepRetentionBacklog: async () => {},
    inspectLibraryRetirement,
    inspectRecoveryFence: async () => ({}) as never,
    applyRecoveryFence: vi.fn(async () => {
      calls.push('fence')
      return FENCE
    }),
  }
  return {
    deps,
    calls,
    retireLibraryLinks,
    rotateReplyInputs,
    complete,
    inspectLibraryRetirement,
  }
}

describe('restore-verify reply library retirement step', () => {
  it('retires after the fence and verified replay, before rotation and completion', async () => {
    const h = harness({ kind: 'retired', run: run() })
    const io = memoryIO()

    expect(await runRestoreVerifyAction(ctx(false), h.deps, io)).toBe(0)

    expect(h.calls).toEqual(['fence', 'replay', `retire:${RUN_ID}`, 'rotate', 'complete'])
    expect(h.retireLibraryLinks).toHaveBeenCalledWith(FENCE)
    const out = io.outLines.join('\n')
    expect(out).toContain('reply library links retired')
    expect(out).toContain('changed=2')
    expect(out).toContain('remaining=0')
  })

  it.each([
    [
      'refused',
      run({
        outcome: 'refused',
        code: 'retirement_binding_mismatch',
        residual: null,
        pages: 0,
        visited: 0,
        changed: 0,
      }),
    ],
    [
      'failed on a held row',
      run({ outcome: 'failed', code: 'retirement_unresolved', held: 1 }),
    ],
    [
      'failed on a residual',
      run({ outcome: 'failed', code: 'retirement_residual', residual: INSPECTION }),
    ],
    [
      'lost its admission',
      run({ outcome: 'failed', code: 'retirement_admission_lost', residual: null }),
    ],
    // A certified label with a nonzero independent count never passes.
    ['certified with a residual', run({ residual: INSPECTION })],
    ['certified without a count', run({ residual: null })],
  ])('keeps the receipt open when retirement %s', async (_label, result) => {
    const h = harness({ kind: 'retired', run: result })
    const io = memoryIO()

    expect(await runRestoreVerifyAction(ctx(false), h.deps, io)).toBe(1)

    expect(h.rotateReplyInputs).not.toHaveBeenCalled()
    expect(h.complete).not.toHaveBeenCalled()
    expect(io.errLines.join('\n')).toMatch(/FAILED: reply library retirement/)
    expect(io.outLines.join('\n')).not.toContain('reply library links retired')
  })

  it('stops before rotation when the retirement step throws', async () => {
    const h = harness(new Error('writer port missing'))

    await expect(runRestoreVerifyAction(ctx(false), h.deps, memoryIO())).rejects.toThrow(
      'writer port missing',
    )

    expect(h.rotateReplyInputs).not.toHaveBeenCalled()
    expect(h.complete).not.toHaveBeenCalled()
  })

  it('completes a legacy restore with no installed binding but never certifies it', async () => {
    const h = harness({ kind: 'inactive', inspection: INSPECTION })
    const io = memoryIO()

    expect(await runRestoreVerifyAction(ctx(false), h.deps, io)).toBe(0)

    expect(h.calls).toEqual(['fence', 'replay', `retire:${RUN_ID}`, 'rotate', 'complete'])
    const out = io.outLines.join('\n')
    expect(out).toMatch(/reply library retirement inactive/)
    expect(out).toContain('remaining=3')
    expect(out).toMatch(/not certified/)
    expect(out).not.toContain('reply library links retired')
  })

  it('keeps the count out of the earlier static backlog gate', async () => {
    const h = harness({ kind: 'retired', run: run() })
    await runRestoreVerifyAction(ctx(false), h.deps, memoryIO())
    expect(h.inspectLibraryRetirement).not.toHaveBeenCalled()
  })

  it('reports the independent count on a dry run and never retires', async () => {
    const h = harness({ kind: 'retired', run: run() })
    const io = memoryIO()

    expect(await runRestoreVerifyAction(ctx(true), h.deps, io)).toBe(0)

    expect(h.inspectLibraryRetirement).toHaveBeenCalledOnce()
    expect(h.retireLibraryLinks).not.toHaveBeenCalled()
    const out = io.outLines.join('\n')
    expect(out).toContain(
      'reply library links (read-only, not retirement evidence): remaining=3 malformed=1 held=1 orphaned=0 active_dependencies=1 voice_only=2',
    )
  })
})
