// Orchestrates all repo queries into a single DashboardData response and hides
// reply state from a reader who may not manage replies. The caller authorizes
// the reader for the Property first.

import { addLocalDays, localDateOf } from '#/shared/domain/local-days'
import type { DashboardRepository } from './dashboard-repository.port.server'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import { canForContext } from '#/shared/domain/permissions'
import type { DashboardData } from '../domain/dashboard-types'
import { hideReplyWorkflowWithoutAuthority } from '../domain/reply-workflow-redaction'
import type { OverviewRange } from './contracts'
import { portalResultsPrior } from '../portal-results/portal-results-window.server'

export type ReadDashboardInput = Readonly<{
  organizationId: OrganizationId
  propertyId: PropertyId
  startDate: Date
  endDate: Date
  timeRange: OverviewRange
  propertyTimezone: string
}>

export const readDashboard = async (
  repo: DashboardRepository,
  input: ReadDashboardInput,
  ctx: AuthContext,
): Promise<DashboardData> => {
  const { organizationId, propertyId, startDate, endDate, timeRange, propertyTimezone } =
    input
  // The KPIs and the daily totals share one prior window, so the chart ends on
  // the two counts its tile compares. All time has nothing before it.
  const prior =
    timeRange === 'all'
      ? null
      : portalResultsPrior(timeRange, startDate, endDate, propertyTimezone)
  // Fire all queries in parallel.
  const [
    kpis,
    ratingDistribution,
    ratingTrend,
    reviewVolume,
    replyPerformance,
    priorVolume,
  ] = await Promise.all([
    repo.getKPIs({
      organizationId,
      propertyId,
      startDate,
      endDate,
      comparisonPeriod: prior,
    }),
    repo.getRatingDistribution({ organizationId, propertyId, startDate, endDate }),
    repo.getRatingTrend({ organizationId, propertyId, startDate, endDate }),
    repo.getReviewVolume({ organizationId, propertyId, startDate, endDate }),
    repo.getReplyPerformance({ organizationId, propertyId, startDate, endDate }),
    prior
      ? repo.getReviewVolume({
          organizationId,
          propertyId,
          startDate: prior.priorStartDate,
          endDate: prior.priorEndDate,
        })
      : null,
  ])

  // §9: the reply aggregates must not reach a reader without reply.manage.
  // dashboard.read is granted to roles the Reply glossary keeps reply state from.
  return hideReplyWorkflowWithoutAuthority(canForContext(ctx, 'reply.manage'), {
    kpis,
    ratingDistribution,
    ratingTrend,
    reviewVolume,
    ...(prior && priorVolume
      ? {
          volumeComparison: {
            start: localDateOf(startDate, propertyTimezone),
            // The window closes at midnight, so its last whole day is the one before.
            end: addLocalDays(localDateOf(endDate, propertyTimezone), -1),
            priorStart: localDateOf(prior.priorStartDate, propertyTimezone),
            prior: priorVolume,
          },
        }
      : {}),
    replyPerformance,
  })
}
