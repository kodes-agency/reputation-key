import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import type {
  getPropertyGoogleSearchWords,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import type { PropertyGoogleSearchWordsResultV1 } from '#/shared/google-contracts/google-search-words-contract'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { staleTab } from '#/shared/stale-tab/stale-tab'
import { useHydrated } from '#/components/hooks/use-hydrated'
import { usePageVisible } from '#/components/hooks/use-page-visible'
import {
  PerformanceQueryError,
  toPerformanceErrorResult,
  volatilePerformanceReadOptions,
} from './google-performance-query'
import {
  useClearPerformanceOnLifecycle,
  type PerformanceClearReason,
} from './use-google-performance-lifecycle'
import { useLeasedReport } from './use-leased-report'

export type GoogleSearchWordsServerFns = Readonly<{
  getSearchWords: typeof getPropertyGoogleSearchWords
  renewLease: typeof renewPropertyGooglePerformanceLease
}>

/** The key for "the latest month Google has published". */
const LATEST_MONTH = 'latest'
/** Added to the key when the month is read without the month before (comparing off). */
const ALONE_SUFFIX = ':alone'
/** Added to the key, with the month, when the page compares two whole months. */
const AGAINST_PREFIX = ':against-'

/**
 * The key for one read: the month (or the latest), the month it is compared with
 * when the page compares two whole months, and whether comparing is off.
 */
function searchWordsKeyOf(
  month: string | undefined,
  compareMonth: string | undefined,
  comparing: boolean,
): string {
  if (!comparing) return `${month ?? LATEST_MONTH}${ALONE_SUFFIX}`
  const against =
    month !== undefined && compareMonth !== undefined
      ? `${AGAINST_PREFIX}${compareMonth}`
      : ''
  return `${month ?? LATEST_MONTH}${against}`
}

/** What the key says to ask for: the month (or the latest), what to compare it with, or nothing. */
function searchWordsRequestOf(
  monthKey: string,
): Readonly<{ month?: string; compare?: false; compareMonth?: string }> {
  const alone = monthKey.endsWith(ALONE_SUFFIX)
  const withoutAlone = alone ? monthKey.slice(0, -ALONE_SUFFIX.length) : monthKey
  const [month = LATEST_MONTH, compareMonth] = withoutAlone.split(AGAINST_PREFIX)
  return {
    ...(month === LATEST_MONTH ? {} : { month }),
    ...(alone ? { compare: false as const } : {}),
    ...(compareMonth === undefined ? {} : { compareMonth }),
  }
}

type GetWords = (
  args: Readonly<{
    data: Readonly<{
      propertyId: string
      month?: string
      compare?: boolean
      compareMonth?: string
    }>
    signal?: AbortSignal
  }>,
) => Promise<PropertyGoogleSearchWordsResultV1>

/** The read itself: never persisted, never refreshed behind the page's back. */
function useSearchWordsRead(
  input: Readonly<{
    propertyId: string
    monthKey: string
    enabled: boolean
    viewEpoch: number
    getWords: GetWords
  }>,
) {
  const { getWords, monthKey, propertyId, viewEpoch } = input
  return useQuery<PropertyGoogleSearchWordsResultV1, Error>({
    queryKey: dashboardKeys.googleSearchWords(propertyId, monthKey, viewEpoch),
    queryFn: async ({ signal }): Promise<PropertyGoogleSearchWordsResultV1> => {
      const result = await getWords({
        data: { propertyId, ...searchWordsRequestOf(monthKey) },
        signal,
      })
      if (result.status === 'error') throw new PerformanceQueryError(result)
      return result
    },
    ...volatilePerformanceReadOptions({ enabled: input.enabled, viewEpoch }),
  })
}

/**
 * Why and when the words were cleared. Clearing removes the read before React's
 * next effect pass, as the daily report does: a re-subscribe to a query about to
 * be removed would leave a dead observer. A new epoch names a fresh read.
 */
function useVolatileClear(
  input: Readonly<{ propertyId: string; monthKey: string; hydrated: boolean }>,
) {
  const { hydrated, monthKey, propertyId } = input
  const queryClient = useQueryClient()
  const [viewEpoch, setViewEpoch] = useState(0)
  const [clearReason, setClearReason] = useState<PerformanceClearReason | null>(null)
  const queryKey = useMemo(
    () => dashboardKeys.googleSearchWords(propertyId, monthKey, viewEpoch),
    [propertyId, monthKey, viewEpoch],
  )
  const clear = useCallback(
    (reason: PerformanceClearReason) => {
      setClearReason(reason)
      setViewEpoch((current) => current + 1)
      queryClient.removeQueries({ queryKey, exact: false })
    },
    [queryClient, queryKey],
  )
  useClearPerformanceOnLifecycle(hydrated, clear)
  useEffect(
    () => () => {
      queryClient.removeQueries({ queryKey, exact: false })
    },
    [queryClient, queryKey],
  )
  return { viewEpoch, clearReason, clear, reset: () => setClearReason(null) }
}

/**
 * One month of search words, leased like the daily report (ADR 0050 §3): in
 * this component's state and the query cache's for as long as the lease and
 * the 15-minute limit allow, never in a persister, never refetched by focus,
 * and removed at its deadline, when the page is hidden, and when its lease is
 * refused. `month` omitted asks for the latest month Google has published.
 */
export function useGoogleSearchWords(
  input: Readonly<{
    propertyId: string
    month: string | undefined
    /** The Compare switch is on: read the month before too. Default: on. */
    comparing?: boolean
    /** `YYYY-MM`: the page compares two whole months, so this one is read in place of the month before. */
    compareMonth?: string | undefined
    serverFns: GoogleSearchWordsServerFns
  }>,
) {
  const getWords = useServerFn(input.serverFns.getSearchWords)
  const renewLease = useServerFn(input.serverFns.renewLease)
  const pageVisible = usePageVisible()
  const hydrated = useHydrated()
  const comparing = input.comparing ?? true
  const monthKey = searchWordsKeyOf(input.month, input.compareMonth, comparing)
  const { viewEpoch, clearReason, clear, reset } = useVolatileClear({
    propertyId: input.propertyId,
    monthKey,
    hydrated,
  })
  const cleared = clearReason !== null

  const query = useSearchWordsRead({
    propertyId: input.propertyId,
    monthKey,
    enabled: hydrated && !cleared,
    viewEpoch,
    getWords,
  })

  const base = query.data?.status === 'ready' ? query.data.data : null
  const report = useLeasedReport({
    base,
    leaseKey: (leaseRef) =>
      dashboardKeys.googleSearchWordsLease(
        input.propertyId,
        monthKey,
        viewEpoch,
        leaseRef,
      ),
    viewEpoch,
    renewing: hydrated && pageVisible,
    reportEnabled: !cleared,
    clearReason,
    clear,
    renew: (leaseRef, signal) =>
      renewLease({ data: { propertyId: input.propertyId, leaseRef }, signal }),
  })

  const errorResult = toPerformanceErrorResult(query.error, query.isError)

  return Object.freeze({
    report: cleared ? null : report,
    result: cleared ? null : (query.data ?? null),
    errorResult: cleared ? null : errorResult,
    isPending: !hydrated || (!cleared && query.isPending),
    isFetching: query.isFetching,
    cleared,
    /** Asks again: after a clear, a fresh read; otherwise a retry of the failed one. */
    refresh: () => {
      if (cleared) reset()
      else staleTab.tryAgain(() => void query.refetch())
    },
  })
}
