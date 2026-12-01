// Resolve tenant scope from the authenticated session, never the client payload.

import { createServerFn } from '@tanstack/react-start'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { getContainer } from '#/composition'

import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { withDashboard } from './dashboard-request.server'
import { getPortalAnalyticsDto } from '../portal-results/contracts'
export type { PortalAnalyticsData } from '../portal-results/contracts'
import { propertyId, portalId } from '#/shared/domain/ids'
import { dashboardError } from '../domain/dashboard-errors'
import { resolvePropertyPeriod } from './resolve-property-period'

export const getPortalAnalyticsFn = createServerFn({ method: 'GET' })
  .validator(getPortalAnalyticsDto)
  .handler(
    tracedHandler(
      async ({ data }) =>
        withDashboard(async (ctx) => {
          await requireExecutionAllowed({
            actor: ctx,
            action: 'dashboard.read',
            propertyId: data.propertyId,
          })
          const { dashboardPublicApi, clock, propertyPublicApi } = getContainer()
          const pid = propertyId(data.propertyId)
          const propertyTimezone = await propertyPublicApi.getPropertyTimezone(
            ctx.organizationId,
            pid,
          )
          if (!propertyTimezone) {
            throw dashboardError('not_found', 'Property timezone unavailable')
          }

          // The use case authorizes this reader for the Property (D6-001).
          return await dashboardPublicApi.getPortalAnalytics(
            {
              organizationId: ctx.organizationId,
              propertyId: pid,
              portalId: portalId(data.portalId),
              period: data.period,
              compare: data.compare,
              now: clock(),
              propertyTimezone,
            },
            ctx,
          )
        }),
      'GET',
      'dashboard.getPortalAnalytics',
    ),
  )
export const getPortalLinkTapsFn = createServerFn({ method: 'GET' })
  .validator(getPortalAnalyticsDto.pick({ propertyId: true, portalId: true }))
  .handler(
    tracedHandler(
      async ({ data }) =>
        withDashboard(async (ctx) => {
          await requireExecutionAllowed({
            actor: ctx,
            action: 'dashboard.read',
            propertyId: data.propertyId,
          })
          const { dashboardPublicApi, clock, propertyPublicApi } = getContainer()
          const pid = propertyId(data.propertyId)
          const { startDate, endDate } = await resolvePropertyPeriod(
            { propertyFacts: propertyPublicApi, clock },
            {
              organizationId: ctx.organizationId,
              propertyId: pid,
              timeRange: '30d',
              wholeLocalDays: true,
            },
          )

          // The use case authorizes this reader for the Property (D6-001).
          return await dashboardPublicApi.getPortalLinkTaps(
            {
              organizationId: ctx.organizationId,
              propertyId: pid,
              portalId: portalId(data.portalId),
              startDate,
              endDate,
            },
            ctx,
          )
        }),
      'GET',
      'dashboard.getPortalLinkTaps',
    ),
  )
