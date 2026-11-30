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
const GOOGLE_PERFORMANCE_SLOW_MS = 6_000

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

const reportKey = (
  propertyId: string,
  settled: GooglePerformanceSelection,
  viewEpoch: number,
): QueryKey =>
  dashboardKeys.googlePerformance(
    propertyId,
    `${settled.period}:${settled.compare}`,
    GOOGLE_PERFORMANCE_CATALOG_VERSION,
    viewEpoch,
  )

type PerformanceReadInput = Readonly<{
  propertyId: string
  settled: GooglePerformanceSelection
  enabled: boolean
  viewEpoch: number
  getPerformance: ReturnType<typeof useServerFn<typeof getPropertyGooglePerformance>>
}>

/** One read of the report for the settled selection; errors keep their Google answer. */
function useReportQuery(input: PerformanceReadInput) {
  const { propertyId, settled, viewEpoch, getPerformance } = input
  return useQuery<PropertyGooglePerformanceResultV2, Error>({
    queryKey: reportKey(propertyId, settled, viewEpoch),
    queryFn: async ({ signal }): Promise<PropertyGooglePerformanceResultV2> => {
      const result = await getPerformance({
        data: { propertyId, period: settled.period, compare: settled.compare },
        signal,
      })
      if (result.status === 'error') throw new PerformanceQueryError(result)
      return result
    },
    enabled: input.enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { googlePerformanceViewEpoch: viewEpoch },
  })
}

type LeaseAnswer = Awaited<ReturnType<typeof renewPropertyGooglePerformanceLease>>

type LeaseRenewalInput = Readonly<{
  propertyId: string
  base: PropertyGooglePerformanceReportV2 | null
  enabled: boolean
  viewEpoch: number
  renewLease: ReturnType<typeof useServerFn<typeof renewPropertyGooglePerformanceLease>>
}>

/** Keeps the lease of the report on screen alive for as long as it is shown. */
function useLeaseRenewal({
  propertyId,
  base,
  enabled,
  viewEpoch,
  renewLease,
}: LeaseRenewalInput) {
  const baseLease = base?.authorizationLease ?? null
  const renewEvery = baseLease?.renewAfterMs ?? 10_000
  return useQuery({
    queryKey: dashboardKeys.googlePerformanceLease(
      propertyId,
      base ? `${base.period.key}:${base.period.compare}` : 'none',
      GOOGLE_PERFORMANCE_CATALOG_VERSION,
      viewEpoch,
      baseLease?.leaseRef ?? 'none',
    ),
    queryFn: ({ signal }) =>
      renewLease({ data: { propertyId, leaseRef: baseLease!.leaseRef }, signal }),
    enabled: enabled && baseLease !== null && base !== null,
    initialData: baseLease ? { ok: true as const, lease: baseLease } : undefined,
    initialDataUpdatedAt: base ? new Date(base.retrievedAt).getTime() : undefined,
    staleTime: renewEvery,
    refetchInterval: renewEvery,
    refetchIntervalInBackground: false,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { googlePerformanceViewEpoch: viewEpoch },
  })
}

/**
 * A renewal keeps the lease's reference and moves its end: the report on
 * screen carries the renewed lease, so its own deadline follows the lease.
 */
function withRenewedLease(
  base: PropertyGooglePerformanceReportV2 | null,
  renewed: LeaseAnswer | undefined,
): PropertyGooglePerformanceReportV2 | null {
  const renewedLease = renewed?.ok ? renewed.lease : null
  return base &&
    renewedLease &&
    renewedLease.leaseRef === base.authorizationLease.leaseRef
    ? Object.freeze({ ...base, authorizationLease: renewedLease })
    : base
}

