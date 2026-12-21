// Scheduled liveness and independent expiry age for local reply selections
// (Property reply voice D). The SQL is proven against PostgreSQL in
// reply-retention-health.integration.test.ts; here the slot arithmetic, the
// run and backlog verdicts and the reading's validation.

import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { Database } from '#/shared/db'
import { RETENTION_SUBJECT_RELEASES } from './evidence'
import { REPLY_SELECTION_EXPIRED_SUBJECT } from './reply-local-selection-retention'
import {
  evaluateReplyRetentionHealth,
  readReplyRetentionHealth,
  replyRetentionProblems,
  retentionSweepSchedule,
  SCHEDULE_CLOCK_GRACE_MS,
  type ReplyRetentionObservation,
  type ScheduledRunRow,
} from './reply-retention-health'

const DAY = 86_400_000
const MINUTE = 60_000
// The retention sweep's registered cadence: daily at 03:00 UTC, 15-minute budget.
const SCHEDULE = retentionSweepSchedule({
  schedule: 'every:86400000,offset:10800000',
  timeoutMs: 900_000,
})
const ACTIVATED_AT = new Date('2026-12-20T12:00:00.000Z')
/** The first scheduled firing after activation. */
const FIRST_SLOT = Date.parse('2026-12-21T03:00:00.000Z')
const DUE = FIRST_SLOT + SCHEDULE.timeoutMs

const at = (iso: string): number => Date.parse(iso)

function observation(
  nowMs: number,
  overrides: Partial<Omit<ReplyRetentionObservation, 'nowMs'>> = {},
): ReplyRetentionObservation {
  return {
    nowMs,
    runs: [],
    unheldDueCount: 0,
    oldestUnheldExpiresAtMs: null,
    heldDueCount: 0,
    oldestHeldExpiresAtMs: null,
    ...overrides,
  }
}

function run(
  startedAtMs: number,
  finishedAtMs: number | null,
  outcome: 'completed' | 'failed' = 'completed',
  errorCode: string | null = null,
): ScheduledRunRow {
  return { startedAtMs, finishedAtMs, outcome, errorCode }
}

const evaluate = (reading: ReplyRetentionObservation) =>
  evaluateReplyRetentionHealth(reading, { activatedAt: ACTIVATED_AT, schedule: SCHEDULE })

describe('retentionSweepSchedule', () => {
  it('reads the daily interval, its offset and the job budget', () => {
    expect(SCHEDULE).toEqual({
      everyMs: DAY,
      offsetMs: 3 * 60 * MINUTE,
      timeoutMs: 900_000,
    })
  })

  it('reads an interval with no offset as offset zero', () => {
    expect(retentionSweepSchedule({ schedule: 'every:3600000', timeoutMs: 1 })).toEqual({
      everyMs: 3_600_000,
      offsetMs: 0,
      timeoutMs: 1,
    })
  })

  it.each([
    'none',
    'cron:0 3 * * *',
    'every:0',
    'every:abc',
    'every:86400000,offset:-1',
    'every:86400000,offset:86400000',
    'every:86400000,delay:5',
    'every:86400000,offset:1,offset:2',
  ])('refuses a cadence it cannot derive a due instant from: %s', (schedule) => {
    expect(() => retentionSweepSchedule({ schedule, timeoutMs: 900_000 })).toThrow(
      /no due instant derives from/,
    )
  })

  it('refuses a missing or non-positive job budget', () => {
    expect(() =>
      retentionSweepSchedule({ schedule: 'every:86400000', timeoutMs: 0 }),
    ).toThrow(/invalid job budget/)
  })
})

