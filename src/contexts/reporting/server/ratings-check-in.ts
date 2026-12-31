// Resolve tenant scope from the authenticated session, never the client payload.

import { createServerFn } from '@tanstack/react-start'
import { tracedHandler } from '#/shared/observability/traced-server-fn'
import { getContainer } from '#/composition'
import { checkScopedCapability } from '#/shared/auth/beta-capabilities'
import { requireExecutionAllowed } from '#/shared/auth/execution-policy'
import { propertyId } from '#/shared/domain/ids'
import { withDashboard } from './dashboard-request.server'
import { getRatingsCheckInDto } from '../ratings-check-in/contracts'

/**
 * The Ratings page's read: one period of a Property's reviews and replies, and
 * what Google showed. The period and its comparison come from the address; a
 * month Ratings does not reach is the read's answer (`out_of_range`).
 */
export const getPropertyRatingsCheckInFn = createServerFn({ method: 'GET' })
  .validator(getRatingsCheckInDto)
  .handler(
    tracedHandler(
      async ({ data }) =>
        withDashboard(async (ctx) => {
          await requireExecutionAllowed({
            actor: ctx,
            action: 'dashboard.read',
            propertyId: data.propertyId,
          })
          await requireExecutionAllowed({
            actor: ctx,
            action: 'dashboard.fleet_read',
          })
          const { dashboardPublicApi } = getContainer()
          return await dashboardPublicApi.getRatingsCheckIn(
            {
              organizationId: ctx.organizationId,
              propertyId: propertyId(data.propertyId),
              goalReadEnabled: checkScopedCapability(
                { organizationId: ctx.organizationId },
                'goal.use',
              ).allowed,
              period: data.period,
              compare: data.compare,
            },
            ctx,
          )
        }),
      'GET',
      'dashboard.getPropertyRatingsCheckIn',
    ),
  )
