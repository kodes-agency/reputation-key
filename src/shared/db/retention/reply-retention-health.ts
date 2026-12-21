// Scheduled retention health of local reply selections (Property reply voice
// D, subject `reply_selection.expired`), read independently of the sweep.
//
// Two separate answers, from one read-only statement:
//
//   - Scheduled liveness. From the first scheduled firing after the rule's
//     recorded activation, every daily slot needs a finished, successful run
//     of the bare subject, stamped with the subject's release policy or later.
//     Only the scheduler writes the bare subject: an operator enqueue, a trial
//     and an isolated restore record `subject:trigger` (evidence.ts), so none
//     of them can stand in for a scheduled pass. The open row's initial
//     `completed` with no finish is still running, never a success. Once a
//     slot's budget has passed, a missing start, an unfinished attempt and a
//     failed or capped run are reported apart. The newest closed run in the
//     slot decides: a later start alone cannot clear a failure.
//   - Expiry age. The earliest due selection with no active legal hold, read
//     over the expiry index regardless of what any run recorded. It is
//     overdue once the first scheduled firing that could delete it, plus the
//     job budget, has passed. Held selections are counted and aged apart and
//     never hide unheld work.
//
// The reading carries the subject name, counts, ages and bounded codes only:
// no review text, Property, tenant or candidate value. A failed or malformed
// read throws; the caller reports the subject as unknown, never as healthy.

import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { RETENTION_SUBJECT_RELEASES } from './evidence'
import { REPLY_SELECTION_EXPIRED_SUBJECT } from './reply-local-selection-retention'

/**
 * How far a worker's clock may sit behind the database's at a firing. A run
 * starting this much before its slot still belongs to it, and a selection
 * expiring this close before a firing may wait for the next one.
 */
export const SCHEDULE_CLOCK_GRACE_MS = 5 * 60_000

/** Newest scheduled runs read; a day has one firing plus its retries. */
const MAX_RUNS_READ = 50

export type RetentionSweepSchedule = Readonly<{
  everyMs: number
  offsetMs: number
  timeoutMs: number
}>

/** What the judged slot's scheduled evidence shows. */
export type ScheduledRunVerdict =
  | 'not_due'
  | 'completed'
  | 'missing_start'
  | 'unfinished'
  | 'failed'
  | 'capped'

export type ExpiryBacklogVerdict = 'clear' | 'within_deadline' | 'overdue'

/** Bounded alarm codes, in reporting order. */
export type RetentionHealthProblem =
  | 'missing_start'
  | 'unfinished'
  | 'failed'
  | 'capped'
  | 'overdue_backlog'

export type ScheduledRunRow = Readonly<{
  startedAtMs: number
  finishedAtMs: number | null
  outcome: 'completed' | 'failed'
  /** Only `retention_capped` is told apart; nothing else of it is reported. */
  errorCode: string | null
}>

export type ReplyRetentionObservation = Readonly<{
  nowMs: number
  /** Scheduled runs of the bare subject at the release policy or later. */
  runs: readonly ScheduledRunRow[]
  unheldDueCount: number
  oldestUnheldExpiresAtMs: number | null
  heldDueCount: number
  oldestHeldExpiresAtMs: number | null
}>

export type ReplyRetentionHealth = Readonly<{
  subject: typeof REPLY_SELECTION_EXPIRED_SUBJECT
  policyVersion: number
  run: ScheduledRunVerdict
  backlog: ExpiryBacklogVerdict
  unheldDueCount: number
  /** How long the oldest unheld selection is past its deletion deadline. */
  overdueByMs: number | null
  heldDueCount: number
  /** Time since the oldest held selection expired. */
  oldestHeldAgeMs: number | null
}>

export type ReplyRetentionHealthInput = Readonly<{
  /** The released rule's recorded activation. Nothing is owed before it. */
  activatedAt: Date
  schedule: RetentionSweepSchedule
  /** Test clock. Production reads the database's transaction time. */
  asOf?: Date
}>

function healthError(detail: string): Error {
  return new Error(`reply retention health: ${detail}`)
}

const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0

/** A registered `every:<ms>[,offset:<ms>]` cadence and the job's budget. */
export function retentionSweepSchedule(
  definition: Readonly<{ schedule: string; timeoutMs: number }>,
): RetentionSweepSchedule {
  const [interval, offset, ...rest] = definition.schedule.split(',')
  const digits = (text: string | undefined): number =>
    text !== undefined && /^\d+$/.test(text) ? Number(text) : Number.NaN
  const everyMs = interval?.startsWith('every:')
    ? digits(interval.slice('every:'.length))
    : Number.NaN
  const offsetMs =
    offset === undefined
      ? 0
      : offset.startsWith('offset:')
        ? digits(offset.slice('offset:'.length))
        : Number.NaN
  if (
    rest.length > 0 ||
    !Number.isSafeInteger(everyMs) ||
    everyMs <= 0 ||
    !isCount(offsetMs) ||
    offsetMs >= everyMs
  ) {
    throw healthError(`no due instant derives from '${definition.schedule}'`)
  }
  if (!Number.isSafeInteger(definition.timeoutMs) || definition.timeoutMs <= 0) {
    throw healthError('invalid job budget')
  }
  return { everyMs, offsetMs, timeoutMs: definition.timeoutMs }
}

