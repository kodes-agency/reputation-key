import { sameGooglePerformanceScope } from './google-performance-authorization-snapshot.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { GoogleConnectionId, OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { ProviderAuthorizationLeaseResult } from '#/shared/provider-ephemeral/authorization-lease'
import type { ProviderContentLeaseDto } from '#/shared/domain/provider-content-lease'
import type {
  GooglePerformanceCompare,
  GooglePerformanceErrorFields,
  GooglePerformancePeriod,
  PropertyGooglePerformanceResultV1,
  PropertyGooglePerformanceResultV2,
  PropertyPerformancePreset,
} from '#/shared/google-contracts/google-performance-report-contract'
import type { GooglePerformanceSourcePort } from '../provider/contracts'
import {
  buildPropertyPerformancePeriod,
  composePropertyGooglePerformanceReport,
} from './google-performance-report.server'
import {
  composePropertyGooglePerformanceReportV2,
  GooglePerformanceReportError,
  type GooglePerformanceComparisonRead,
} from './google-performance-comparison.server'
import {
  confirmedLocalYesterday,
  planGooglePerformancePeriod,
  type GooglePerformancePeriodPlan,
  type LocalDateWindow,
} from '../domain/google-performance-period'
import { isGoogleCallError, googleCallError } from '../domain/google-call-error'
import { sameAuthorizationVectorExceptCredentialGeneration } from '../provider/google-authorization-vector.server'

const CONTENT_TTL_MS = 15 * 60_000
/** The whole read, both Google requests included, ends within this. */
const READ_DEADLINE_MS = 15_000
/**
 * Kept back from the last-year request, so a slow comparison never eats the
 * time re-authorization and the lease need; the current period still shows.
 */
const COMPARISON_RESERVE_MS = 3_000

export type GooglePerformanceAuthorizationSnapshot = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  connectionId: GoogleConnectionId
  locationId: string
  timezone: string
  sourceEpoch: number
  profileVersion: number
  connectionLifecycleVersion: number
  connectionAccessVersion: number
  credentialGeneration: number
  authorizationVector: Readonly<Record<string, string | number | boolean | null>>
  authorizationVectorSha256: string
  /**
   * Lease fence digest: every authorization fact except `credentialGeneration`.
   * A routine token refresh moves the credential generation only, so binding
   * the lease to this digest keeps an open report alive across the refresh.
   */
  authorizationFenceSha256: string
  principalHmacKeyVersion: string
  principalHmac: string
}>

type UnavailablePerformanceResult = Exclude<
  PropertyGooglePerformanceResultV1,
  { status: 'ready' }
>

export type GooglePerformanceAuthorizationResult =
  | Readonly<{
      ok: true
      snapshot: GooglePerformanceAuthorizationSnapshot
      accessToken: string | null
    }>
  | Readonly<{ ok: false; result: UnavailablePerformanceResult }>

export type GooglePerformanceAuthorizer = (
  input: Readonly<{
    actor: AuthContext
    propertyId: PropertyId
    phase: 'before_provider' | 'before_return'
    expected?: GooglePerformanceAuthorizationSnapshot
    requireAccessToken?: boolean
  }>,
) => Promise<GooglePerformanceAuthorizationResult>

export type GetPropertyGooglePerformance = (
  input: Readonly<{
    propertyId: PropertyId
    preset: PropertyPerformancePreset
    actor: AuthContext
    signal?: AbortSignal
  }>,
) => Promise<PropertyGooglePerformanceResultV1>

export type GetPropertyGooglePerformanceV2 = (
  input: Readonly<{
    propertyId: PropertyId
    period: GooglePerformancePeriod
    compare: GooglePerformanceCompare
    actor: AuthContext
    signal?: AbortSignal
  }>,
) => Promise<PropertyGooglePerformanceResultV2>

export type FetchPerformance = (
  input: Parameters<GooglePerformanceSourcePort['fetchReport']>[0],
  actor: AuthContext,
  snapshot: GooglePerformanceAuthorizationSnapshot,
  accessToken: string,
) => ReturnType<GooglePerformanceSourcePort['fetchReport']>

type IssuePerformanceLease = (
  input: Readonly<{
    actor: AuthContext
    snapshot: GooglePerformanceAuthorizationSnapshot
    absoluteDeadlineMs: number
    nowMs: number
  }>,
) => Promise<ProviderAuthorizationLeaseResult>

type PerformanceErrorResult = Extract<
  PropertyGooglePerformanceResultV1,
  { status: 'error' }
>

function errorResult(
  errorCode: PerformanceErrorResult['errorCode'],
  retryable: boolean,
  retryAfterSeconds: number | null = null,
): PerformanceErrorResult {
  return Object.freeze({ status: 'error', errorCode, retryable, retryAfterSeconds })
}

