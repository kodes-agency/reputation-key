import type { AuthContext } from '#/shared/domain/auth-context'
import type { PropertyId } from '#/shared/domain/ids'
import { localDateOf } from '#/shared/domain/local-days'
import {
  GOOGLE_SEARCH_WORDS_LOOK_BACK_MONTHS,
  type GoogleSearchWordComparisonOnlyRowV1,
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
  CONTENT_TTL_MS,
  issueReportLease,
  mapProviderError,
  providerCallSignal,
  sameSnapshot,
  type GooglePerformanceAuthorizationSnapshot,
  type GooglePerformanceAuthorizer,
} from './get-property-google-performance.server'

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
    /** `false`: the month alone, no read of the month before. Default: compare. */
    compare?: boolean
    /** `YYYY-MM`: the month compared with instead of the month before `month`; needs `month`. */
    compareMonth?: string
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

type IssueSearchWordsLease = Parameters<typeof issueReportLease>[0]['issueLease']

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

/** What the month before listed and this month did not: no extra read, they were already fetched. */
export function composeComparisonOnlyRows(
  main: readonly GoogleSearchKeywordCount[],
  comparison: readonly GoogleSearchKeywordCount[],
): readonly GoogleSearchWordComparisonOnlyRowV1[] {
  const listed = new Set(main.map((entry) => entry.keyword))
  return Object.freeze(
    comparison
      .filter((entry) => !listed.has(entry.keyword))
      .sort(compareKeywords)
      .map((entry) =>
        Object.freeze({
          keyword: entry.keyword,
          value: entry.value,
          threshold: entry.threshold,
        }),
      ),
  )
}

type ReadMonth = (month: string) => Promise<GoogleSearchKeywordsSourceReport>
type MonthPair = Readonly<{
  /** The month the comparison reads; null when comparing is off. */
  comparisonMonth: string | null
  chosen: GoogleSearchKeywordsSourceReport
  /** Null when comparing is off: the month before was not read. */
  comparison: Settled | null
}>

const unavailable = (
  errorCode: 'provider_timeout' | 'temporarily_unavailable' | 'stale_source',
): UnavailableResult => ({
  status: 'error',
  errorCode,
  retryable: true,
  retryAfterSeconds: null,
})

/** The latest month Google can have published, or why there is none. */
function latestMonth(
  requestedAt: Date,
  timezone: string,
  requested: string | undefined,
):
  | Readonly<{ ok: true; lastMonth: string }>
  | Readonly<{ ok: false; result: UnavailableResult }> {
  let lastMonth: string
  try {
    lastMonth = shiftMonth(localDateOf(requestedAt, timezone).slice(0, 7), -1)
  } catch {
    return {
      ok: false,
      result: Object.freeze({
        status: 'unavailable',
        reason: 'timezone_required',
        action: 'set_timezone',
      }),
    }
  }
  const oldestMonth = shiftMonth(lastMonth, -(GOOGLE_SEARCH_WORDS_LOOK_BACK_MONTHS - 1))
  if (requested !== undefined && (requested > lastMonth || requested < oldestMonth)) {
    return { ok: false, result: MONTH_OUT_OF_RANGE }
  }
  return { ok: true, lastMonth }
}

/**
 * The month to compare with: the one the page compares two whole months with when
 * Google serves it and it is not the month itself, else the month before.
 */
function comparisonMonthFor(
  requested: string | undefined,
  compareMonth: string | undefined,
  window: Readonly<{ lastMonth: string }>,
): string | undefined {
  if (requested === undefined || compareMonth === undefined) return undefined
  const oldest = shiftMonth(window.lastMonth, -(GOOGLE_SEARCH_WORDS_LOOK_BACK_MONTHS - 1))
  const served = compareMonth >= oldest && compareMonth <= window.lastMonth
  return served && compareMonth !== requested ? compareMonth : undefined
}

/**
 * The month alone: a month asked for is the one read; otherwise last month, or
 * the month before when Google has not listed last month yet.
 */
async function readMonthAlone(
  read: ReadMonth,
  requested: string | undefined,
  lastMonth: string,
): Promise<MonthPair | UnavailableResult> {
  const primaryMonth = requested ?? lastMonth
  const primary = await settle(read(primaryMonth))
  if (primary.status === 'rejected') return mapProviderError(primary.reason)
  if (requested !== undefined || primary.value.keywords.length > 0) {
    return { chosen: primary.value, comparison: null, comparisonMonth: null }
  }
  const following = await settle(read(shiftMonth(primaryMonth, -1)))
  if (following.status === 'rejected') return mapProviderError(following.reason)
  return {
    chosen: following.value.keywords.length === 0 ? primary.value : following.value,
    comparison: null,
    comparisonMonth: null,
  }
}