describe('scheduled completion', () => {
  it('owes nothing before the first scheduled run after activation and its timeout', () => {
    const health = evaluate(observation(DUE - 1))
    expect(health.run).toBe('not_due')
    expect(replyRetentionProblems(health)).toEqual([])
  })

  it('reports a missing start once the first firing after activation is past its timeout', () => {
    const health = evaluate(observation(DUE + 1))
    expect(health.run).toBe('missing_start')
    expect(replyRetentionProblems(health)).toEqual(['missing_start'])
  })

  it('never counts a run from before activation, even a successful one', () => {
    const health = evaluate(
      observation(DUE + 1, {
        runs: [run(at('2026-12-20T03:00:01Z'), at('2026-12-20T03:01:00Z'))],
      }),
    )
    expect(health.run).toBe('missing_start')
  })

  it('accepts a finished successful scheduled run in the judged slot', () => {
    const health = evaluate(
      observation(DUE + 1, { runs: [run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000)] }),
    )
    expect(health.run).toBe('completed')
    expect(replyRetentionProblems(health)).toEqual([])
  })

  it('reads the initial completed value with no finish as unfinished, not success', () => {
    // openRetentionRun writes outcome 'completed' before any work: a crash after
    // open leaves exactly this row.
    const health = evaluate(
      observation(DUE + 1, { runs: [run(FIRST_SLOT + 5_000, null)] }),
    )
    expect(health.run).toBe('unfinished')
  })

  it('reports a capped run apart from any other failure', () => {
    const capped = evaluate(
      observation(DUE + 1, {
        runs: [
          run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000, 'failed', 'retention_capped'),
        ],
      }),
    )
    const failed = evaluate(
      observation(DUE + 1, {
        runs: [
          run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000, 'failed', 'retention_failed'),
        ],
      }),
    )
    expect(capped.run).toBe('capped')
    expect(failed.run).toBe('failed')
  })

  it('a later start alone cannot clear a failed run', () => {
    const health = evaluate(
      observation(DUE + 30 * MINUTE, {
        runs: [
          run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000, 'failed', 'retention_failed'),
          run(DUE + 20 * MINUTE, null),
        ],
      }),
    )
    expect(health.run).toBe('failed')
  })

  it('clears once a later scheduled attempt in the slot finishes successfully', () => {
    const health = evaluate(
      observation(DUE + 30 * MINUTE, {
        runs: [
          run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000, 'failed', 'retention_failed'),
          run(FIRST_SLOT + 2 * MINUTE, FIRST_SLOT + 3 * MINUTE),
        ],
      }),
    )
    expect(health.run).toBe('completed')
  })

  it('a later failure is not hidden by an earlier success in the window', () => {
    const health = evaluate(
      observation(DUE + 30 * MINUTE, {
        runs: [
          run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000),
          run(
            FIRST_SLOT + 2 * MINUTE,
            FIRST_SLOT + 3 * MINUTE,
            'failed',
            'retention_failed',
          ),
        ],
      }),
    )
    expect(health.run).toBe('failed')
  })

  it('judges the previous slot while the current firing is still within its budget', () => {
    const nextSlot = FIRST_SLOT + DAY
    const health = evaluate(
      observation(nextSlot + 5 * MINUTE, {
        runs: [run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000), run(nextSlot + 1_000, null)],
      }),
    )
    expect(health.run).toBe('completed')
  })

  it('requires a fresh completion each day: yesterday’s success does not cover today', () => {
    const nextSlot = FIRST_SLOT + DAY
    const health = evaluate(
      observation(nextSlot + SCHEDULE.timeoutMs + 1, {
        runs: [run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000)],
      }),
    )
    expect(health.run).toBe('missing_start')
  })

  it('reports a firing still running after its budget as unfinished', () => {
    const nextSlot = FIRST_SLOT + DAY
    const health = evaluate(
      observation(nextSlot + SCHEDULE.timeoutMs + 1, {
        runs: [run(FIRST_SLOT + 5_000, FIRST_SLOT + 60_000), run(nextSlot + 1_000, null)],
      }),
    )
    expect(health.run).toBe('unfinished')
  })

  it('tolerates a worker clock a little behind the database at the slot', () => {
    const health = evaluate(
      observation(DUE + 1, {
        runs: [run(FIRST_SLOT - SCHEDULE_CLOCK_GRACE_MS + 1, FIRST_SLOT + MINUTE)],
      }),
    )
    expect(health.run).toBe('completed')
  })

  it('after a restore, snapshot-era evidence proves nothing until a new scheduled completion', () => {
    const restoredAt = FIRST_SLOT + 10 * DAY + 6 * 60 * MINUTE
    // The newest restored row is days old; the restore's own run is recorded
    // under `reply_selection.expired:restore` and never reaches this reading.
    const restored = evaluate(
      observation(restoredAt, { runs: [run(FIRST_SLOT + 5_000, FIRST_SLOT + MINUTE)] }),
    )
    expect(restored.run).toBe('missing_start')

    const nextSlot = FIRST_SLOT + 11 * DAY
    const recovered = evaluate(
      observation(nextSlot + SCHEDULE.timeoutMs + 1, {
        runs: [run(nextSlot + 1_000, nextSlot + MINUTE)],
      }),
    )
    expect(recovered.run).toBe('completed')
  })
})