const TIMEZONE_REQUIRED: UnavailablePerformanceResult = Object.freeze({
  status: 'unavailable',
  reason: 'timezone_required',
  action: 'set_timezone',
})

const PERIOD_OUT_OF_RANGE: PropertyGooglePerformanceResultV2 = Object.freeze({
  status: 'error',
  errorCode: 'period_out_of_range',
  retryable: false,
  retryAfterSeconds: null,
})

const COMPARISON_TIMED_OUT: GooglePerformanceComparisonRead = Object.freeze({
  outcome: 'failed',
  failure: Object.freeze({
    errorCode: 'provider_timeout',
    retryable: true,
    retryAfterSeconds: null,
  }),
})

/**
 * Both provider deadlines on this path come from `AbortSignal.timeout`, which
 * aborts with a `TimeoutError` DOMException — not `AbortError`. Recognising
 * only the latter made the dedicated timeout state unreachable and reported
 * every real timeout as a generic outage.
 */
function abortedOrTimedOut(error: unknown): boolean {
  if (
    typeof DOMException !== 'undefined' &&
    error instanceof DOMException &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  ) {
    return true
  }
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  )
}

export function mapProviderError(error: unknown): PerformanceErrorResult {
  if (abortedOrTimedOut(error)) return errorResult('provider_timeout', true)
  if (error instanceof GooglePerformanceReportError) {
    return errorResult('stale_source', true)
  }
  if (!isGoogleCallError(error)) return errorResult('temporarily_unavailable', true)
  const call = googleCallError(error)
  if (
    error.executionAdmissionCode === 'credential_unavailable' ||
    error.executionAdmissionCode === 'runtime_unavailable' ||
    error.executionAdmissionCode === 'authorization_changed'
  ) {
    return errorResult('authorization_stale', true)
  }
  const retryAfterSeconds =
    call.retryAfterMs === null || call.retryAfterMs <= 0
      ? null
      : Math.max(1, Math.ceil(call.retryAfterMs / 1_000))
  switch (call.code) {
    case 'rate_limited':
      return errorResult('rate_limited', true, retryAfterSeconds)
    case 'parse_error':
      return errorResult('malformed_provider_response', false)
    case 'auth_failed':
    case 'permission_denied':
      return errorResult('provider_rejected', false)
    case 'upstream_error':
    case 'unclassified':
      return errorResult('temporarily_unavailable', true, retryAfterSeconds)
  }
}

export function sameSnapshot(
  current: GooglePerformanceAuthorizationSnapshot,
  expected: GooglePerformanceAuthorizationSnapshot,
): boolean {
  return (
    sameGooglePerformanceScope(current, expected) &&
    current.authorizationFenceSha256 === expected.authorizationFenceSha256 &&
    sameAuthorizationVectorExceptCredentialGeneration(
      current.authorizationVector,
      expected.authorizationVector,
    )
  )
}

function providerErrorFields(error: unknown): GooglePerformanceErrorFields {
  const { errorCode, retryable, retryAfterSeconds } = mapProviderError(error)
  return Object.freeze({ errorCode, retryable, retryAfterSeconds })
}

type LiveReadDeps = Readonly<{
  authorize: GooglePerformanceAuthorizer
  fetchReport: FetchPerformance
  issueLease: IssuePerformanceLease
  clock: () => Date
  monotonicNowMs?: () => number
}>

type ReadCaller = Readonly<{
  propertyId: PropertyId
  actor: AuthContext
  signal?: AbortSignal
}>

type SourceReport = Awaited<ReturnType<GooglePerformanceSourcePort['fetchReport']>>

type Refused = Readonly<{ ok: false; result: UnavailablePerformanceResult }>

const refused = (result: UnavailablePerformanceResult): Refused =>
  Object.freeze({ ok: false, result })

type Admitted = Readonly<{
  ok: true
  snapshot: GooglePerformanceAuthorizationSnapshot
  accessToken: string
}>

/** The `before_provider` decision, with the access token the reads use. */
async function admitBeforeProvider(
  deps: LiveReadDeps,
  input: ReadCaller,
): Promise<Admitted | Refused> {
  let initial: GooglePerformanceAuthorizationResult
  try {
    initial = await deps.authorize({
      actor: input.actor,
      propertyId: input.propertyId,
      phase: 'before_provider',
    })
  } catch {
    return refused(errorResult('temporarily_unavailable', true))
  }
  if (!initial.ok) return initial
  if (initial.accessToken === null) {
    return refused(errorResult('temporarily_unavailable', true))
  }
  return { ok: true, snapshot: initial.snapshot, accessToken: initial.accessToken }
}

