import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { PropertyProfileCard } from '#/contexts/property/profile/ui/property-profile-card'
import { PropertyPublicDisplayNameCard } from '#/contexts/portal/look/ui/property-public-display-name-card'
import { updateProperty } from '#/contexts/property/server/properties'
import { savePropertyPublicDisplayName } from '#/contexts/portal/server/portals'
import { propertyQuery } from '#/routes/-queries/route-queries'
import { can } from '#/shared/domain/permissions'
import { usePermissions } from '#/shared/hooks/usePermissions'
import {
  inboxKeys,
  portalKeys,
  propertyKeys,
  reviewKeys,
} from '#/shared/queries/query-keys'
import { propertyPortalExperienceQuery } from '../-settings-queries'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/settings/profile',
)({
  loader: async ({ params: { propertyId }, context }) => {
    const { role } = context
    if (can(role, 'portal.read')) {
      await context.queryClient.ensureQueryData(propertyPortalExperienceQuery(propertyId))
    }
  },
  component: PropertyProfileSettings,
})

function PropertyProfileSettings() {
  const { propertyId } = Route.useParams()
  const { can: canDo } = usePermissions()
  const { data } = useSuspenseQuery(propertyQuery(propertyId))
  const { data: portalExperience } = useQuery({
    ...propertyPortalExperienceQuery(propertyId),
    enabled: canDo('portal.read'),
  })
  const displayName = portalExperience?.profile?.displayName ?? ''
  const saveProfile = useActionMutation(updateProperty, {
    successMessage: 'Property profile saved',
    invalidateKeys: [
      propertyKeys.detail(propertyId),
      propertyKeys.list(),
      reviewKeys.replyLibrary(propertyId),
      inboxKeys.details(),
    ],
  })
  // The name alone: the brand writer also sends colours, and this page's copy of them
  // can be older than a change made in Property look.
  const savePublicDisplayName = useActionMutation(savePropertyPublicDisplayName, {
    successMessage: 'Public display name saved',
    invalidateKeys: [
      portalKeys.propertyExperience(propertyId),
      reviewKeys.replyLibrary(propertyId),
    ],
  })

  return (
    <>
      <PropertyProfileCard
        key={`${propertyId}:${data.property.profileVersion}:${data.property.updatedAt}`}
        property={data.property}
        canEdit={canDo('property.update')}
        updateProperty={saveProfile}
      />
      {portalExperience ? (
        <PropertyPublicDisplayNameCard
          // Mounted again on the saved name, so the form starts from it (Reset).
          key={`${propertyId}:display-name:${displayName}`}
          propertyId={propertyId}
          displayName={displayName}
          nameConfirmed={portalExperience.publicDisplayNameConfirmed}
          propertyName={data.property.name}
          action={savePublicDisplayName}
        />
      ) : null}
    </>
  )
}
