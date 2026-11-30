import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import type {
  getPropertyGooglePerformance,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import type {
  GooglePerformanceCompare,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import {
  GOOGLE_PERFORMANCE_CATALOG_VERSION,
  type PropertyGooglePerformanceReportV2,
  type PropertyGooglePerformanceResultV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { staleTab } from '#/shared/stale-tab/stale-tab'
import {
  useClearPerformanceOnLifecycle,
  usePerformanceExpiry,
  useRetryCountdown,
  type PerformanceClearReason,
} from './use-google-performance-lifecycle'
import { usePageVisible } from '#/components/hooks/use-page-visible'
import { useHydrated } from '#/components/hooks/use-hydrated'
import {
  PerformanceQueryError,
  toPerformanceErrorResult,
} from './google-performance-query'
import type { GooglePerformanceSelection } from './google-performance-period-words'

/** A pick waits this long for the next one before Google is asked (ADR 0050 §10; quota). */
export const GOOGLE_PERFORMANCE_DEBOUNCE_MS = 400
/** After this long with no answer the page offers to stop waiting. */
// fallow-ignore-next-line unused-export
export const GOOGLE_PERFORMANCE_SLOW_MS = 6_000

export type GooglePerformanceServerFns = Readonly<{
  getPerformance: typeof getPropertyGooglePerformance
  renewLease: typeof renewPropertyGooglePerformanceLease
}>

const sameSelection = (
  a: GooglePerformanceSelection,
  b: GooglePerformanceSelection,
): boolean => a.period === b.period && a.compare === b.compare

/** The selection that is asked for, a beat after it was chosen; the first is immediate. */
function useSettledSelection(wanted: GooglePerformanceSelection) {
  const [settled, setSettled] = useState(wanted)
  useEffect(() => {
    if (sameSelection(settled, wanted)) return
    const timeout = window.setTimeout(
      () => setSettled(wanted),
      GOOGLE_PERFORMANCE_DEBOUNCE_MS,
    )
    return () => window.clearTimeout(timeout)
  }, [settled, wanted])
  return settled
}

/** True once the same wait has gone on for `GOOGLE_PERFORMANCE_SLOW_MS`; `waitKey` names the wait. */
function useSlow(waitKey: string | null): boolean {
  const [slowFor, setSlowFor] = useState<string | null>(null)
  useEffect(() => {
    if (waitKey === null) return
    const timeout = window.setTimeout(
      () => setSlowFor(waitKey),
      GOOGLE_PERFORMANCE_SLOW_MS,
    )
    return () => {
      window.clearTimeout(timeout)
      setSlowFor(null)
    }
  }, [waitKey])
  return waitKey !== null && slowFor === waitKey
}

/**
 * The leased Google report for the chosen period. While a newly chosen period
 * loads, the report already on screen stays (ADR 0050 §3, amended): it lives in
 * this component's state and nowhere else, ends at its own deadline, when its
 * lease is refused, when the page is hidden, and when the new report arrives.
 * Nothing extends it.
 */
export function useGooglePerformance(
  input: Readonly<{
    propertyId: string
    period: GooglePerformancePeriod
    compare: GooglePerformanceCompare
    serverFns: GooglePerformanceServerFns
  }>,
) {
  const getPerformance = useServerFn(input.serverFns.getPerformance)
  const renewLease = useServerFn(input.serverFns.renewLease)
  const queryClient = useQueryClient()
  const pageVisible = usePageVisible()
  const hydrated = useHydrated()
  const [viewEpoch, setViewEpoch] = useState(0)
  const [reportEnabled, setReportEnabled] = useState(true)
  const [clearReason, setClearReason] = useState<PerformanceClearReason | null>(null)
  const [onScreen, setOnScreen] = useState<PropertyGooglePerformanceReportV2 | null>(null)

  const wanted = useMemo<GooglePerformanceSelection>(
    () => ({ period: input.period, compare: input.compare }),
    [input.compare, input.period],
  )
  const settled = useSettledSelection(wanted)
  const queryKey = useMemo(
    () =>
      dashboardKeys.googlePerformance(
        input.propertyId,
        `${settled.period}:${settled.compare}`,
        GOOGLE_PERFORMANCE_CATALOG_VERSION,
        viewEpoch,
      ),
    [input.propertyId, settled.compare, settled.period, viewEpoch],
  )
  // "Stop waiting" settles back on the selection already on screen, under a key
  // that has no answer (the read it abandoned was removed with its key). That
  // report is still valid, so it is not read again. A cleared report
  // (expiry, lease, hidden page) leaves `onScreen` null and reads again.
  const coveredByScreen =
    onScreen !== null &&
    onScreen.period.key === settled.period &&
    onScreen.period.compare === settled.compare

  // Synchronous on purpose. `removeQueries` destroys each query, which cancels
  // an in-flight fetch silently, so a preceding `await cancelQueries` bought
  // nothing and deferred the removal past React's next effect pass. Under
  // StrictMode (the app mounts under it) that pass re-subscribed to the query
  // this cleanup was about to remove, so the observer sat on a detached,
  // cancelled query and the section showed its skeleton for ever on every
  // client-side navigation. Removing before the re-subscribe makes the
  // observer build a fresh query and fetch.
  const clearQueryKey = useCallback(
    (key: QueryKey) => {
      queryClient.removeQueries({ queryKey: key, exact: false })
    },
    [queryClient],
  )

  const clearVolatileContent = useCallback(
    (reason: PerformanceClearReason) => {
      const expiredKey = queryKey
      setClearReason(reason)
      setReportEnabled(false)
      setOnScreen(null)
      setViewEpoch((current) => current + 1)
      clearQueryKey(expiredKey)
    },
    [clearQueryKey, queryKey],
  )

  useClearPerformanceOnLifecycle(hydrated, clearVolatileContent)

  useEffect(
    () => () => {
      clearQueryKey(queryKey)
    },
    [clearQueryKey, queryKey],
  )

  const query = useQuery<PropertyGooglePerformanceResultV2, Error>({
    queryKey,
    queryFn: async ({ signal }): Promise<PropertyGooglePerformanceResultV2> => {
      const result = await getPerformance({
        data: {
          propertyId: input.propertyId,
          period: settled.period,
          compare: settled.compare,
        },
        signal,
      })
      if (result.status === 'error') throw new PerformanceQueryError(result)
      return result
    },
    enabled: hydrated && reportEnabled && !coveredByScreen,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { googlePerformanceViewEpoch: viewEpoch },
  })

  // The new report takes the screen the moment it arrives; until then the old
  // one (if any) is what `report` names. Held in state so it outlives the
  // query that carried it (that one is dropped when the period changes).
  // An "unavailable" answer (authorization gone) drops the old report for good,
  // so a later pick cannot bring it back.
  const unavailable = query.data?.status === 'unavailable' ? query.data : null
  const fresh = query.data?.status === 'ready' ? query.data.data : null
  if (fresh && fresh !== onScreen) setOnScreen(fresh)
  if (unavailable && onScreen !== null) setOnScreen(null)
  const base = fresh ?? (unavailable ? null : onScreen)
  const baseLease = base?.authorizationLease ?? null

  const leaseQuery = useQuery({
    queryKey: dashboardKeys.googlePerformanceLease(
      input.propertyId,
      base ? `${base.period.key}:${base.period.compare}` : 'none',
      GOOGLE_PERFORMANCE_CATALOG_VERSION,
      viewEpoch,
      baseLease?.leaseRef ?? 'none',
    ),
    queryFn: ({ signal }) =>
      renewLease({
        data: {
          propertyId: input.propertyId,
          leaseRef: baseLease!.leaseRef,
        },
        signal,
      }),
    enabled:
      hydrated &&
      reportEnabled &&
      clearReason === null &&
      pageVisible &&
      baseLease !== null &&
      base !== null,
    initialData: baseLease ? { ok: true as const, lease: baseLease } : undefined,
    initialDataUpdatedAt: base ? new Date(base.retrievedAt).getTime() : undefined,
    staleTime: baseLease?.renewAfterMs ?? 10_000,
    refetchInterval: baseLease?.renewAfterMs ?? 10_000,
    refetchIntervalInBackground: false,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { googlePerformanceViewEpoch: viewEpoch },
  })

  // A renewal keeps the lease's reference and moves its end: the report on
  // screen carries the renewed lease, so its own deadline follows the lease.
  const renewedLease = leaseQuery.data?.ok ? leaseQuery.data.lease : null
  const report = useMemo(
    () =>
      base && renewedLease && renewedLease.leaseRef === base.authorizationLease.leaseRef
        ? Object.freeze({ ...base, authorizationLease: renewedLease })
        : base,
    [base, renewedLease],
  )

  usePerformanceExpiry(
    report?.contentExpiresAt ?? null,
    report?.authorizationLease.expiresAt ?? null,
    clearReason,
    clearVolatileContent,
  )

  useEffect(() => {
    if (
      !base ||
      !reportEnabled ||
      clearReason !== null ||
      (!leaseQuery.isError && leaseQuery.data?.ok !== false)
    ) {
      return
    }
    const timeout = window.setTimeout(() => clearVolatileContent('authorization_lost'), 0)
    return () => window.clearTimeout(timeout)
  }, [
    base,
    clearReason,
    clearVolatileContent,
    leaseQuery.data,
    leaseQuery.isError,
    reportEnabled,
  ])

  // An error for a period the person has already moved on from is not theirs to see.
  const askedFor = sameSelection(settled, wanted)
  const errorResult = askedFor
    ? toPerformanceErrorResult(query.error, query.isError)
    : null
  const retryAvailableAt = errorResult?.retryAfterSeconds
    ? query.errorUpdatedAt + errorResult.retryAfterSeconds * 1_000
    : 0
  const retryAfterSeconds = useRetryCountdown(retryAvailableAt)

  const authorizationLost = clearReason !== null
  const shownSelection: GooglePerformanceSelection | null = report
    ? {
        period: report.period.key as GooglePerformancePeriod,
        compare: report.period.compare,
      }
    : null
  // What is being waited for: the pick, while the report on screen is another one.
  const isLoadingNext =
    !authorizationLost &&
    report !== null &&
    shownSelection !== null &&
    !sameSelection(shownSelection, wanted) &&
    errorResult === null &&
    unavailable === null
  const slow = useSlow(isLoadingNext ? `${wanted.period}|${wanted.compare}` : null)

  return Object.freeze({
    report: authorizationLost ? null : report,
    result: authorizationLost ? null : (query.data ?? null),
    unavailable,
    errorResult,
    isPending: !hydrated || (reportEnabled && query.isPending && report === null),
    isFetching: query.isFetching,
    /** The pick the report on screen is not (yet) for; null when it is the one on screen. */
    pending: isLoadingNext ? wanted : null,
    slow,
    authorizationLost,
    contentExpired: clearReason === 'content_expired',
    retryAfterSeconds,
    refresh: () => {
      if (clearReason !== null || !reportEnabled) {
        setClearReason(null)
        setReportEnabled(true)
        return
      }
      staleTab.tryAgain(() => void query.refetch())
    },
  })
}