function fetchWindow(
  deps: LiveReadDeps,
  input: ReadCaller,
  admitted: Admitted,
  window: Readonly<{ startLocalDate: string; endLocalDate: string }>,
  signal: AbortSignal,
): Promise<SourceReport> {
  const { snapshot } = admitted
  return deps.fetchReport(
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
      signal,
    },
    input.actor,
    snapshot,
    admitted.accessToken,
  )
}

/** Aborts at the budget, or when any of the other signals aborts. */
function budgetSignal(
  budgetMs: number,
  ...others: readonly (AbortSignal | undefined)[]
): AbortSignal {
  const linked = others.filter((signal): signal is AbortSignal => signal !== undefined)
  return AbortSignal.any([AbortSignal.timeout(budgetMs), ...linked])
}

type ReadDeadline = Readonly<{ remainingMs: () => number; isPast: () => boolean }>

function readDeadline(deps: LiveReadDeps): ReadDeadline {
  const monotonicNowMs = deps.monotonicNowMs ?? performance.now.bind(performance)
  const deadlineAtMs = monotonicNowMs() + READ_DEADLINE_MS
  return Object.freeze({
    remainingMs: () => Math.max(1, Math.ceil(deadlineAtMs - monotonicNowMs())),
    isPast: () => monotonicNowMs() >= deadlineAtMs,
  })
}

type Published = Readonly<{
  ok: true
  snapshot: GooglePerformanceAuthorizationSnapshot
  retrievedAt: Date
  contentExpiresAt: Date
  lease: ProviderContentLeaseDto
}>

/**
 * After the reads: still inside the deadline, the `before_return` decision on
 * the same authorization, then the lease that bounds the result's life.
 */
async function publishWithinDeadline(
  deps: LiveReadDeps,
  input: ReadCaller,
  initial: GooglePerformanceAuthorizationSnapshot,
  deadline: ReadDeadline,
): Promise<Published | Refused> {
  if (deadline.isPast()) return refused(errorResult('provider_timeout', true))
  let refreshed: GooglePerformanceAuthorizationResult
  try {
    refreshed = await deps.authorize({
      actor: input.actor,
      propertyId: input.propertyId,
      phase: 'before_return',
    })
  } catch {
    return refused(errorResult('temporarily_unavailable', true))
  }
  if (!refreshed.ok) return refreshed
  if (deadline.isPast()) return refused(errorResult('provider_timeout', true))
  if (!sameSnapshot(refreshed.snapshot, initial)) {
    return refused(errorResult('stale_source', true))
  }

  const retrievedAt = deps.clock()
  const contentExpiresAt = new Date(retrievedAt.getTime() + CONTENT_TTL_MS)
  let lease: ProviderAuthorizationLeaseResult
  try {
    lease = await deps.issueLease({
      actor: input.actor,
      snapshot: refreshed.snapshot,
      absoluteDeadlineMs: contentExpiresAt.getTime(),
      nowMs: retrievedAt.getTime(),
    })
  } catch {
    return refused(errorResult('temporarily_unavailable', true))
  }
  if (!lease.ok) return refused(errorResult('temporarily_unavailable', true))
  return {
    ok: true,
    snapshot: refreshed.snapshot,
    retrievedAt,
    contentExpiresAt,
    lease: lease.lease,
  }
}

export function createGetPropertyGooglePerformance(
  deps: LiveReadDeps,
): GetPropertyGooglePerformance {
  return async (input) => {
    const deadline = readDeadline(deps)
    const admitted = await admitBeforeProvider(deps, input)
    if (!admitted.ok) return admitted.result

    let period: ReturnType<typeof buildPropertyPerformancePeriod>
    try {
      period = buildPropertyPerformancePeriod({
        preset: input.preset,
        timezone: admitted.snapshot.timezone,
        now: deps.clock(),
      })
    } catch {
      return TIMEZONE_REQUIRED
    }

    let source: SourceReport
    try {
      const window = {
        startLocalDate: period.priorStartLocalDate,
        endLocalDate: period.currentEndLocalDate,
      }
      const signal = budgetSignal(deadline.remainingMs(), input.signal)
      source = await fetchWindow(deps, input, admitted, window, signal)
    } catch (error) {
      return mapProviderError(error)
    }

    const published = await publishWithinDeadline(
      deps,
      input,
      admitted.snapshot,
      deadline,
    )
    if (!published.ok) return published.result
    try {
      return Object.freeze({
        status: 'ready',
        data: composePropertyGooglePerformanceReport({
          source,
          preset: input.preset,
          timezone: published.snapshot.timezone,
          retrievedAt: published.retrievedAt,
          contentExpiresAt: published.contentExpiresAt,
          authorizationLease: published.lease,
        }),
      })
    } catch (error) {
      return mapProviderError(error)
    }
  }
}

