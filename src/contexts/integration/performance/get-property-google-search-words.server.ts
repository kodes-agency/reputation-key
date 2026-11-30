import type { AuthContext } from '#/shared/domain/auth-context'
import type { PropertyId } from '#/shared/domain/ids'
import { localDateOf } from '#/shared/domain/local-days'
import type { ProviderAuthorizationLeaseResult } from '#/shared/provider-ephemeral/authorization-lease'
import {
  GOOGLE_SEARCH_WORDS_LOOK_BACK_MONTHS,
  type GoogleSearchWordRowV1,
  type PropertyGoogleSearchWordsReportV1,
  type PropertyGoogleSearchWordsResultV1,
} from '#/shared/google-contracts/google-search-words-contract'
import type {
  GoogleSearchKeywordCount,
  GoogleSearchKeywordsSourcePort,
  GoogleSearchKeywordsSourceReport,
} from '../provider/contracts'
import {
  mapProviderError,
  sameSnapshot,
  type GooglePerformanceAuthorizationResult,
  type GooglePerformanceAuthorizationSnapshot,
  type GooglePerformanceAuthorizer,
} from './get-property-google-performance.server'

const CONTENT_TTL_MS = 15 * 60_000
const PROVIDER_DEADLINE_MS = 15_000
/** A comparison that fails this way costs the comparison only, never the read. */
const DEGRADABLE_COMPARISON_ERRORS: ReadonlySet<string> = new Set([
  'rate_limited',
  'malformed_provider_response',
  'temporarily_unavailable',
])

export type GetPropertyGoogleSearchWords = (
  input: Readonly<{
    propertyId: PropertyId
    /** `YYYY-MM`; omitted means the latest month Google has published. */
    month?: string
    actor: AuthContext
    signal?: AbortSignal
  }>,
) => Promise<PropertyGoogleSearchWordsResultV1>

export type FetchSearchWords = (
  input: Parameters<GoogleSearchKeywordsSourcePort['fetchKeywords']>[0],
  actor: AuthContext,
  snapshot: GooglePerformanceAuthorizationSnapshot,
  accessToken: string,
) => ReturnType<GoogleSearchKeywordsSourcePort['fetchKeywords']>

type IssueSearchWordsLease = (
  input: Readonly<{
    actor: AuthContext
    snapshot: GooglePerformanceAuthorizationSnapshot
    absoluteDeadlineMs: number
    nowMs: number
  }>,
) => Promise<ProviderAuthorizationLeaseResult>

type UnavailableResult = Exclude<PropertyGoogleSearchWordsResultV1, { status: 'ready' }>
type Settled = PromiseSettledResult<GoogleSearchKeywordsSourceReport>

const MONTH_OUT_OF_RANGE: UnavailableResult = Object.freeze({
  status: 'unavailable',
  reason: 'month_out_of_range',
  action: null,
})

function settle(read: Promise<GoogleSearchKeywordsSourceReport>): Promise<Settled> {
  return read.then(
    (value): Settled => ({ status: 'fulfilled', value }),
    (reason: unknown): Settled => ({ status: 'rejected', reason }),
  )
}

/** `2026-01` shifted by `delta` calendar months. */
export function shiftMonth(month: string, delta: number): string {
  const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + delta
  const year = Math.floor(index / 12)
  return `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`
}

function compareKeywords(
  left: GoogleSearchKeywordCount,
  right: GoogleSearchKeywordCount,
): number {
  // Counts first, largest first; "fewer than N" entries after them.
  if (left.value !== null && right.value !== null) {
    return right.value - left.value || left.keyword.localeCompare(right.keyword)
  }
  if (left.value !== null) return -1
  if (right.value !== null) return 1
  return (
    (right.threshold ?? 0) - (left.threshold ?? 0) ||
    left.keyword.localeCompare(right.keyword)
  )
}

export function composeSearchWordRows(
  main: readonly GoogleSearchKeywordCount[],
  comparison: readonly GoogleSearchKeywordCount[],
): readonly GoogleSearchWordRowV1[] {
  const before = new Map(comparison.map((entry) => [entry.keyword, entry]))
  return Object.freeze(
    [...main].sort(compareKeywords).map((entry) => {
      const other = before.get(entry.keyword)
      return Object.freeze({
        keyword: entry.keyword,
        value: entry.value,
        threshold: entry.threshold,
        comparisonValue: other?.value ?? null,
        comparisonThreshold: other?.threshold ?? null,
      })
    }),
  )
}