/** Clears what is on screen when a renewal fails or the lease is refused. */
function useClearWhenLeaseLost(
  input: Readonly<{
    hasReport: boolean
    reportEnabled: boolean
    clearReason: PerformanceClearReason | null
    leaseLost: boolean
    clear: (reason: PerformanceClearReason) => void
  }>,
) {
  const { hasReport, reportEnabled, clearReason, leaseLost, clear } = input
  useEffect(() => {
    if (!hasReport || !reportEnabled || clearReason !== null || !leaseLost) return
    const timeout = window.setTimeout(() => clear('authorization_lost'), 0)
    return () => window.clearTimeout(timeout)
  }, [hasReport, reportEnabled, clearReason, leaseLost, clear])
}

type ReportView = ReturnType<typeof useReportView>

/**
 * The report on screen with its lease renewed for as long as it is shown; the
 * report goes when the lease is lost or its own deadline passes.
 */
function useLeasedReport({
  propertyId,
  base,
  view,
  renewLease,
  canRenew,
}: Readonly<{
  propertyId: string
  base: PropertyGooglePerformanceReportV2 | null
  view: ReportView
  renewLease: LeaseRenewalInput['renewLease']
  canRenew: boolean
}>) {
  const { viewEpoch, reportEnabled, clearReason, clearVolatileContent } = view
  const leaseQuery = useLeaseRenewal({
    propertyId,
    base,
    enabled: canRenew && reportEnabled && clearReason === null,
    viewEpoch,
    renewLease,
  })
  const report = useMemo(
    () => withRenewedLease(base, leaseQuery.data),
    [base, leaseQuery.data],
  )
  usePerformanceExpiry(
    report?.contentExpiresAt ?? null,
    report?.authorizationLease.expiresAt ?? null,
    clearReason,
    clearVolatileContent,
  )
  useClearWhenLeaseLost({
    hasReport: base !== null,
    reportEnabled,
    clearReason,
    leaseLost: leaseQuery.isError || leaseQuery.data?.ok === false,
    clear: clearVolatileContent,
  })
  return report
}

/** What is being waited for: a pick, while the report on screen is another one. */
function isWaitingForPick(
  input: Readonly<{
    authorizationLost: boolean
    report: PropertyGooglePerformanceReportV2 | null
    wanted: GooglePerformanceSelection
    hasError: boolean
    unavailable: boolean
  }>,
): boolean {
  const { report, wanted } = input
  if (input.authorizationLost || report === null) return false
  if (input.hasError || input.unavailable) return false
  const shown = {
    period: report.period.key as GooglePerformancePeriod,
    compare: report.period.compare,
  }
  return !sameSelection(shown, wanted)
}

/** The pick the report on screen is not (yet) for, and whether the wait has gone on long. */
function usePendingPick(input: Parameters<typeof isWaitingForPick>[0]) {
  const waiting = isWaitingForPick(input)
  const { wanted } = input
  const slow = useSlow(waiting ? `${wanted.period}|${wanted.compare}` : null)
  return { pending: waiting ? wanted : null, slow }
}

/**
 * What the page holds about the report on screen and when it must go: the
 * report itself, the key of the read that brought it, and the clearing of both.
 */
function useReportView(
  propertyId: string,
  settled: GooglePerformanceSelection,
  hydrated: boolean,
) {
  const queryClient = useQueryClient()
  const [viewEpoch, setViewEpoch] = useState(0)
  const [reportEnabled, setReportEnabled] = useState(true)
  const [clearReason, setClearReason] = useState<PerformanceClearReason | null>(null)
  const [onScreen, setOnScreen] = useState<PropertyGooglePerformanceReportV2 | null>(null)
  const queryKey = useMemo(
    () => reportKey(propertyId, settled, viewEpoch),
    [propertyId, settled, viewEpoch],
  )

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
      setClearReason(reason)
      setReportEnabled(false)
      setOnScreen(null)
      setViewEpoch((current) => current + 1)
      clearQueryKey(queryKey)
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

  // "Stop waiting" settles back on the selection already on screen, under a key
  // that has no answer (the read it abandoned was removed with its key). That
  // report is still valid, so it is not read again. A cleared report
  // (expiry, lease, hidden page) leaves `onScreen` null and reads again.
  const coveredByScreen =
    onScreen !== null &&
    onScreen.period.key === settled.period &&
    onScreen.period.compare === settled.compare

  /** After a clearing, the next refresh starts reading again. */
  const resume = () => {
    setClearReason(null)
    setReportEnabled(true)
  }
  return {
    viewEpoch,
    reportEnabled,
    clearReason,
    onScreen,
    setOnScreen,
    queryKey,
    coveredByScreen,
    clearVolatileContent,
    resume,
  }
}

