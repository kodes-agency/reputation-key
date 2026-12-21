// The three auxiliary alert reads degrade one by one, and each says so: a read
// that failed hands its alert `monitorAvailable: false`, never a reading that
// looks healthy. (The triage read feeds no alert while
// beta-feedback.triage-backlog is off for the closed beta; it keeps the same
// contract, so the alert can return unchanged.) The real SQL is proven against
// PostgreSQL in src/shared/jobs/infrastructure/repositories/alert-injection.integration.test.ts.

import type pino from 'pino'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Database } from '#/shared/db'
import {
  readReplyRetentionHealth,
  type ReplyRetentionHealth,
} from '#/shared/db/retention/reply-retention-health'
import type { OperationsSnapshot } from '#/shared/health/operations-snapshot'
import { ALERT_AUX_READ_TIMEOUT_MS, createAlertAuxReader } from './alert-aux-reads'
import { ALERT_DEFINITIONS } from './alert-definitions'

vi.mock('#/shared/db/retention/reply-retention-health', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('#/shared/db/retention/reply-retention-health')
  >()),
  readReplyRetentionHealth: vi.fn(),
}))

type RetentionRow = Readonly<{ subject: string; outcome: string }>

/** A database whose retention_runs read answers `retention`; the other two reads fail. */
function databaseAnswering(
  retention: () => Promise<{ rows: readonly RetentionRow[] }>,
): Database {
  const unavailable = () => Promise.reject(new Error('relation is unavailable'))
  return {
    // The retention read is the reader's first `execute`.
    execute: vi.fn().mockImplementationOnce(retention).mockImplementation(unavailable),
    select: () => ({ from: () => ({ where: unavailable }) }),
  } as unknown as Database
}

function reader(db: Database, replySelectionExpiryActivatedAt?: Date) {
  const warn = vi.fn()
  const logger = { warn } as unknown as pino.Logger
  return {
    aux: createAlertAuxReader({
      db,
      logger,
      ...(replySelectionExpiryActivatedAt ? { replySelectionExpiryActivatedAt } : {}),
    }),
    warn,
  }
}

describe('the retention run read', () => {
  it('names the subjects whose latest run failed', async () => {
    const { aux } = reader(
      databaseAnswering(async () => ({
        rows: [
          { subject: 'reviews.purge', outcome: 'failed' },
          { subject: 'guest.feedback', outcome: 'completed' },
        ],
      })),
    )

    expect((await aux.read()).retention).toEqual({
      monitorAvailable: true,
      failedSubjects: ['reviews.purge'],
    })
  })

  it('says the monitor is unavailable when the read fails, and logs why', async () => {
    const failure = new Error('canceling statement due to statement timeout')
    const { aux, warn } = reader(databaseAnswering(() => Promise.reject(failure)))

    expect((await aux.read()).retention).toEqual({
      monitorAvailable: false,
      failedSubjects: [],
    })
    expect(warn).toHaveBeenCalledWith(
      { err: failure },
      '[alert-aux] retention_runs read failed — unavailable fallback',
    )
  })

  it('pages when the read fails: a failed read is not "no failed runs"', async () => {
    const { aux } = reader(
      databaseAnswering(() => Promise.reject(new Error('statement timeout'))),
    )
    const retentionFailure = ALERT_DEFINITIONS.find(
      (definition) => definition.name === 'retention.failure',
    )

    // The alert reads the auxiliary reads only, never the snapshot.
    const event = retentionFailure?.evaluate?.({} as OperationsSnapshot, await aux.read())

    expect(event).toMatchObject({
      name: 'retention.failure',
      severity: 'P1',
      value: -1,
      detail:
        'retention run monitor unavailable — whether the latest sweeps succeeded is unknown',
    })
  })

  it('degrades alone: the other two reads report their own state', async () => {
    const { aux } = reader(databaseAnswering(async () => ({ rows: [] })))

    const observed = await aux.read()

    expect(observed.retention).toEqual({ monitorAvailable: true, failedSubjects: [] })
    expect(observed.betaFeedbackTriage.monitorAvailable).toBe(false)
    expect(observed.reviewAnalysis.monitorAvailable).toBe(false)
  })
})

