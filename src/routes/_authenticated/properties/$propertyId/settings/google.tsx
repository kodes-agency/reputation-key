import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { hasFailed } from '#/components/hooks/is-retrying'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { PropertyGoogleSection } from '#/contexts/property/profile/ui/settings/property-google-section'
import { propertyQuery, propertySetupQuery } from '#/routes/-queries/route-queries'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/settings/google',
)({
  component: PropertyGoogleSettings,
})

function PropertyGoogleSettings() {
  const { propertyId } = Route.useParams()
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
  return (
    <PropertyGoogleSection
      property={data.property}
      googleIssue={googleIssue}
      retry={tryAgain}
      retrying={setup.isFetching || reloading}
    />
  )
}
