// The Property look: the photo, colours, name and logo, and default languages
// every portal of a Property starts with (a portal can
// have its own photo, colours, or name and logo). The route owns the
// reads and the two autosaved writes; the page draws them.
import { createFileRoute } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { can } from '#/shared/domain/permissions'
import { gateControlledRoute } from '#/shared/shell-context/remembered-route-gate'
import { portalKeys, reviewKeys } from '#/shared/queries/query-keys'
import { useCapabilities } from '#/shared/hooks/useCapabilities'
import { useTakeDownImage } from './-portal-media-takedown'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { getPortalPreview } from '#/contexts/portal/server/portal-preview'
import { savePropertyPublicDisplayName } from '#/contexts/portal/server/portals'
import { getPortalReview } from '#/contexts/portal/server/portal-review'
import { publishPortalsChanges } from '#/contexts/portal/server/portal-publish-changes'
import {
  savePropertyDefaultGuestLocales,
  savePropertyHero,
  savePropertyLogo,
  savePropertyLook,
} from '#/contexts/portal/server/property-look'
import { PropertyLookPage } from '#/contexts/portal/look/ui/property-look-page'
import { savedDescriptions } from '#/contexts/portal/look/ui/property-photo-rules'
import { propertyQuery } from '#/routes/-queries/route-queries'
import { propertyPortalExperienceQuery } from '../-settings-queries'
import { portalOverviewQuery } from './-portal-overview-data'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/portals/look',
)({
  staticData: {
    page: {
      title: 'Property look',
      tier: 'dashboard',
      under: 'portals',
      loading: 'split',
    },
  },
  beforeLoad: async ({ context }) => {
    await gateControlledRoute({
      context,
      data: {
        capability: 'portal.read',
        featureLabel: 'Portals',
      },
    })
    const { role } = context
    if (!can(role, 'portal.read')) throw roleUnavailable('Property look', 'properties')
  },
  staleTime: 30_000,
  loader: async ({ params, context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(portalOverviewQuery(params.propertyId)),
      context.queryClient.ensureQueryData(
        propertyPortalExperienceQuery(params.propertyId),
      ),
      context.queryClient.ensureQueryData(propertyQuery(params.propertyId)),
    ])
  },
  component: PropertyLookRoute,
})

function PropertyLookRoute() {
  const { propertyId } = Route.useParams()
  const queryClient = useQueryClient()
  const { has } = useCapabilities()
  const { can: canDo } = usePermissions()
  const { data: overview, isRefetchError } = useSuspenseQuery(
    portalOverviewQuery(propertyId),
  )
  const { data: experience } = useSuspenseQuery(propertyPortalExperienceQuery(propertyId))
  const { data: property } = useSuspenseQuery(propertyQuery(propertyId))

  // What a look edit and a publish both change: what every portal's draft
  // preview draws and what each live portal has waiting to publish.
  const refreshPublished = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: portalKeys.propertyExperience(propertyId),
      }),
      queryClient.invalidateQueries({ queryKey: portalKeys.overview(propertyId) }),
      ...overview.portals.map((row) =>
        queryClient.invalidateQueries({
          queryKey: portalKeys.publicationHistory(row.portalId),
        }),
      ),
    ])
  }
  // A look edit also changes what the batch review would say, so it is read again.
  const refreshPortals = async () => {
    await Promise.all([
      refreshPublished(),
      queryClient.invalidateQueries({ queryKey: portalKeys.lookReview(propertyId) }),
    ])
  }
  const saveLook = useActionMutation(savePropertyLook, { onSuccess: refreshPortals })
  // A publish refreshes the same things, but not the batch review: the dialog
  // shows what the publish answered, and waiting for every live portal to be
  // reviewed again would hold the next request back for nothing. A request that
  // failed may still have published some of its portals, so it refreshes too.
  const publishPortals = useActionMutation(publishPortalsChanges, {
    onSuccess: refreshPublished,
    onError: () => void refreshPublished(),
  })
  // The name alone, for a property that has none yet: the page opens once it is saved.
  const saveDisplayName = useActionMutation(savePropertyPublicDisplayName, {
    successMessage: 'Public display name saved',
    invalidateKeys: [
      portalKeys.propertyExperience(propertyId),
      reviewKeys.replyLibrary(propertyId),
    ],
  })
  const saveLocales = useActionMutation(savePropertyDefaultGuestLocales, {
    // New portals read them in the New portal dialog.
    invalidateKeys: [portalKeys.creationOptions(propertyId)],
  })
  // A photograph or logo changes what every portal's draft preview draws, and what each live
  // portal has waiting to publish, exactly as the colours do.
  const saveHero = useActionMutation(savePropertyHero, { onSuccess: refreshPortals })
  const saveLogo = useActionMutation(savePropertyLogo, { onSuccess: refreshPortals })
  const takeDownImage = useTakeDownImage()

  return (
    <PropertyLookPage
      propertyId={propertyId}
      propertyName={property.property.name}
      businessFamily={property.property.businessFamily}
      profile={experience.profile}
      canEdit={experience.canManagePropertyBrand && has('portal.write')}
      rows={overview.portals}
      rowsOutdated={isRefetchError}
      getPortalPreview={getPortalPreview}
      getPortalReview={getPortalReview}
      publishPortals={publishPortals}
      canPublish={canDo('portal.update') && has('portal.write')}
      saveDisplayName={saveDisplayName}
      saveLook={saveLook}
      saveLocales={saveLocales}
      saveHero={saveHero}
      saveLogo={saveLogo}
      takeDownImage={takeDownImage}
      media={experience.media}
      photoDescriptions={savedDescriptions(experience.content)}
    />
  )
}
