// Local reply selection expiry inside the retention sweep: its own evidence
// subject, labelled by what started the run, and fail-closed wiring.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '#/shared/db'
import type { RetentionRule } from '#/shared/db/retention/execute-retention-rule'

const mockLogger = vi.hoisted(() => ({
  warn: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}))
const binding = vi.hoisted(() =>
  Object.freeze({
    subject: 'reply_selection.expired' as const,
    expire: vi.fn(),
    countResidual: vi.fn(),
  }),
)

vi.mock('#/shared/db/retention/reply-local-selection-retention', () => ({
  REPLY_SELECTION_EXPIRED_SUBJECT: 'reply_selection.expired',
  REPLY_SELECTION_RETENTION: binding,
}))
vi.mock('#/shared/db/retention/execute-retention-rule', () => ({
  executeRetentionRule: vi.fn(async () => ({
    batches: 0,
    rowsDeleted: 0,
    rowsRedacted: 0,
    capped: false,
  })),
}))
vi.mock('#/shared/db/retention/evidence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/shared/db/retention/evidence')>()),
  openRetentionRun: vi.fn(async (_db, subject: string) => `run-${subject}`),
  closeRetentionRun: vi.fn(async () => {}),
}))
vi.mock('#/shared/observability/logger', () => ({
  getLogger: vi.fn(() => mockLogger),
  sanitizeTelemetryValue: vi.fn((value) => value),
}))

import { executeRetentionRule } from '#/shared/db/retention/execute-retention-rule'
import { closeRetentionRun, openRetentionRun } from '#/shared/db/retention/evidence'
import { REPLY_SELECTION_RETENTION } from '#/shared/db/retention/reply-local-selection-retention'
import {
  createRetentionSweepHandler,
  createScheduledRetentionSweepHandler,
} from './retention-sweep.job'

const NOW = new Date('2026-12-16T03:00:00Z')
const db = {} as Database
const RULE: RetentionRule = {
  subject: 'a.old',
  table: 'a_table',
  keyColumns: ['id'],
  tsColumn: 'created_at',
  olderThanMs: 1,
}
const FIRING = { repeatJobKey: 'retention-sweep::daily', data: {} } as never
const ENQUEUED = { data: {} } as never

function expiryResult(overrides: Partial<Record<string, unknown>> = {}) {
  return { batches: 2, deleted: 7, held: 1, capped: false, ...overrides }
}