describe('independent expiry age', () => {
  it('is clear when no unheld selection is due', () => {
    const health = evaluate(
      observation(DUE + 1, { runs: [run(FIRST_SLOT + 1, FIRST_SLOT + MINUTE)] }),
    )
    expect(health).toMatchObject({
      backlog: 'clear',
      unheldDueCount: 0,
      overdueByMs: null,
    })
  })

  it('allows a due selection until its first permitted scheduled run and timeout', () => {
    const health = evaluate(
      observation(DUE + DAY - 1, {
        runs: [run(FIRST_SLOT + DAY + 1, FIRST_SLOT + DAY + MINUTE)],
        unheldDueCount: 1,
        oldestUnheldExpiresAtMs: FIRST_SLOT + 6 * 60 * MINUTE,
      }),
    )
    expect(health.backlog).toBe('within_deadline')
    expect(replyRetentionProblems(health)).toEqual([])
  })

  it('reports an unheld selection still present past that deadline, even after a successful run', () => {
    const expiresAt = FIRST_SLOT + 6 * 60 * MINUTE
    const deadline = FIRST_SLOT + DAY + SCHEDULE.timeoutMs
    const health = evaluate(
      observation(deadline + 5_000, {
        runs: [run(FIRST_SLOT + DAY + 1, FIRST_SLOT + DAY + MINUTE)],
        unheldDueCount: 2,
        oldestUnheldExpiresAtMs: expiresAt,
      }),
    )
    expect(health).toMatchObject({
      run: 'completed',
      backlog: 'overdue',
      unheldDueCount: 2,
      overdueByMs: 5_000,
    })
    expect(replyRetentionProblems(health)).toEqual(['overdue_backlog'])
  })

  it('gives a selection that expired before activation until the first run after it', () => {
    const health = evaluate(
      observation(DUE - 1, {
        unheldDueCount: 1,
        oldestUnheldExpiresAtMs: at('2026-01-01T00:00:00Z'),
      }),
    )
    expect(health.backlog).toBe('within_deadline')
    expect(
      evaluate(
        observation(DUE + 1, {
          unheldDueCount: 1,
          oldestUnheldExpiresAtMs: at('2026-01-01T00:00:00Z'),
        }),
      ).overdueByMs,
    ).toBe(1)
  })

  it('gives a selection expiring just before a firing until the next one', () => {
    // The sweep cuts off at the worker's start time; within the clock grace the
    // row may miss this firing without being late.
    const health = evaluate(
      observation(DUE + 1, {
        runs: [run(FIRST_SLOT + 1, FIRST_SLOT + MINUTE)],
        unheldDueCount: 1,
        oldestUnheldExpiresAtMs: FIRST_SLOT - 1_000,
      }),
    )
    expect(health.backlog).toBe('within_deadline')
  })

  it('keeps held selections visible apart, and never lets them hide overdue unheld work', () => {
    const health = evaluate(
      observation(DUE + DAY + 1, {
        runs: [run(FIRST_SLOT + DAY + 1, FIRST_SLOT + DAY + MINUTE)],
        unheldDueCount: 1,
        oldestUnheldExpiresAtMs: FIRST_SLOT + MINUTE,
        heldDueCount: 3,
        oldestHeldExpiresAtMs: at('2026-12-01T00:00:00Z'),
      }),
    )
    expect(health).toMatchObject({
      backlog: 'overdue',
      heldDueCount: 3,
      oldestHeldAgeMs: DUE + DAY + 1 - at('2026-12-01T00:00:00Z'),
    })
  })

  it('does not alarm on held selections alone', () => {
    const health = evaluate(
      observation(DUE + 1, {
        runs: [run(FIRST_SLOT + 1, FIRST_SLOT + MINUTE)],
        heldDueCount: 2,
        oldestHeldExpiresAtMs: at('2026-12-01T00:00:00Z'),
      }),
    )
    expect(health.backlog).toBe('clear')
    expect(replyRetentionProblems(health)).toEqual([])
  })

  it('lists a run problem and an overdue backlog together', () => {
    const health = evaluate(
      observation(DUE + 1, {
        unheldDueCount: 1,
        oldestUnheldExpiresAtMs: FIRST_SLOT - DAY,
      }),
    )
    expect(replyRetentionProblems(health)).toEqual(['missing_start', 'overdue_backlog'])
  })
})