function slotAtOrAfter(ms: number, schedule: RetentionSweepSchedule): number {
  const { everyMs, offsetMs } = schedule
  return Math.ceil((ms - offsetMs) / everyMs) * everyMs + offsetMs
}

function slotAtOrBefore(ms: number, schedule: RetentionSweepSchedule): number {
  const { everyMs, offsetMs } = schedule
  return Math.floor((ms - offsetMs) / everyMs) * everyMs + offsetMs
}

/** The newest slot whose budget has passed, or null before the first owed one. */
function judgedSlot(
  nowMs: number,
  firstSlot: number,
  schedule: RetentionSweepSchedule,
): number | null {
  const latest = slotAtOrBefore(nowMs, schedule)
  const judged = nowMs >= latest + schedule.timeoutMs ? latest : latest - schedule.everyMs
  return judged >= firstSlot ? judged : null
}

function runVerdict(
  runs: readonly ScheduledRunRow[],
  slot: number | null,
): ScheduledRunVerdict {
  if (slot === null) return 'not_due'
  const inSlot = runs.filter((row) => row.startedAtMs >= slot - SCHEDULE_CLOCK_GRACE_MS)
  if (inSlot.length === 0) return 'missing_start'
  const newestClosed = inSlot
    .filter((row) => row.finishedAtMs !== null)
    .reduce<ScheduledRunRow | null>(
      (newest, row) =>
        newest === null || row.startedAtMs > newest.startedAtMs ? row : newest,
      null,
    )
  if (newestClosed === null) return 'unfinished'
  if (newestClosed.outcome === 'completed') return 'completed'
  return newestClosed.errorCode === 'retention_capped' ? 'capped' : 'failed'
}

/** Pure verdict over one observation; exported for the slot arithmetic tests. */
export function evaluateReplyRetentionHealth(
  observation: ReplyRetentionObservation,
  input: Omit<ReplyRetentionHealthInput, 'asOf'>,
): ReplyRetentionHealth {
  const { schedule } = input
  const { nowMs } = observation
  const firstSlot = slotAtOrAfter(input.activatedAt.getTime(), schedule)
  const run = runVerdict(observation.runs, judgedSlot(nowMs, firstSlot, schedule))

  const oldestUnheld = observation.oldestUnheldExpiresAtMs
  const deadline =
    oldestUnheld === null
      ? null
      : Math.max(
          slotAtOrAfter(oldestUnheld + SCHEDULE_CLOCK_GRACE_MS, schedule),
          firstSlot,
        ) + schedule.timeoutMs
  const overdue = deadline !== null && nowMs > deadline
  const oldestHeld = observation.oldestHeldExpiresAtMs

  return {
    subject: REPLY_SELECTION_EXPIRED_SUBJECT,
    policyVersion: releasePolicyVersion(),
    run,
    backlog: overdue
      ? 'overdue'
      : observation.unheldDueCount > 0
        ? 'within_deadline'
        : 'clear',
    unheldDueCount: observation.unheldDueCount,
    overdueByMs: overdue ? nowMs - deadline : null,
    heldDueCount: observation.heldDueCount,
    oldestHeldAgeMs: oldestHeld === null ? null : Math.max(0, nowMs - oldestHeld),
  }
}

/** Alarm codes for one reading; empty means healthy or nothing owed yet. */
export function replyRetentionProblems(
  health: ReplyRetentionHealth,
): readonly RetentionHealthProblem[] {
  const run: readonly RetentionHealthProblem[] =
    health.run === 'not_due' || health.run === 'completed' ? [] : [health.run]
  return health.backlog === 'overdue' ? [...run, 'overdue_backlog'] : run
}

/** The policy that released the subject (evidence.ts ledger). */
function releasePolicyVersion(): number {
  const release = RETENTION_SUBJECT_RELEASES.find((entry) =>
    (entry.subjects as readonly string[]).includes(REPLY_SELECTION_EXPIRED_SUBJECT),
  )
  if (!release) throw healthError('subject is not in the release ledger')
  return release.policyVersion
}

/**
 * The Organization legal hold the deletion walk honours
 * (reply-local-selection-retention.ts), over the row aliased `selection`.
 */
const ACTIVE_HOLD = sql.raw(`EXISTS (
  SELECT 1 FROM operational_action_history_legal_holds AS hold
  WHERE hold.organization_id = selection.organization_id
    AND hold.released_at IS NULL
)`)

const EPOCH_MS = (column: string) =>
  sql.raw(`(extract(epoch FROM ${column}) * 1000)::float8`)

function readMs(value: unknown, label: string): number {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n))
    throw healthError(`unreadable ${label}`)
  return Math.round(n)
}

