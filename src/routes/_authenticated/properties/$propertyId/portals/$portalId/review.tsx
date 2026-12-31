import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { tenantScope } from '#/shared/queries/tenant-scope'
// The workspace's review page: where a manager checks what guests will see
// before publishing. Publishing is a write, so it is gated like one; a viewer
// who cannot update the portal is told so, with a way back to the portal, rather
// than shown a page whose only action the server would refuse.
import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { can } from '#/shared/domain/permissions'
import { gateControlledRoute } from '#/shared/shell-context/remembered-route-gate'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { actionErrorMessage } from '#/components/hooks/use-action-mutation'
import { PortalReviewPage } from '#/contexts/portal/publication/ui/portal-review/portal-review-page'
import { publishReview } from '#/contexts/portal/publication/ui/portal-review/portal-review-publish'
import { resolveFixPeople } from '#/contexts/portal/publication/ui/portal-review/portal-review-checks'
import { membersQuery, propertyQuery } from '#/routes/-queries/route-queries'
import {
  portalQuery,
  portalReviewQuery,
  portalShareQueries,
  refreshPortalReview,
  responsibleManagersQuery,
} from '../-portal-detail-data'
import { usePortalDetailActions } from '../-portal-detail-actions'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/portals/$portalId/review',
)({
  beforeLoad: async ({ context }) => {
    await gateControlledRoute({
      context,
      data: {
        capability: 'portal.write',
        featureLabel: 'Portals',
      },
    })
    const { role } = context
    if (!can(role, 'portal.update')) {
      // The portal itself opens on its Page tab, which a reader can see.
      throw roleUnavailable('Review and publish', 'portal')
    }
  },
  // Fetched afresh on every entry: a review of stale facts is worse than none.
  // A link preloaded on hover is not reused (`preloadStaleTime: 0`), or a click
  // within the router's 30 s preload window would skip this loader.
  preloadStaleTime: 0,
  loader: async ({ params, context, parentMatchPromise }) => {
    if ((await parentMatchPromise).status !== 'success') return
    // Try again runs the loader. Retry all reads required to show the review.
    const [managers, members] = portalShareQueries(tenantScope(context), params.portalId)
    const { queryClient } = context
    await Promise.all([
      queryClient.fetchQuery({ ...portalReviewQuery(params.portalId), staleTime: 0 }),
      queryClient.ensureQueryData(managers),
      queryClient.ensureQueryData(members),
    ])
  },
  component: PortalWorkspaceReview,
})

function PortalWorkspaceReview() {
  const { propertyId, portalId } = Route.useParams()
  const { tab, section } = Route.useSearch()
  const { user } = Route.useRouteContext()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: portalData } = useSuspenseQuery(portalQuery(portalId))
  const read = useSuspenseQuery(portalReviewQuery(portalId))
  const { data: propData } = useSuspenseQuery(propertyQuery(propertyId))
  const { data: managers } = useSuspenseQuery(responsibleManagersQuery(portalId))
  const { data: membersData } = useSuspenseQuery(membersQuery(useTenantScope()))
  const actions = usePortalDetailActions(propertyId, portalId)
  const { portal } = portalData
  if (!portal) throw notFound()
  // The update that makes a portal live reports through the page: the portal
  // patch is silent on success.
  const goLive = actions.goLive
  const isPublishing = actions.publishChanges.isPending || goLive.isPending

  // The write and what it says live in publishReview; this only wires it up.
  const publish = () =>
    publishReview({
      review: read.data,
      portalId,
      publishChanges: actions.publishChanges,
      goLive,
      notify: toast,
      leave: () =>
        navigate({
          to: '/properties/$propertyId/portals/$portalId',
          params: { propertyId, portalId },
          search: { tab, section },
        }),
      refreshReview: () => refreshPortalReview(queryClient, portalId),
      errorMessage: actionErrorMessage,
    })

  return (
    <PortalReviewPage
      propertyId={propertyId}
      portal={portal}
      read={read}
      timeZone={propData.property.timezone}
      viewerId={user.id}
      fixPeople={resolveFixPeople(managers, membersData.members)}
      tab={tab}
      section={section}
      onPublish={() => void publish()}
      isPublishing={isPublishing}
    />
  )
}