/**
 * The new report takes the screen the moment it arrives; until then the old
 * one (if any) is what the page shows. Held in state so it outlives the query
 * that carried it (that one is dropped when the period changes). An
 * "unavailable" answer (authorization gone) drops the old report for good, so a
 * later pick cannot bring it back.
 */
function useShownReport(
  data: PropertyGooglePerformanceResultV2 | undefined,
  onScreen: PropertyGooglePerformanceReportV2 | null,
  setOnScreen: (report: PropertyGooglePerformanceReportV2 | null) => void,
) {
  const unavailable = data?.status === 'unavailable' ? data : null
  const fresh = data?.status === 'ready' ? data.data : null
  if (fresh && fresh !== onScreen) setOnScreen(fresh)
  if (unavailable && onScreen !== null) setOnScreen(null)
  const base = fresh ?? (unavailable ? null : onScreen)
  return { unavailable, base }
}

/** The read's error, unless the person has already moved on from that period. */
function useReadError(
  query: Readonly<{ error: Error | null; isError: boolean; errorUpdatedAt: number }>,
  settled: GooglePerformanceSelection,
  wanted: GooglePerformanceSelection,
) {
  const errorResult = sameSelection(settled, wanted)
    ? toPerformanceErrorResult(query.error, query.isError)
    : null
  const retryAvailableAt = errorResult?.retryAfterSeconds
    ? query.errorUpdatedAt + errorResult.retryAfterSeconds * 1_000
    : 0
  const retryAfterSeconds = useRetryCountdown(retryAvailableAt)
  return { errorResult, retryAfterSeconds }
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
  const pageVisible = usePageVisible()
  const hydrated = useHydrated()
  const wanted = useMemo<GooglePerformanceSelection>(
    () => ({ period: input.period, compare: input.compare }),
    [input.compare, input.period],
  )
  const settled = useSettledSelection(wanted)
  const view = useReportView(input.propertyId, settled, hydrated)
  const { viewEpoch, reportEnabled, clearReason } = view

  const query = useReportQuery({
    propertyId: input.propertyId,
    settled,
    enabled: hydrated && reportEnabled && !view.coveredByScreen,
    viewEpoch,
    getPerformance,
  })
  const { unavailable, base } = useShownReport(
    query.data,
    view.onScreen,
    view.setOnScreen,
  )

  const report = useLeasedReport({
    propertyId: input.propertyId,
    base,
    view,
    renewLease,
    canRenew: hydrated && pageVisible,
  })

  const { errorResult, retryAfterSeconds } = useReadError(query, settled, wanted)

  const authorizationLost = clearReason !== null
  const { pending, slow } = usePendingPick({
    authorizationLost,
    report,
    wanted,
    hasError: errorResult !== null,
    unavailable: unavailable !== null,
  })

  return Object.freeze({
    report: authorizationLost ? null : report,
    result: authorizationLost ? null : (query.data ?? null),
    unavailable,
    errorResult,
    isPending: !hydrated || (reportEnabled && query.isPending && report === null),
    isFetching: query.isFetching,
    /** The pick the report on screen is not (yet) for; null when it is the one on screen. */
    pending,
    slow,
    authorizationLost,
    contentExpired: clearReason === 'content_expired',
    retryAfterSeconds,
    refresh: () => {
      if (clearReason !== null || !reportEnabled) {
        view.resume()
        return
      }
      staleTab.tryAgain(() => void query.refetch())
    },
  })
}
