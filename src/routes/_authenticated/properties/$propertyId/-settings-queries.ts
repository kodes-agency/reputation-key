import { type TenantScope } from '#/shared/queries/tenant-scope'
import { queryOptions } from '@tanstack/react-query'
import { retainedAccess } from '#/components/layout/route-query-cache'
import { getMerchantAiAuthorizationFn } from '#/contexts/identity/server/merchant-ai'
import { listPropertyResponsibleManagers } from '#/contexts/property/server/property-responsible-managers'
import { getResponseTargetPolicySettingsFn } from '#/contexts/reputation/server/inbox'
import { getPropertyPortalExperience } from '#/contexts/portal/server/portals'
import {
  inboxKeys,
  portalKeys,
  propertyKeys,
  createKeys,
} from '#/shared/queries/query-keys'

/** Queries the property settings sections share; each section loads only its own. */
export const responsibleManagersQuery = (propertyId: string) =>
  queryOptions({
    ...retainedAccess,
    queryKey: propertyKeys.responsibleManagers(propertyId),
    queryFn: () => listPropertyResponsibleManagers({ data: { propertyId } }),
    staleTime: 30_000,
  })

export const responseTargetPolicyQuery = (propertyId: string) =>
  queryOptions({
    queryKey: inboxKeys.responseTargetPolicies(propertyId),
    queryFn: () => getResponseTargetPolicySettingsFn({ data: { propertyId } }),
    staleTime: 60_000,
  })

export const propertyPortalExperienceQuery = (propertyId: string) =>
  queryOptions({
    queryKey: portalKeys.propertyExperience(propertyId),
    queryFn: () => getPropertyPortalExperience({ data: { propertyId } }),
    staleTime: 30_000,
  })

export const merchantAiAuthorizationQuery = (scope: TenantScope, propertyId: string) =>
  queryOptions({
    queryKey: createKeys(scope).identityKeys.merchantAiAuthorization(propertyId),
    queryFn: () => getMerchantAiAuthorizationFn({ data: { propertyId } }),
    staleTime: 0,
  })

export { reviewAnalysisProgressQuery } from '#/routes/-queries/route-queries'
