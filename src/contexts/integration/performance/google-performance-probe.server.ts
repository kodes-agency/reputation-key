// TEMPORARY read-only probe of how far back Google serves Business Profile
// performance data. Two sequential requests of at most 360 days go through the
// normal authorizer, gateway and adapter; only counts and flags leave this
// module, and nothing is stored, logged or traced (ADR 0050 sections 3, 7, 10).
// Deleted with the Performance redesign (W1).
import type { AuthContext } from '#/shared/domain/auth-context'
import type { PropertyId } from '#/shared/domain/ids'
import { addLocalDays, daysBetween, localDateOf } from '#/shared/domain/local-days'
import type { GooglePerformanceSourceReport } from '../provider/contracts'
import {
  mapProviderError,
  sameSnapshot,
  type FetchPerformance,
  type GooglePerformanceAuthorizationSnapshot,
  type GooglePerformanceAuthorizer,
} from './get-property-google-performance.server'
import type {
  GooglePerformanceHistoryMonth,
  GooglePerformanceHistoryProbeResult,
  GooglePerformanceHistoryWindowOutcome,
} from './contracts'

export const HISTORY_WINDOW_DAYS = 360
export const HISTORY_REQUEST_GAP_MS = 300
const HISTORY_REQUEST_TIMEOUT_MS = 15_000

export type HistoryWindow = Readonly<{
  startLocalDate: string
  endLocalDate: string
}>

type SummarizedWindow = HistoryWindow &
  Readonly<{ source: GooglePerformanceSourceReport | null }>

type MonthTally = { datesReturned: number; daysInWindow: number; anyNonZero: boolean }

/** Window A ends at confirmed local yesterday; window B is the 360 days before it. */
export function buildHistoryWindows(
  timezone: string,
  now: Date,
): Readonly<{ windowA: HistoryWindow; windowB: HistoryWindow }> {
  const endA = addLocalDays(localDateOf(now, timezone), -1)
  const startA = addLocalDays(endA, -(HISTORY_WINDOW_DAYS - 1))
  const endB = addLocalDays(startA, -1)
  const startB = addLocalDays(endB, -(HISTORY_WINDOW_DAYS - 1))
  return Object.freeze({
    windowA: Object.freeze({ startLocalDate: startA, endLocalDate: endA }),
    windowB: Object.freeze({ startLocalDate: startB, endLocalDate: endB }),
  })
}

/** Per returned date inside the window: does any metric carry a value above zero. */
function returnedDates(window: SummarizedWindow): ReadonlyMap<string, boolean> {
  const dates = new Map<string, boolean>()
  for (const series of window.source?.series ?? []) {
    for (const point of series.points) {
      if (point.localDate < window.startLocalDate) continue
      if (point.localDate > window.endLocalDate) continue
      dates.set(point.localDate, (dates.get(point.localDate) ?? false) || point.value > 0)
    }
  }
  return dates
}

export function countReturnedDates(window: SummarizedWindow): number {
  return returnedDates(window).size
}

/** Calendar-month summary across windows, oldest month first. Counts and flags only. */
export function summarizeHistoryMonths(
  windows: readonly SummarizedWindow[],
): readonly GooglePerformanceHistoryMonth[] {
  const tallies = new Map<string, MonthTally>()
  const tallyFor = (month: string): MonthTally => {
    const existing = tallies.get(month)
    if (existing) return existing
    const created: MonthTally = { datesReturned: 0, daysInWindow: 0, anyNonZero: false }
    tallies.set(month, created)
    return created
  }
  for (const window of windows) {
    const dayCount = daysBetween(window.startLocalDate, window.endLocalDate) + 1
    for (let offset = 0; offset < dayCount; offset++) {
      tallyFor(addLocalDays(window.startLocalDate, offset).slice(0, 7)).daysInWindow++
    }
    for (const [date, nonZero] of returnedDates(window)) {
      const tally = tallyFor(date.slice(0, 7))
      tally.datesReturned++
      if (nonZero) tally.anyNonZero = true
    }
  }
  return Object.freeze(
    [...tallies.keys()].sort().map((month) => {
      const tally = tallies.get(month)!
      return Object.freeze({ month, ...tally })
    }),
  )
}

export type GooglePerformanceHistoryProbe = (
  input: Readonly<{ propertyId: PropertyId; actor: AuthContext; signal?: AbortSignal }>,
) => Promise<GooglePerformanceHistoryProbeResult>

