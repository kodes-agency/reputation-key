import type { PropertyGooglePerformanceResultV2 } from '#/shared/google-contracts/google-performance-report-contract'

export type PerformanceErrorResult = Extract<
  PropertyGooglePerformanceResultV2,
  { status: 'error' }
>

export class PerformanceQueryError extends Error {
  readonly result: PerformanceErrorResult

  constructor(result: PerformanceErrorResult) {
    super(result.errorCode)
    this.name = 'PerformanceQueryError'
    this.result = result
  }
}

export function toPerformanceErrorResult(
  error: Error | null,
  isError: boolean,
): PerformanceErrorResult | null {
  if (error instanceof PerformanceQueryError) return error.result
  if (!isError) return null
  return {
    status: 'error',
    errorCode: 'temporarily_unavailable',
    retryable: true,
    retryAfterSeconds: null,
  }
}

/**
 * How a leased Google read behaves in the query cache: asked once, never
 * persisted, never refetched behind the page's back, and removed with its
 * view epoch when the lease is lost.
 */
export function volatilePerformanceReadOptions(
  input: Readonly<{ enabled: boolean; viewEpoch: number }>,
) {
  return {
    enabled: input.enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    meta: { googlePerformanceViewEpoch: input.viewEpoch },
  } as const
}
