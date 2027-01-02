import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { hasFailed } from '#/components/hooks/is-retrying'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { PropertyGoogleSection } from '#/contexts/property/profile/ui/settings/property-google-section'
import { PropertyInboxStartCard } from '#/contexts/property/profile/ui/settings/property-inbox-start-card'
import { updateProperty } from '#/contexts/property/server/properties'
import { propertyQuery, propertySetupQuery } from '#/routes/-queries/route-queries'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { dashboardKeys, inboxKeys, propertyKeys } from '#/shared/queries/query-keys'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/settings/google',
)({
  component: PropertyGoogleSettings,
})

function PropertyGoogleSettings() {
  const { propertyId } = Route.useParams()
  const { can } = usePermissions()
  const { data } = useSuspenseQuery(propertyQuery(propertyId))
  // The settings layout already loads this scoped read for the setup strip.
  const setup = useQuery(propertySetupQuery(propertyId))
  const { tryAgain, reloading } = useReadRetry(() => void setup.refetch())
  const link = setup.data?.steps.find((step) => step.key === 'google_linked')
  const googleIssue = hasFailed(setup)
    ? 'unknown'
    : setup.isPending
      ? 'checking'
      : !link || setup.data?.propertyId !== propertyId
        ? 'unknown'
        : (link.googleIssue ?? (link.status === 'complete' ? undefined : 'unknown'))
  const saveInboxStart = useActionMutation(updateProperty, {
    successMessage: 'Inbox start saved',
    // The day decides what every Inbox list and number of the property holds.
    invalidateKeys: [
      propertyKeys.list(),
      propertyKeys.detail(propertyId),
      inboxKeys.lists(),
      inboxKeys.counts(),
      inboxKeys.lastVisitCount(),
      dashboardKeys.all,
    ],
  })
  return (
    <>
      <PropertyGoogleSection
        property={data.property}
        googleIssue={googleIssue}
        retry={tryAgain}
        retrying={setup.isFetching || reloading}
      />
      {data.property.googleBindingState === 'unbound' ? null : (
        <PropertyInboxStartCard
          // Mounted again on the saved answer, so the form starts from it.
          key={`${propertyId}:${data.property.inboxHistory ?? 'default'}`}
          property={data.property}
          canEdit={can('property.update')}
          updateProperty={saveInboxStart}
        />
      )}
    </>
  )
}