const defaultWait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

function unavailable(reason: string): GooglePerformanceHistoryProbeResult {
  return Object.freeze({ status: 'unavailable', reason })
}

export function createGooglePerformanceHistoryProbe(
  deps: Readonly<{
    authorize: GooglePerformanceAuthorizer
    fetchReport: FetchPerformance
    clock: () => Date
    wait?: (ms: number) => Promise<void>
  }>,
): GooglePerformanceHistoryProbe {
  const wait = deps.wait ?? defaultWait

  async function fetchWindow(
    window: HistoryWindow,
    actor: AuthContext,
    snapshot: GooglePerformanceAuthorizationSnapshot,
    accessToken: string,
    callerSignal?: AbortSignal,
  ): Promise<
    SummarizedWindow & Readonly<{ outcome: GooglePerformanceHistoryWindowOutcome }>
  > {
    const timeoutSignal = AbortSignal.timeout(HISTORY_REQUEST_TIMEOUT_MS)
    try {
      const source = await deps.fetchReport(
        {
          organizationId: snapshot.organizationId,
          propertyId: snapshot.propertyId,
          connectionId: snapshot.connectionId,
          expectedConnectionLifecycleVersion: snapshot.connectionLifecycleVersion,
          expectedConnectionAccessVersion: snapshot.connectionAccessVersion,
          expectedCredentialGeneration: snapshot.credentialGeneration,
          expectedSourceEpoch: snapshot.sourceEpoch,
          locationId: snapshot.locationId,
          startLocalDate: window.startLocalDate,
          endLocalDate: window.endLocalDate,
          signal: callerSignal
            ? AbortSignal.any([callerSignal, timeoutSignal])
            : timeoutSignal,
        },
        actor,
        snapshot,
        accessToken,
      )
      const summarized = { ...window, source }
      return {
        ...summarized,
        outcome: Object.freeze({
          accepted: true,
          errorCode: null,
          datesReturned: countReturnedDates(summarized),
        }),
      }
    } catch (error) {
      const mapped = mapProviderError(error)
      const errorCode = mapped.status === 'error' ? mapped.errorCode : mapped.reason
      return {
        ...window,
        source: null,
        outcome: Object.freeze({ accepted: false, errorCode, datesReturned: 0 }),
      }
    }
  }

  return async ({ propertyId, actor, signal }) => {
    if (actor.role !== 'AccountAdmin') {
      return Object.freeze({ status: 'refused', reason: 'account_admin_required' })
    }
    let initial: Awaited<ReturnType<GooglePerformanceAuthorizer>>
    try {
      initial = await deps.authorize({ actor, propertyId, phase: 'before_provider' })
    } catch {
      return unavailable('temporarily_unavailable')
    }
    if (!initial.ok) {
      const refusal = initial.result
      return unavailable(
        refusal.status === 'unavailable'
          ? refusal.reason
          : refusal.status === 'error'
            ? refusal.errorCode
            : 'temporarily_unavailable',
      )
    }
    if (initial.accessToken === null) return unavailable('temporarily_unavailable')

    let windows: ReturnType<typeof buildHistoryWindows>
    try {
      windows = buildHistoryWindows(initial.snapshot.timezone, deps.clock())
    } catch {
      return unavailable('timezone_required')
    }
    const { snapshot, accessToken } = initial

    const a = await fetchWindow(windows.windowA, actor, snapshot, accessToken, signal)
    await wait(HISTORY_REQUEST_GAP_MS)
    const b = await fetchWindow(windows.windowB, actor, snapshot, accessToken, signal)

    let refreshed: Awaited<ReturnType<GooglePerformanceAuthorizer>>
    try {
      refreshed = await deps.authorize({ actor, propertyId, phase: 'before_return' })
    } catch {
      return unavailable('temporarily_unavailable')
    }
    if (!refreshed.ok) return unavailable('authorization_stale')
    if (!sameSnapshot(refreshed.snapshot, snapshot)) {
      return unavailable('authorization_stale')
    }

    const months = summarizeHistoryMonths([b, a])
    return Object.freeze({
      status: 'ready',
      windowA: a.outcome,
      windowB: b.outcome,
      months,
      oldestMonthWithAnyNonZero: months.find((month) => month.anyNonZero)?.month ?? null,
      probedAt: deps.clock().toISOString(),
    })
  }
}
