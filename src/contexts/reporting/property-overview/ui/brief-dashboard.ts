import type { QueryClient, UseSuspenseQueryResult } from '@tanstack/react-query'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { isUnavailableRead } from '#/shared/security/expected-refusal'

// A refetch alone joins a first request without cached data. Cancel even that
// request, but keep both dashboard windows mounted when they have figures.
export async function refreshBriefDashboard(client: QueryClient, propertyId: string) {
  const active = {
    type: 'active',
    queryKey: dashboardKeys.property({ propertyId }),
  } as const
  await client.cancelQueries(active)
  await client.refetchQueries(active)
}

/** A connection failure can leave the last read on screen. Lost access cannot. */
export function briefRefreshFailed(
  ...reads: Pick<UseSuspenseQueryResult, 'error' | 'isPaused'>[]
) {
  for (const { error } of reads) {
    if (isUnavailableRead(error)) throw error
  }
  return reads.some((read) => read.error !== null || read.isPaused)
}