type PlannedRead =
  | Readonly<{ ok: true; plan: GooglePerformancePeriodPlan }>
  | Readonly<{ ok: false; result: PropertyGooglePerformanceResultV2 }>

function planRead(
  input: Readonly<{ period: GooglePerformancePeriod; compare: GooglePerformanceCompare }>,
  timezone: string,
  now: Date,
): PlannedRead {
  let confirmedThroughLocalDate: string
  try {
    confirmedThroughLocalDate = confirmedLocalYesterday(now, timezone)
  } catch {
    return { ok: false, result: TIMEZONE_REQUIRED }
  }
  const outcome = planGooglePerformancePeriod({
    period: input.period,
    compare: input.compare,
    confirmedThroughLocalDate,
  })
  return outcome.status === 'planned'
    ? { ok: true, plan: outcome.plan }
    : { ok: false, result: PERIOD_OUT_OF_RANGE }
}

type SettledRead =
  Readonly<{ ok: true; source: SourceReport }> | Readonly<{ ok: false; error: unknown }>

/** Starts the read now and never rejects, so an abandoned read cannot go unhandled. */
async function settle(read: () => Promise<SourceReport>): Promise<SettledRead> {
  try {
    return { ok: true, source: await read() }
  } catch (error) {
    return { ok: false, error }
  }
}

type WindowReads =
  | Readonly<{
      ok: true
      primary: SourceReport
      secondary: GooglePerformanceComparisonRead | null
    }>
  | Refused

/**
 * The plan's requests: one, or, for last year, two sent together. Last year
 * gets the time left minus `COMPARISON_RESERVE_MS` (none left: not sent) and
 * fails alone; a failed current-period read fails the whole read and abandons
 * last year.
 */
async function readWindows(
  deps: LiveReadDeps,
  input: ReadCaller,
  admitted: Admitted,
  requests: GooglePerformancePeriodPlan['requests'],
  remainingMs: number,
): Promise<WindowReads> {
  const abandon = new AbortController()
  const comparisonBudgetMs = remainingMs - COMPARISON_RESERVE_MS
  const read = (window: LocalDateWindow, signal: AbortSignal) =>
    settle(() => fetchWindow(deps, input, admitted, window, signal))
  const primary = read(requests.primary, budgetSignal(remainingMs, input.signal))
  const secondary =
    requests.secondary === null || comparisonBudgetMs < 1
      ? null
      : read(
          requests.secondary,
          budgetSignal(comparisonBudgetMs, input.signal, abandon.signal),
        )

  const current = await primary
  if (!current.ok) {
    abandon.abort()
    return refused(mapProviderError(current.error))
  }
  if (requests.secondary === null) {
    return { ok: true, primary: current.source, secondary: null }
  }
  const earlier = secondary === null ? null : await secondary
  return {
    ok: true,
    primary: current.source,
    secondary:
      earlier === null
        ? COMPARISON_TIMED_OUT
        : earlier.ok
          ? { outcome: 'returned', source: earlier.source }
          : { outcome: 'failed', failure: providerErrorFields(earlier.error) },
  }
}

/**
 * The Google page's read (ADR 0050 §10, amended 2026-12-01): the chosen period
 * and its comparison, under the same authorization, deadline and lease as V1.
 * Nothing is stored; every change is worked out in request memory.
 */
export function createGetPropertyGooglePerformanceV2(
  deps: LiveReadDeps,
): GetPropertyGooglePerformanceV2 {
  return async (input) => {
    const deadline = readDeadline(deps)
    const admitted = await admitBeforeProvider(deps, input)
    if (!admitted.ok) return admitted.result
    const planned = planRead(input, admitted.snapshot.timezone, deps.clock())
    if (!planned.ok) return planned.result

    const reads = await readWindows(
      deps,
      input,
      admitted,
      planned.plan.requests,
      deadline.remainingMs(),
    )
    if (!reads.ok) return reads.result
    const published = await publishWithinDeadline(
      deps,
      input,
      admitted.snapshot,
      deadline,
    )
    if (!published.ok) return published.result
    try {
      return Object.freeze({
        status: 'ready',
        data: composePropertyGooglePerformanceReportV2({
          period: input.period,
          compare: input.compare,
          timezone: published.snapshot.timezone,
          retrievedAt: published.retrievedAt,
          contentExpiresAt: published.contentExpiresAt,
          authorizationLease: published.lease,
          primary: reads.primary,
          secondary: reads.secondary,
        }),
      })
    } catch (error) {
      return mapProviderError(error)
    }
  }
}
