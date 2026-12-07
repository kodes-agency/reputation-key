/**
 * One line per route and quota policy per minute for the admission refusals the
 * Google egress gateway sees in this process. A route that runs on two lanes
 * (the bulk and the priority Reviews reads) is counted per lane, so a starved
 * priority lane is not averaged away by bulk pacing.
 *
 * Our own pacing refusals (`quota_exhausted`, `in_flight_exhausted`) are a
 * normal outcome while an import fills a connection's allowance, so the gateway
 * logs each of them at debug. This module is what keeps them visible: a minute
 * that had at least one refusal writes ONE info line (attempts, refusals by
 * code and by quota bucket, ratio), and the same line is written at WARN once refusals were over
 * half of the attempts in each of the last five consecutive minutes. A minute
 * without a refusal writes nothing; a minute without attempts ends the streak.
 */

const MINUTE_MS = 60_000
/** Consecutive minutes over the ratio before the summary line is a WARN. */
const REFUSAL_STREAK_MINUTES = 5
/** Closing a minute waits this long past its end for calls still in flight. */
const CLOSE_GRACE_MS = 1_000

type SummaryFields = Readonly<Record<string, unknown>>

export type GoogleRefusalSummaryLogger = Readonly<{
  warn: (fields: SummaryFields, message: string) => void
  info?: (fields: SummaryFields, message: string) => void
}>

type RouteWindow = {
  routeKey: string
  quotaPolicyId: string
  /** The minute (epoch ms of its start) being counted. */
  minute: number
  attempts: number
  refusals: number
  byCode: Record<string, number>
  /** Quota refusals by the bucket that refused: the project's or a connection's. */
  byBucket: Record<string, number>
}

export type GoogleAdmissionLane = Readonly<{
  routeKey: string
  quotaPolicyId: string
}>

type RouteStreak = Readonly<{ lastMinute: number; overMinutes: number }>

export type GoogleRefusalSummary = Readonly<{
  /**
   * Counts one attempt at admission on a route and the quota policy it was
   * admitted under; `refusalCode` is null when it was admitted. For a quota
   * refusal `refusedBucket` says which bucket refused, which is how a refusal
   * by the project-wide bucket is told from a connection's own pacing.
   */
  record: (
    lane: GoogleAdmissionLane,
    refusalCode: string | null,
    refusedBucket?: string,
  ) => void
  /** Closes every minute that has ended. Called by the timer; exposed for tests. */
  flush: () => void
}>

function startOfMinute(ms: number): number {
  return Math.floor(ms / MINUTE_MS) * MINUTE_MS
}

function ratioOf(window: RouteWindow): number {
  return Math.round((window.refusals / window.attempts) * 100) / 100
}

/** A minute is "over" when refusals were more than half of its attempts. */
function isOverHalf(window: RouteWindow): boolean {
  return window.refusals * 2 > window.attempts
}

function nextStreak(previous: RouteStreak | undefined, window: RouteWindow): RouteStreak {
  const continues =
    previous !== undefined && previous.lastMinute === window.minute - MINUTE_MS
  const overMinutes = isOverHalf(window) ? (continues ? previous.overMinutes : 0) + 1 : 0
  return { lastMinute: window.minute, overMinutes }
}

export function createGoogleRefusalSummary(deps: {
  nowMs: () => number
  logger: GoogleRefusalSummaryLogger
}): GoogleRefusalSummary {
  const windows = new Map<string, RouteWindow>()
  const streaks = new Map<string, RouteStreak>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const close = (laneKey: string, window: RouteWindow): void => {
    const streak = nextStreak(streaks.get(laneKey), window)
    streaks.set(laneKey, streak)
    if (window.refusals === 0) return
    const fields = {
      surface: 'google-egress-gateway',
      stage: 'refusal-summary',
      routeKey: window.routeKey,
      quotaPolicyId: window.quotaPolicyId,
      minuteStart: new Date(window.minute).toISOString(),
      attempts: window.attempts,
      refusals: window.refusals,
      refusalsByCode: { ...window.byCode },
      refusalsByBucket: { ...window.byBucket },
      refusedRatio: ratioOf(window),
    }
    if (streak.overMinutes >= REFUSAL_STREAK_MINUTES) {
      deps.logger.warn(
        { ...fields, overHalfMinutes: streak.overMinutes },
        'Google admission refused over half of the calls for five minutes running',
      )
      return
    }
    deps.logger.info?.(fields, 'Google admission refusals in the last minute')
  }

  const schedule = (): void => {
    // Only a minute with a refusal has a line to write; clean minutes are
    // dropped when the route's next call arrives, so admitted-only traffic
    // never holds a timer.
    if (timer !== undefined) return
    if (![...windows.values()].some((window) => window.refusals > 0)) return
    const now = deps.nowMs()
    const delay = startOfMinute(now) + MINUTE_MS - now + CLOSE_GRACE_MS
    // Unref'd: a quiet minute must never keep a worker or a test alive.
    timer = setTimeout(() => {
      timer = undefined
      flush()
    }, delay)
    timer.unref()
  }

  const flush = (): void => {
    const currentMinute = startOfMinute(deps.nowMs())
    for (const [laneKey, window] of windows) {
      if (window.minute >= currentMinute) continue
      windows.delete(laneKey)
      close(laneKey, window)
    }
    schedule()
  }

  return Object.freeze({
    record: ({ routeKey, quotaPolicyId }, refusalCode, refusedBucket) => {
      const laneKey = `${routeKey}|${quotaPolicyId}`
      const minute = startOfMinute(deps.nowMs())
      const open = windows.get(laneKey)
      if (open !== undefined && open.minute < minute) {
        windows.delete(laneKey)
        close(laneKey, open)
      }
      const window = windows.get(laneKey) ?? {
        routeKey,
        quotaPolicyId,
        minute,
        attempts: 0,
        refusals: 0,
        byCode: {},
        byBucket: {},
      }
      window.attempts += 1
      if (refusalCode !== null) {
        window.refusals += 1
        window.byCode[refusalCode] = (window.byCode[refusalCode] ?? 0) + 1
        if (refusedBucket !== undefined) {
          window.byBucket[refusedBucket] = (window.byBucket[refusedBucket] ?? 0) + 1
        }
      }
      windows.set(laneKey, window)
      schedule()
    },
    flush,
  })
}