describe('readReplyRetentionHealth', () => {
  const dialect = new PgDialect()

  function databaseReturning(row: Record<string, unknown> | undefined) {
    const execute = vi.fn(async (_query: SQL) => ({ rows: row ? [row] : [] }))
    return { db: { execute } as unknown as Database, execute }
  }

  const goodRow = {
    now_ms: DUE + 1,
    runs: [
      {
        startedAtMs: FIRST_SLOT + 1,
        finishedAtMs: FIRST_SLOT + MINUTE,
        outcome: 'completed',
        errorCode: null,
      },
    ],
    unheld_due_count: 0,
    oldest_unheld_expires_at_ms: null,
    held_due_count: 1,
    oldest_held_expires_at_ms: FIRST_SLOT - DAY,
  }

  it('reads only bare scheduled evidence of the released policy, and returns counts and ages', async () => {
    const { db, execute } = databaseReturning(goodRow)
    const health = await readReplyRetentionHealth(db, {
      activatedAt: ACTIVATED_AT,
      schedule: SCHEDULE,
    })

    expect(health).toEqual({
      subject: REPLY_SELECTION_EXPIRED_SUBJECT,
      policyVersion: 14,
      run: 'completed',
      backlog: 'clear',
      unheldDueCount: 0,
      overdueByMs: null,
      heldDueCount: 1,
      oldestHeldAgeMs: DUE + 1 - (FIRST_SLOT - DAY),
    })
    const query = dialect.sqlToQuery(execute.mock.calls[0]![0])
    expect(query.params).toContain(REPLY_SELECTION_EXPIRED_SUBJECT)
    expect(query.params).not.toContain(`${REPLY_SELECTION_EXPIRED_SUBJECT}:operator`)
    expect(query.sql).toContain('run.subject = $')
    expect(query.sql).toContain('run.policy_version >= $')
    expect(query.sql).toContain('released_at IS NULL')
  })

  it('stamps the release policy from the subject ledger', () => {
    const release = RETENTION_SUBJECT_RELEASES.find((entry) =>
      (entry.subjects as readonly string[]).includes(REPLY_SELECTION_EXPIRED_SUBJECT),
    )
    expect(release?.policyVersion).toBe(14)
  })

  it.each([
    ['no row', undefined],
    ['a non-numeric clock', { ...goodRow, now_ms: 'soon' }],
    ['a negative count', { ...goodRow, held_due_count: -1 }],
    ['a held count with no age', { ...goodRow, oldest_held_expires_at_ms: null }],
    [
      'an unheld age with no count',
      { ...goodRow, oldest_unheld_expires_at_ms: FIRST_SLOT },
    ],
    ['runs that are not a list', { ...goodRow, runs: 'none' }],
    [
      'a run with an unknown outcome',
      { ...goodRow, runs: [{ ...goodRow.runs[0], outcome: 'skipped' }] },
    ],
    [
      'a run finishing before it started',
      { ...goodRow, runs: [{ ...goodRow.runs[0], finishedAtMs: FIRST_SLOT - 1 }] },
    ],
  ])('refuses %s rather than reporting health', async (_label, row) => {
    const { db } = databaseReturning(row)
    await expect(
      readReplyRetentionHealth(db, { activatedAt: ACTIVATED_AT, schedule: SCHEDULE }),
    ).rejects.toThrow(/reply retention health/)
  })

  it('refuses an invalid activation instead of reading', async () => {
    const { db, execute } = databaseReturning(goodRow)
    await expect(
      readReplyRetentionHealth(db, {
        activatedAt: new Date(Number.NaN),
        schedule: SCHEDULE,
      }),
    ).rejects.toThrow(/activation/)
    expect(execute).not.toHaveBeenCalled()
  })
})
