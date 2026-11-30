import { sameGooglePerformanceScope } from './google-performance-authorization-snapshot.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { GoogleConnectionId, OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { ProviderAuthorizationLeaseResult } from '#/shared/provider-ephemeral/authorization-lease'
import type {
  PropertyGooglePerformanceResultV1,
  PropertyPerformancePreset,
} from '#/shared/google-contracts/google-performance-report-contract'
import type { GooglePerformanceSourcePort } from '../provider/contracts'
import {
  buildPropertyPerformancePeriod,
  composePropertyGooglePerformanceReport,
  GooglePerformanceReportError,
} from './google-performance-report.server'
import { isGoogleCallError, googleCallError } from '../domain/google-call-error'
import { sameAuthorizationVectorExceptCredentialGeneration } from '../provider/google-authorization-vector.server'

export const CONTENT_TTL_MS = 15 * 60_000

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

function errorResult(
  errorCode: Extract<PropertyGooglePerformanceResultV1, { status: 'error' }>['errorCode'],
  retryable: boolean,
  retryAfterSeconds: number | null = null,
): Extract<PropertyGooglePerformanceResultV1, { status: 'error' }> {
  return Object.freeze({ status: 'error', errorCode, retryable, retryAfterSeconds })
}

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

export function mapProviderError(error: unknown): UnavailablePerformanceResult {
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

/** The provider call's abort signal: the remaining deadline, plus the caller's own. */
export function providerCallSignal(
  deadlineAtMs: number,
  monotonicNowMs: () => number,
  callerSignal: AbortSignal | undefined,
): AbortSignal {
  const remainingMs = Math.max(1, Math.ceil(deadlineAtMs - monotonicNowMs()))
  const timeoutSignal = AbortSignal.timeout(remainingMs)
  return callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal
}

type ReportLease =
  | Readonly<{
      ok: true
      retrievedAt: Date
      contentExpiresAt: Date
      lease: Extract<ProviderAuthorizationLeaseResult, { ok: true }>['lease']
    }>
  | Readonly<{ ok: false }>

/** Stamps the retrieval time and issues the lease the report is returned under. */
export async function issueReportLease(
  deps: Readonly<{
    clock: () => Date
    issueLease: IssuePerformanceLease
  }>,
  actor: AuthContext,
  snapshot: GooglePerformanceAuthorizationSnapshot,
): Promise<ReportLease> {
  const retrievedAt = deps.clock()
  const contentExpiresAt = new Date(retrievedAt.getTime() + CONTENT_TTL_MS)
  try {
    const lease = await deps.issueLease({
      actor,
      snapshot,
      absoluteDeadlineMs: contentExpiresAt.getTime(),
      nowMs: retrievedAt.getTime(),
    })
    return lease.ok
      ? { ok: true, retrievedAt, contentExpiresAt, lease: lease.lease }
      : { ok: false }
  } catch {
    return { ok: false }
  }
}

export function createGetPropertyGooglePerformance(
  deps: Readonly<{
    authorize: GooglePerformanceAuthorizer
    fetchReport: FetchPerformance
    issueLease: IssuePerformanceLease
    clock: () => Date
    monotonicNowMs?: () => number
  }>,
): GetPropertyGooglePerformance {
  const monotonicNowMs = deps.monotonicNowMs ?? performance.now.bind(performance)
  return async (input) => {
    const deadlineAtMs = monotonicNowMs() + 15_000
    let initial: GooglePerformanceAuthorizationResult
    try {
      initial = await deps.authorize({
        actor: input.actor,
        propertyId: input.propertyId,
        phase: 'before_provider',
      })
    } catch {
      return errorResult('temporarily_unavailable', true)
    }
    if (!initial.ok) return initial.result
    if (initial.accessToken === null) return errorResult('temporarily_unavailable', true)

    const requestedAt = deps.clock()
    let period: ReturnType<typeof buildPropertyPerformancePeriod>
    try {
      period = buildPropertyPerformancePeriod({
        preset: input.preset,
        timezone: initial.snapshot.timezone,
        now: requestedAt,
      })
    } catch {
      return Object.freeze({
        status: 'unavailable',
        reason: 'timezone_required',
        action: 'set_timezone',
      })
    }

    let source: Awaited<ReturnType<GooglePerformanceSourcePort['fetchReport']>>
    try {
      const signal = providerCallSignal(deadlineAtMs, monotonicNowMs, input.signal)
      source = await deps.fetchReport(
        {
          organizationId: initial.snapshot.organizationId,
          propertyId: initial.snapshot.propertyId,
          connectionId: initial.snapshot.connectionId,
          expectedConnectionLifecycleVersion: initial.snapshot.connectionLifecycleVersion,
          expectedConnectionAccessVersion: initial.snapshot.connectionAccessVersion,
          expectedCredentialGeneration: initial.snapshot.credentialGeneration,
          expectedSourceEpoch: initial.snapshot.sourceEpoch,
          locationId: initial.snapshot.locationId,
          startLocalDate: period.priorStartLocalDate,
          endLocalDate: period.currentEndLocalDate,
          signal,
        },
        input.actor,
        initial.snapshot,
        initial.accessToken,
      )
    } catch (error) {
      return mapProviderError(error)
    }
    if (monotonicNowMs() >= deadlineAtMs) return errorResult('provider_timeout', true)

    let refreshed: GooglePerformanceAuthorizationResult
    try {
      refreshed = await deps.authorize({
        actor: input.actor,
        propertyId: input.propertyId,
        phase: 'before_return',
      })
    } catch {
      return errorResult('temporarily_unavailable', true)
    }
    if (!refreshed.ok) return refreshed.result
    if (monotonicNowMs() >= deadlineAtMs) return errorResult('provider_timeout', true)
    if (!sameSnapshot(refreshed.snapshot, initial.snapshot)) {
      return errorResult('stale_source', true)
    }

    const issued = await issueReportLease(deps, input.actor, refreshed.snapshot)
    if (!issued.ok) return errorResult('temporarily_unavailable', true)
    const { retrievedAt, contentExpiresAt } = issued

    try {
      return Object.freeze({
        status: 'ready',
        data: composePropertyGooglePerformanceReport({
          source,
          preset: input.preset,
          timezone: refreshed.snapshot.timezone,
          retrievedAt,
          contentExpiresAt,
          authorizationLease: issued.lease,
        }),
      })
    } catch (error) {
      return mapProviderError(error)
    }
  }
}
