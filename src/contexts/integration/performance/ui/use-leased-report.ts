import { useEffect, useMemo } from 'react'
import { useQuery, type QueryKey } from '@tanstack/react-query'
import type { ProviderContentLeaseDto } from '#/shared/domain/provider-content-lease'
import {
  usePerformanceExpiry,
  type PerformanceClearReason,
} from './use-google-performance-lifecycle'

type LeasedReport = Readonly<{
  retrievedAt: string
  contentExpiresAt: string
  authorizationLease: ProviderContentLeaseDto
}>

export type RenewLeaseResult =
  | Readonly<{ ok: true; lease: ProviderContentLeaseDto }>
  | Readonly<{ ok: false }>

/**
 * Keeps a leased Google report alive for as long as its authorization holds:
 * renews the lease while the page is visible, ends the report at its content
 * deadline and its lease's, and clears it when a renewal is refused (ADR 0050
 * §3). A renewal keeps the lease's reference and moves its end, so the report
 * returned carries the renewed lease and its own deadline follows it.
 */
export function useLeasedReport<Report extends LeasedReport>(
  input: Readonly<{
    base: Report | null
    /** Names this report's lease; must change with the report and its epoch. */
    leaseKey: (leaseRef: string) => QueryKey
    viewEpoch: number
    /** The hook's own gates: hydrated, not hidden, not being cleared. */
    renewing: boolean
    reportEnabled: boolean
    clearReason: PerformanceClearReason | null
    clear: (reason: PerformanceClearReason) => void
    renew: (leaseRef: string, signal: AbortSignal) => Promise<RenewLeaseResult>
  }>,
): Report | null {
  const { base, clear, clearReason, reportEnabled, renew, viewEpoch } = input
  const baseLease = base?.authorizationLease ?? null
  const leaseRef = baseLease?.leaseRef ?? 'none'

  const leaseQuery = useQuery({
    queryKey: input.leaseKey(leaseRef),
    queryFn: ({ signal }) => renew(leaseRef, signal),
    enabled: input.renewing && clearReason === null && base !== null,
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
    clear,
  )

  const refused = leaseQuery.isError || leaseQuery.data?.ok === false
  useEffect(() => {
    if (!base || !reportEnabled || clearReason !== null || !refused) return
    const timeout = window.setTimeout(() => clear('authorization_lost'), 0)
    return () => window.clearTimeout(timeout)
  }, [base, clear, clearReason, refused, reportEnabled])

  return report
}