describe('a read that never answers', () => {
  it('reads as unavailable once the time budget passes', async () => {
    vi.useFakeTimers()
    try {
      const { aux } = reader(databaseAnswering(() => new Promise(() => {})))
      const pending = aux.read()
      await vi.advanceTimersByTimeAsync(ALERT_AUX_READ_TIMEOUT_MS)

      expect((await pending).retention).toEqual({
        monitorAvailable: false,
        failedSubjects: [],
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('scheduled expiry of released subjects', () => {
  const ACTIVATED_AT = new Date('2026-12-20T12:00:00.000Z')
  const healthMock = vi.mocked(readReplyRetentionHealth)
  const noFailedRuns = () => databaseAnswering(async () => ({ rows: [] }))

  const health = (
    overrides: Partial<ReplyRetentionHealth> = {},
  ): ReplyRetentionHealth => ({
    subject: 'reply_selection.expired',
    policyVersion: 14,
    run: 'completed',
    backlog: 'clear',
    unheldDueCount: 0,
    overdueByMs: null,
    heldDueCount: 0,
    oldestHeldAgeMs: null,
    ...overrides,
  })

  afterEach(() => {
    healthMock.mockReset()
  })

  // Until composition passes the released rule's recorded activation, the
  // retention reading and its alert stay exactly as they were.
  it('reads nothing new and adds nothing while no activation is recorded', async () => {
    const { aux } = reader(noFailedRuns())

    const observed = await aux.read()

    expect(healthMock).not.toHaveBeenCalled()
    expect(Object.keys(observed.retention).sort()).toEqual([
      'failedSubjects',
      'monitorAvailable',
    ])
  })

  it('judges the activation against the registered daily schedule and job budget', async () => {
    healthMock.mockResolvedValue(health())
    const { aux } = reader(noFailedRuns(), ACTIVATED_AT)

    const observed = await aux.read()

    expect(healthMock).toHaveBeenCalledWith(expect.anything(), {
      activatedAt: ACTIVATED_AT,
      schedule: { everyMs: 86_400_000, offsetMs: 10_800_000, timeoutMs: 900_000 },
    })
    expect(observed.retention).toEqual({
      monitorAvailable: true,
      failedSubjects: [],
      scheduledExpiry: {
        monitorAvailable: true,
        subjects: [
          {
            subject: 'reply_selection.expired',
            problems: [],
            heldDueCount: 0,
            oldestHeldAgeMs: null,
            overdueByMs: null,
          },
        ],
      },
    })
  })

  it('hands the alert bounded problem codes, with holds kept apart', async () => {
    healthMock.mockResolvedValue(
      health({
        run: 'capped',
        backlog: 'overdue',
        unheldDueCount: 4,
        overdueByMs: 60_000,
        heldDueCount: 2,
        oldestHeldAgeMs: 86_400_000,
      }),
    )
    const { aux } = reader(noFailedRuns(), ACTIVATED_AT)

    expect((await aux.read()).retention.scheduledExpiry?.subjects).toEqual([
      {
        subject: 'reply_selection.expired',
        problems: ['capped', 'overdue_backlog'],
        heldDueCount: 2,
        oldestHeldAgeMs: 86_400_000,
        overdueByMs: 60_000,
      },
    ])
  })

  it('reports an unavailable health read as unknown, without muting the failed-run read', async () => {
    const failure = new Error('canceling statement due to statement timeout')
    healthMock.mockRejectedValue(failure)
    const { aux, warn } = reader(
      databaseAnswering(async () => ({
        rows: [{ subject: 'reviews.purge', outcome: 'failed' }],
      })),
      ACTIVATED_AT,
    )

    const observed = await aux.read()

    expect(observed.retention).toEqual({
      monitorAvailable: true,
      failedSubjects: ['reviews.purge'],
      scheduledExpiry: { monitorAvailable: false, subjects: [] },
    })
    expect(warn).toHaveBeenCalledWith(
      { err: failure },
      '[alert-aux] scheduled retention health read failed — unavailable fallback',
    )
    const retentionFailure = ALERT_DEFINITIONS.find(
      (definition) => definition.name === 'retention.failure',
    )
    expect(
      retentionFailure?.evaluate?.({} as OperationsSnapshot, observed),
    ).toMatchObject({
      value: -1,
    })
  })

  it('reads a health check that never answers as unavailable', async () => {
    vi.useFakeTimers()
    try {
      healthMock.mockReturnValue(new Promise(() => {}))
      const { aux } = reader(noFailedRuns(), ACTIVATED_AT)
      const pending = aux.read()
      await vi.advanceTimersByTimeAsync(ALERT_AUX_READ_TIMEOUT_MS)

      expect((await pending).retention.scheduledExpiry).toEqual({
        monitorAvailable: false,
        subjects: [],
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses an invalid activation when the reader is built', () => {
    expect(() => reader(noFailedRuns(), new Date(Number.NaN))).toThrow(/activation/)
  })
})