/**
 * The month asked for, or the latest Google has published: last month, or the
 * month before when Google has not listed last month yet. Each month is read
 * with the month before it for comparison, unless comparing is off.
 */
async function readMonths(
  read: ReadMonth,
  requested: string | undefined,
  lastMonth: string,
  compare: boolean,
  compareMonth: string | undefined,
): Promise<MonthPair | UnavailableResult> {
  if (!compare) return readMonthAlone(read, requested, lastMonth)
  const primaryMonth = requested ?? lastMonth
  const comparedMonth =
    comparisonMonthFor(requested, compareMonth, { lastMonth }) ??
    shiftMonth(primaryMonth, -1)
  const [primary, following] = await Promise.all([
    settle(read(primaryMonth)),
    settle(read(comparedMonth)),
  ])
  if (primary.status === 'rejected') return mapProviderError(primary.reason)
  if (requested !== undefined || primary.value.keywords.length > 0) {
    return {
      chosen: primary.value,
      comparison: following,
      comparisonMonth: comparedMonth,
    }
  }
  if (following.status === 'rejected') return mapProviderError(following.reason)
  if (following.value.keywords.length === 0) {
    return {
      chosen: primary.value,
      comparison: following,
      comparisonMonth: comparedMonth,
    }
  }
  const monthBefore = shiftMonth(following.value.month, -1)
  return {
    chosen: following.value,
    comparison: await settle(read(monthBefore)),
    comparisonMonth: monthBefore,
  }
}

/** A comparison that fails in a degradable way costs only the comparison. */
function comparisonFailure(comparison: Settled | null): UnavailableResult | null {
  if (comparison === null || comparison.status !== 'rejected') return null
  const mapped = mapProviderError(comparison.reason)
  return mapped.status === 'error' && DEGRADABLE_COMPARISON_ERRORS.has(mapped.errorCode)
    ? null
    : mapped
}

function comparisonState(
  comparison: Settled | null,
): PropertyGoogleSearchWordsReportV1['comparison'] {
  if (comparison === null) return 'off'
  if (comparison.status === 'rejected') return 'unavailable'
  if (comparison.value.keywords.length === 0) return 'no_figures'
  return comparison.value.truncated ? 'partial' : 'available'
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
  const failed = () => unavailable('temporarily_unavailable')

  return async (input) => {
    const deadlineAtMs = monotonicNowMs() + PROVIDER_DEADLINE_MS
    const authorize = async (phase: 'before_provider' | 'before_return') => {
      try {
        return await deps.authorize({
          actor: input.actor,
          propertyId: input.propertyId,
          phase,
        })
      } catch {
        return null
      }
    }

    const initial = await authorize('before_provider')
    if (initial === null) return failed()
    if (!initial.ok) return initial.result
    if (initial.accessToken === null) return failed()
    const { snapshot, accessToken } = initial

    const window = latestMonth(deps.clock(), snapshot.timezone, input.month)
    if (!window.ok) return window.result

    const signal = providerCallSignal(deadlineAtMs, monotonicNowMs, input.signal)
    const months = await readMonths(
      (month) =>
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
        ),
      input.month,
      window.lastMonth,
      input.compare !== false,
      input.compareMonth,
    )
    if ('status' in months) return months
    if (monotonicNowMs() >= deadlineAtMs) return unavailable('provider_timeout')
    const degraded = comparisonFailure(months.comparison)
    if (degraded !== null) return degraded

    const refreshed = await authorize('before_return')
    if (refreshed === null) return failed()
    if (!refreshed.ok) return refreshed.result
    if (monotonicNowMs() >= deadlineAtMs) return unavailable('provider_timeout')
    if (!sameSnapshot(refreshed.snapshot, snapshot)) return unavailable('stale_source')

    const issued = await issueReportLease(deps, input.actor, refreshed.snapshot)
    if (!issued.ok) return failed()

    const { chosen, comparison } = months
    const comparisonKeywords =
      comparison?.status === 'fulfilled' ? comparison.value.keywords : []
    const data: PropertyGoogleSearchWordsReportV1 = Object.freeze({
      contractVersion: 1,
      sourceLabel: 'Google Business Profile',
      retrievedAt: issued.retrievedAt.toISOString(),
      contentExpiresAt: issued.contentExpiresAt.toISOString(),
      contentTtlSeconds: Math.round(CONTENT_TTL_MS / 1_000),
      authorizationLease: issued.lease,
      month: chosen.month,
      comparisonMonth: comparison === null ? null : months.comparisonMonth,
      comparison: comparisonState(comparison),
      truncated: chosen.truncated,
      rows: composeSearchWordRows(chosen.keywords, comparisonKeywords),
      comparisonOnlyRows: composeComparisonOnlyRows(chosen.keywords, comparisonKeywords),
    })
    return Object.freeze({ status: 'ready', data })
  }
}