describe('local reply selection expiry in the sweep', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    binding.expire.mockResolvedValue(expiryResult())
    binding.countResidual.mockResolvedValue({ unheld: 0, held: 1 })
  })

  it('runs on a scheduler firing under the bare subject, before the registry, with counts only', async () => {
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [RULE],
      batchSize: 250,
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await handler(FIRING)

    expect(openRetentionRun).toHaveBeenNthCalledWith(
      1,
      db,
      'reply_selection.expired',
      250,
      NOW,
    )
    expect(binding.expire).toHaveBeenCalledWith(db, { cutoff: NOW, batchSize: 250 })
    expect(binding.countResidual).toHaveBeenCalledWith(db, NOW)
    expect(closeRetentionRun).toHaveBeenNthCalledWith(
      1,
      db,
      'run-reply_selection.expired',
      { finishedAt: NOW, batches: 2, rowsDeleted: 7, outcome: 'completed' },
    )
    expect(vi.mocked(binding.expire).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(executeRetentionRule).mock.invocationCallOrder[0]!,
    )
  })

  it('labels an operator enqueue apart from scheduled evidence', async () => {
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [],
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await handler(ENQUEUED)

    expect(openRetentionRun).toHaveBeenCalledWith(
      db,
      'reply_selection.expired:operator',
      500,
      NOW,
    )
  })

  it('labels the isolated restore apply apart from scheduled evidence', async () => {
    const handler = createRetentionSweepHandler({
      db,
      clock: () => NOW,
      rules: [],
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await handler(FIRING)

    expect(openRetentionRun).toHaveBeenCalledWith(
      db,
      'reply_selection.expired:restore',
      500,
      NOW,
    )
  })

  it('does not run on the explicit apply path until that path installs it', async () => {
    const handler = createRetentionSweepHandler({ db, clock: () => NOW, rules: [RULE] })

    await handler(ENQUEUED)

    expect(binding.expire).not.toHaveBeenCalled()
    expect(openRetentionRun).toHaveBeenCalledTimes(1)
    expect(openRetentionRun).toHaveBeenCalledWith(db, 'a.old', 500, NOW)
  })

  it('fails the installed worker when the binding is missing, with evidence and no deletion', async () => {
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [RULE],
    } as never)

    await expect(handler(FIRING)).rejects.toThrow('reply_selection.expired')

    expect(binding.expire).not.toHaveBeenCalled()
    expect(closeRetentionRun).toHaveBeenCalledWith(db, 'run-reply_selection.expired', {
      finishedAt: NOW,
      outcome: 'failed',
      errorCode: 'retention_unwired',
    })
    expect(executeRetentionRule).toHaveBeenCalledOnce()
  })

  it('refuses a substitute binding that is not the static rule', async () => {
    const substitute = { ...REPLY_SELECTION_RETENTION, expire: vi.fn() }
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [],
      replySelectionRetention: substitute,
    })

    await expect(handler(FIRING)).rejects.toThrow('reply_selection.expired')

    expect(substitute.expire).not.toHaveBeenCalled()
    expect(binding.expire).not.toHaveBeenCalled()
    expect(closeRetentionRun).toHaveBeenCalledWith(
      db,
      'run-reply_selection.expired',
      expect.objectContaining({ outcome: 'failed', errorCode: 'retention_unwired' }),
    )
  })

  it('deletes nothing when the evidence row cannot be opened', async () => {
    vi.mocked(openRetentionRun).mockRejectedValueOnce(new Error('evidence down'))
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [RULE],
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await expect(handler(FIRING)).rejects.toThrow('reply_selection.expired')

    expect(binding.expire).not.toHaveBeenCalled()
    expect(executeRetentionRule).toHaveBeenCalledOnce()
  })

  it('keeps a capped pass failed with retention_capped', async () => {
    binding.expire.mockResolvedValueOnce(expiryResult({ capped: true }))
    binding.countResidual.mockResolvedValueOnce({ unheld: 40, held: 0 })
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [],
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await handler(FIRING)

    expect(closeRetentionRun).toHaveBeenCalledWith(db, 'run-reply_selection.expired', {
      finishedAt: NOW,
      batches: 2,
      rowsDeleted: 7,
      outcome: 'failed',
      errorCode: 'retention_capped',
    })
  })

  it('does not certify a pass that leaves unheld due rows behind', async () => {
    binding.countResidual.mockResolvedValueOnce({ unheld: 1, held: 1 })
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [],
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await handler(FIRING)

    expect(closeRetentionRun).toHaveBeenCalledWith(db, 'run-reply_selection.expired', {
      finishedAt: NOW,
      batches: 2,
      rowsDeleted: 7,
      outcome: 'failed',
      errorCode: 'retention_residual',
    })
  })

  it('completes with only held rows left: a hold defers deletion and is logged apart', async () => {
    binding.countResidual.mockResolvedValueOnce({ unheld: 0, held: 3 })
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [],
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await handler(FIRING)

    expect(closeRetentionRun).toHaveBeenCalledWith(
      db,
      'run-reply_selection.expired',
      expect.objectContaining({ outcome: 'completed' }),
    )
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'reply_selection.expired',
        residualUnheld: 0,
        residualHeld: 3,
      }),
      expect.any(String),
    )
  })

  it('records a failed pass without error text, continues the registry and fails the job', async () => {
    binding.expire.mockRejectedValueOnce(new Error('private detail in SQL'))
    const handler = createScheduledRetentionSweepHandler({
      replyLibraryRetirement: null,
      db,
      clock: () => NOW,
      rules: [RULE],
      replySelectionRetention: REPLY_SELECTION_RETENTION,
    })

    await expect(handler(FIRING)).rejects.toThrow('reply_selection.expired')

    expect(closeRetentionRun).toHaveBeenCalledWith(db, 'run-reply_selection.expired', {
      finishedAt: NOW,
      outcome: 'failed',
      errorCode: 'retention_failed',
    })
    expect(executeRetentionRule).toHaveBeenCalledOnce()
  })
})
