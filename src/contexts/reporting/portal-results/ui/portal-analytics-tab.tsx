import type { PortalPublicationState } from '#/contexts/portal/public-api'
// Portal Results tab — the period and the Compare switch are the page's
// address (`?period=`, `?compare=`), so a link carries them; the figures come
// from one server read per period and comparison. While a new choice loads the
// figures before it stay on screen. Above them, the Monthly portal goal's line
// when the route hands one in; the tab keeps its loading state while that line
// is read, so the line never pushes the figures down once they are drawn.

import { type ReactNode } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { getPortalAnalyticsFn } from '#/contexts/reporting/server/portal-analytics'
import { portalKeys } from '#/shared/queries/query-keys'
import type { PeriodSelection } from '#/components/ui/period-control-words'
import type {
  Period,
  PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'
import { isDarkCapabilityDenial } from '#/shared/auth/capability-denial'
import { BarChart3 } from 'lucide-react'
import { EmptyState } from '#/components/ui/empty-state'
import { RegionError } from '#/components/ui/region-error'
import { PortalAnalyticsContent } from './portal-analytics-content'
import { PortalResultsLoading } from './portal-results-loading'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useHydrated } from '#/components/hooks/use-hydrated'

type Props = Readonly<{
  portalId: string
  propertyId: string
  getPortalAnalytics: typeof getPortalAnalyticsFn
  /** The period asked for, from the page's address. */
  period: Period
  /** The comparison asked for, `off` while the Compare switch is off. */
  compare: PeriodCompareChoice
  onSelectionChange: (selection: PeriodSelection) => void
  /**
   * Guests can open the portal now. Left out, it is taken to be live; a portal
   * that is not has nothing to count, and its empty state says to publish.
   */
  publicationState?: PortalPublicationState
  pageIsLive?: boolean
  skipPrivateRating?: boolean
  /**
   * The live code's scans are counted. Left out, they are taken to be; a code
   * that predates scan counting has its scans shown as a dash with the reason.
   */
  scansCounted?: boolean
  /** The Monthly portal goal's line, above everything the tab shows. */
  goalLine?: ReactNode
  /** The line is still being read: the tab shows its loading state until it is. */
  goalLinePending?: boolean
}>

export function PortalAnalyticsTab({
  goalLine,
  goalLinePending = false,
  ...props
}: Props) {
  if (goalLine === undefined && !goalLinePending) return <ResultsBody {...props} />
  return (
    <div className="space-y-8">
      {goalLinePending ? null : goalLine}
      <ResultsBody {...props} holding={goalLinePending} />
    </div>
  )
}

/**
 * getPortalAnalyticsFn authorizes on `dashboard.read`, a different capability
 * from the `portal.read` that got the reader onto this page — so a deliberate
 * beta-dark posture surfaces here as a query error (BQC-6.7 / F-PEOPLE).
 * Degrade those to friendly copy and keep a generic message for real
 * failures: the raw `.message` was rendering deny reasons like
 * `capability_disabled` at the reader, in destructive red.
 */
function FailedResults({
  error,
  onRetry,
  retrying,
}: Readonly<{ error: unknown; onRetry: () => void; retrying: boolean }>) {
  if (isDarkCapabilityDenial(error)) {
    return (
      <EmptyState
        icon={BarChart3}
        title="Results aren’t available yet"
        description="Portal results aren’t switched on for this property."
      />
    )
  }
  return (
    <RegionError
      message="Results couldn’t be loaded."
      onRetry={onRetry}
      retrying={retrying}
    />
  )
}

function ResultsBody({
  portalId,
  propertyId,
  getPortalAnalytics,
  period,
  compare,
  onSelectionChange,
  pageIsLive = true,
  skipPrivateRating = false,
  publicationState,
  scansCounted = true,
  holding = false,
}: Omit<Props, 'goalLine' | 'goalLinePending'> & Readonly<{ holding?: boolean }>) {
  const { can } = usePermissions()
  const query = useQuery({
    queryKey: portalKeys.analytics(propertyId, portalId, period, compare),
    queryFn: () =>
      getPortalAnalytics({ data: { propertyId, portalId, period, compare } }),
    // Changing the period keeps the page on screen while the
    // new figures load, instead of blanking it.
    placeholderData: keepPreviousData,
  })
  // The server drew the loading state; so does the first browser render.
  const hydrated = useHydrated()
  const data = hydrated ? query.data : undefined
  const loading = !hydrated || query.isLoading
  const { error: queryError, isPlaceholderData: stale } = query

  // A failed read comes before loading: a retry resets a query with no data to
  // pending, and the panel must stay, its button busy, rather than give way to the
  // skeleton and drop focus.
  const failed = hydrated && hasFailed(query)
  if ((loading || holding) && !failed) return <PortalResultsLoading />

  if (failed) {
    return (
      <FailedResults
        error={queryError}
        onRetry={() => void query.refetch()}
        retrying={isRetrying(query)}
      />
    )
  }

  if (!data) return null
  return (
    <PortalAnalyticsContent
      data={data}
      onSelectionChange={onSelectionChange}
      pending={stale ? { period, compare } : null}
      busy={stale}
      place={{
        propertyId,
        portalId,
        isLive: pageIsLive,
        skipPrivateRating,
        publicationState,
        scansCounted,
        // The link opens the manager Inbox, whose route refuses anyone without this.
        canOpenInbox: can('inbox.manage'),
      }}
    />
  )
}