export function createGetPropertyGoogleSearchWords(
  deps: Readonly<{
    authorize: GooglePerformanceAuthorizer
    fetchKeywords: FetchSearchWords
    issueLease: IssueSearchWordsLease
    clock: () => Date
    monotonicNowMs?: () => number
  }>,
): GetPropertyGoogleSearchWords {
  const monotonicNowMs = deps.monotonicNowMs ?? performance.now.bind(performance)
  const timedOut = (): UnavailableResult => ({
    status: 'error',
    errorCode: 'provider_timeout',
    retryable: true,
    retryAfterSeconds: null,
  })
  const failed = (): UnavailableResult => ({
    status: 'error',
    errorCode: 'temporarily_unavailable',
    retryable: true,
    retryAfterSeconds: null,
  })

  return async (input) => {
    const deadlineAtMs = monotonicNowMs() + PROVIDER_DEADLINE_MS
    let initial: GooglePerformanceAuthorizationResult
    try {
      initial = await deps.authorize({
        actor: input.actor,
        propertyId: input.propertyId,
        phase: 'before_provider',
      })
    } catch {
      return failed()
    }
    if (!initial.ok) return initial.result
    if (initial.accessToken === null) return failed()
    const { snapshot, accessToken } = initial

    const requestedAt = deps.clock()
    let lastMonth: string
    try {
      lastMonth = shiftMonth(localDateOf(requestedAt, snapshot.timezone).slice(0, 7), -1)
    } catch {
      return Object.freeze({
        status: 'unavailable',
        reason: 'timezone_required',
        action: 'set_timezone',
      })
    }
    const oldestMonth = shiftMonth(lastMonth, -(GOOGLE_SEARCH_WORDS_LOOK_BACK_MONTHS - 1))
    if (
      input.month !== undefined &&
      (input.month > lastMonth || input.month < oldestMonth)
    ) {
      return MONTH_OUT_OF_RANGE
    }

    const remainingMs = Math.max(1, Math.ceil(deadlineAtMs - monotonicNowMs()))
    const timeoutSignal = AbortSignal.timeout(remainingMs)
    const signal = input.signal
      ? AbortSignal.any([input.signal, timeoutSignal])
      : timeoutSignal
    const read = (month: string): Promise<GoogleSearchKeywordsSourceReport> =>
      deps.fetchKeywords(
        {
          organizationId: snapshot.organizationId,
          propertyId: snapshot.propertyId,
          connectionId: snapshot.connectionId,
          expectedConnectionLifecycleVersion: snapshot.connectionLifecycleVersion,
          expectedConnectionAccessVersion: snapshot.connectionAccessVersion,
          expectedCredentialGeneration: snapshot.credentialGeneration,
          expectedSourceEpoch: snapshot.sourceEpoch,
          locationId: snapshot.locationId,
          month,
          signal,
        },
        input.actor,
        snapshot,
        accessToken,
      )

    // The month asked for, or the latest Google has published: last month, or
    // the month before when Google has not listed last month yet.
    const explicit = input.month !== undefined
    const primaryMonth = input.month ?? lastMonth
    const [primary, following] = await Promise.all([
      settle(read(primaryMonth)),
      settle(read(shiftMonth(primaryMonth, -1))),
    ])
    if (primary.status === 'rejected') return mapProviderError(primary.reason)

    let chosen: GoogleSearchKeywordsSourceReport = primary.value
    let comparison: Settled = following
    if (!explicit && primary.value.keywords.length === 0) {
      if (following.status === 'rejected') return mapProviderError(following.reason)
      if (following.value.keywords.length > 0) {
        chosen = following.value
        comparison = await settle(read(shiftMonth(chosen.month, -1)))
      }
    }
    if (monotonicNowMs() >= deadlineAtMs) return timedOut()

    if (comparison.status === 'rejected') {
      const mapped = mapProviderError(comparison.reason)
      if (
        mapped.status !== 'error' ||
        !DEGRADABLE_COMPARISON_ERRORS.has(mapped.errorCode)
      ) {
        return mapped
      }
    }

    let refreshed: GooglePerformanceAuthorizationResult
    try {
      refreshed = await deps.authorize({
        actor: input.actor,
        propertyId: input.propertyId,
        phase: 'before_return',
      })
    } catch {
      return failed()
    }
    if (!refreshed.ok) return refreshed.result
    if (monotonicNowMs() >= deadlineAtMs) return timedOut()
    if (!sameSnapshot(refreshed.snapshot, snapshot)) {
      return {
        status: 'error',
        errorCode: 'stale_source',
        retryable: true,
        retryAfterSeconds: null,
      }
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
      return failed()
    }
    if (!lease.ok) return failed()

    const comparisonKeywords =
      comparison.status === 'fulfilled' ? comparison.value.keywords : []
    const data: PropertyGoogleSearchWordsReportV1 = Object.freeze({
      contractVersion: 1,
      sourceLabel: 'Google Business Profile',
      retrievedAt: retrievedAt.toISOString(),
      contentExpiresAt: contentExpiresAt.toISOString(),
      contentTtlSeconds: Math.round(CONTENT_TTL_MS / 1_000),
      authorizationLease: lease.lease,
      month: chosen.month,
      comparisonMonth: shiftMonth(chosen.month, -1),
      comparison:
        comparison.status === 'rejected'
          ? 'unavailable'
          : comparisonKeywords.length === 0
            ? 'no_figures'
            : comparison.value.truncated
              ? 'partial'
              : 'available',
      truncated: chosen.truncated,
      rows: composeSearchWordRows(chosen.keywords, comparisonKeywords),
    })
    return Object.freeze({ status: 'ready', data })
  }
}