function readOptionalMs(value: unknown, label: string): number | null {
  return value === null || value === undefined ? null : readMs(value, label)
}

function readCount(value: unknown, label: string): number {
  const n = readMs(value, label)
  if (!isCount(n)) throw healthError(`unreadable ${label}`)
  return n
}

function readRun(value: unknown): ScheduledRunRow {
  const row = (value ?? {}) as Record<string, unknown>
  const startedAtMs = readMs(row.startedAtMs, 'run start')
  const finishedAtMs = readOptionalMs(row.finishedAtMs, 'run finish')
  const { outcome, errorCode } = row
  if (outcome !== 'completed' && outcome !== 'failed')
    throw healthError('unknown outcome')
  if (finishedAtMs !== null && finishedAtMs < startedAtMs)
    throw healthError('run finished before it started')
  return {
    startedAtMs,
    finishedAtMs,
    outcome,
    errorCode: errorCode === 'retention_capped' ? 'retention_capped' : null,
  }
}

function readObservation(
  row: Record<string, unknown> | undefined,
): ReplyRetentionObservation {
  if (!row) throw healthError('no reading')
  if (!Array.isArray(row.runs)) throw healthError('unreadable runs')
  const observation: ReplyRetentionObservation = {
    nowMs: readMs(row.now_ms, 'clock'),
    runs: row.runs.map(readRun),
    unheldDueCount: readCount(row.unheld_due_count, 'unheld count'),
    oldestUnheldExpiresAtMs: readOptionalMs(
      row.oldest_unheld_expires_at_ms,
      'unheld age',
    ),
    heldDueCount: readCount(row.held_due_count, 'held count'),
    oldestHeldExpiresAtMs: readOptionalMs(row.oldest_held_expires_at_ms, 'held age'),
  }
  if (
    (observation.unheldDueCount === 0) !==
      (observation.oldestUnheldExpiresAtMs === null) ||
    (observation.heldDueCount === 0) !== (observation.oldestHeldExpiresAtMs === null)
  ) {
    throw healthError('counts and ages disagree')
  }
  return observation
}

/**
 * One read-only statement: the database clock, the newest scheduled runs of
 * the bare subject at the release policy or later, and the due selections'
 * unheld and held counts and oldest expiries over the expiry index.
 */
export async function readReplyRetentionHealth(
  db: Database,
  input: ReplyRetentionHealthInput,
): Promise<ReplyRetentionHealth> {
  if (!(input.activatedAt instanceof Date) || Number.isNaN(input.activatedAt.getTime()))
    throw healthError('invalid activation')
  if (input.asOf !== undefined && Number.isNaN(input.asOf.getTime()))
    throw healthError('invalid clock')
  const policyVersion = releasePolicyVersion()
  const lookbackMs =
    2 * input.schedule.everyMs + input.schedule.timeoutMs + SCHEDULE_CLOCK_GRACE_MS

  const result = await db.execute(sql`
    WITH clock AS (
      SELECT COALESCE(${input.asOf ?? null}::timestamptz, transaction_timestamp()) AS now
    ), runs AS (
      SELECT run.started_at, run.finished_at, run.outcome, run.error_code
      FROM retention_runs AS run, clock
      WHERE run.subject = ${REPLY_SELECTION_EXPIRED_SUBJECT}
        AND run.policy_version >= ${policyVersion}
        AND run.started_at >= clock.now - ${lookbackMs} * interval '1 millisecond'
        AND run.started_at <= clock.now
      ORDER BY run.started_at DESC
      LIMIT ${MAX_RUNS_READ}
    ), due AS (
      SELECT selection.expires_at, ${ACTIVE_HOLD} AS held
      FROM reply_local_selections AS selection, clock
      WHERE selection.expires_at <= clock.now
    )
    SELECT
      ${EPOCH_MS('clock.now')} AS now_ms,
      (
        SELECT COALESCE(json_agg(json_build_object(
          'startedAtMs', ${EPOCH_MS('runs.started_at')},
          'finishedAtMs', ${EPOCH_MS('runs.finished_at')},
          'outcome', runs.outcome,
          'errorCode', runs.error_code
        )), '[]'::json)
        FROM runs
      ) AS runs,
      (SELECT count(*) FILTER (WHERE NOT due.held) FROM due)::int AS unheld_due_count,
      (
        SELECT ${EPOCH_MS('min(due.expires_at) FILTER (WHERE NOT due.held)')} FROM due
      ) AS oldest_unheld_expires_at_ms,
      (SELECT count(*) FILTER (WHERE due.held) FROM due)::int AS held_due_count,
      (
        SELECT ${EPOCH_MS('min(due.expires_at) FILTER (WHERE due.held)')} FROM due
      ) AS oldest_held_expires_at_ms
    FROM clock
  `)
  return evaluateReplyRetentionHealth(
    readObservation(result.rows[0] as Record<string, unknown> | undefined),
    input,
  )
}
