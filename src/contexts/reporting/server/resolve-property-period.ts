import { dashboardError } from '../domain/dashboard-errors'
import type { PropertyFactsPublicApi } from '#/contexts/property/public-api'
import type { Clock } from '#/shared/domain/clock'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { PortalResultsTimeRange } from '../portal-results/contracts'
import { portalResultsWindow } from '../portal-results/portal-results-window.server'
import { localDaysWindow } from '../portal-results/time-range.server'

type ResolvePropertyPeriodDeps = Readonly<{
  propertyFacts: PropertyFactsPublicApi
  clock: Clock
}>

type ResolvePropertyPeriodInput = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  timeRange: PortalResultsTimeRange | 'all'
}>

/** Resolve Dashboard time windows from the trusted Property-owned timezone. */
export async function resolvePropertyPeriod(
  deps: ResolvePropertyPeriodDeps,
  input: ResolvePropertyPeriodInput,
) {
  const timezone = await deps.propertyFacts.getPropertyTimezone(
    input.organizationId,
    input.propertyId,
  )
  if (!timezone) {
    throw dashboardError('not_found', 'Property timezone unavailable')
  }
  const now = deps.clock()
  const window =
    input.timeRange === 'all'
      ? localDaysWindow('all', now, timezone)
      : portalResultsWindow(input.timeRange, now, timezone)
  return { ...window, propertyTimezone: timezone }
}
