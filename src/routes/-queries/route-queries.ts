import { type TenantScope } from '#/shared/queries/tenant-scope'
// Cross-cutting route-data query options shared by the parent layout loaders
// (_authenticated, properties/$propertyId) and their many consumers. Defined
// here once so the loader (ensureQueryData) and every consumer (useSuspenseQuery)
// reference the SAME options object — the contract that makes the loader-primed
// cache hit with zero extra fetch. Keys live in #/shared/queries/query-keys.
//
// These mirror the inline queryOptions the leaf routes define for their own data;
// they are hoisted here only because the parent-layout data is consumed across
// many sibling routes (DRY).
//
// Lives under routes/-queries (route-layer plumbing) because it imports
// context server functions — shared/ must not depend on context implementations.

import { getReviewAnalysisProgressFn } from '#/contexts/ai/server/review-analysis'
import { getOrganizationAiSpendFn } from '#/contexts/ai/server/organization-ai-spend'
import { listMerchantAiOverviewFn } from '#/contexts/identity/server/merchant-ai'
import {
  getPropertySetupFn,
  listPropertySetupSummariesFn,
} from '#/contexts/reporting/server/property-setup'
import { queryOptions } from '@tanstack/react-query'
import { retainedAccess } from '#/components/layout/route-query-cache'
import { listProperties, getProperty } from '#/contexts/property/server/properties'
import { listMembers } from '#/contexts/identity/server/organizations.query'
import { listGoogleConnections } from '#/contexts/integration/server/google-connections'
import { getNotificationUserSettingsFn } from '#/contexts/feed/server/notifications'
import { aiKeys, propertyKeys, createKeys } from '#/shared/queries/query-keys'
import { reviewAnalysisProgressRefetchInterval } from '#/shared/queries/review-analysis-progress-polling'
// Structural property data consumed by the app shell and sibling routes.
// Rarely changes; 5-min staleTime.

export const propertiesQuery = queryOptions({
  ...retainedAccess,
  queryKey: propertyKeys.list(),
  queryFn: () => listProperties(),
  staleTime: 5 * 60 * 1000,
})

// A person's timezone, date format and quiet hours in one Organization: read
// by Profile, which edits the first two, and by the notification
// settings, which edit quiet hours and show times on that clock.
export const notificationUserSettingsQuery = (scope: TenantScope) =>
  queryOptions({
    queryKey: createKeys(scope).notificationKeys.userSettings(
      scope.organizationId ?? 'no-active-organization',
    ),
    queryFn: () => getNotificationUserSettingsFn(),
    staleTime: 60_000,
  })

export const membersQuery = (scope: TenantScope) =>
  queryOptions({
    ...retainedAccess,
    queryKey: createKeys(scope).identityKeys.members(),
    queryFn: () => listMembers(),
    staleTime: 30_000,
  })

// The Organization's Google connections: read by Settings → Integrations and by
// both pages of the Google import, which must not each keep a copy.
export const googleConnectionsQuery = (scope: TenantScope) =>
  queryOptions({
    queryKey: createKeys(scope).integrationKeys.connections(),
    queryFn: () => listGoogleConnections(),
    staleTime: 60_000,
  })

// A single property — consumed by the property layout + 9 property-scoped routes.
export function propertyQuery(propertyId: string) {
  return queryOptions({
    ...retainedAccess,
    queryKey: propertyKeys.detail(propertyId),
    queryFn: () => getProperty({ data: { propertyId } }),
    staleTime: 60_000,
  })
}

export function propertySetupQuery(propertyId: string) {
  return queryOptions({
    queryKey: propertyKeys.setup(propertyId),
    queryFn: () => getPropertySetupFn({ data: { propertyId } }),
    staleTime: 30_000,
  })
}

export const propertySetupSummariesQuery = queryOptions({
  queryKey: propertyKeys.setupSummaries(),
  queryFn: () => listPropertySetupSummariesFn(),
  staleTime: 30_000,
  retry: false,
})

export function reviewAnalysisProgressQuery(propertyId: string) {
  return queryOptions({
    queryKey: aiKeys.reviewAnalysisProgress(propertyId),
    queryFn: () => getReviewAnalysisProgressFn({ data: { propertyId } }),
    staleTime: 10_000,
    refetchInterval: reviewAnalysisProgressRefetchInterval,
  })
}

export const merchantAiOverviewQuery = (scope: TenantScope) =>
  queryOptions({
    queryKey: createKeys(scope).identityKeys.merchantAiOverview(),
    queryFn: () => listMerchantAiOverviewFn(),
    staleTime: 30_000,
  })

export const organizationAiSpendQuery = queryOptions({
  ...retainedAccess,
  queryKey: aiKeys.organizationSpend(),
  queryFn: () => getOrganizationAiSpendFn(),
  staleTime: 60_000,
})
