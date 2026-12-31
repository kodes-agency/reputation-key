import { Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import { Alert, AlertTitle, AlertDescription } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { StatusBadge, type StatusPresentation } from '#/components/ui/status-badge'
import { RetryButton } from '#/components/ui/region-error'
import type { PropertySetupStep } from '#/contexts/reporting/public-api'
import { usePermissions } from '#/shared/hooks/usePermissions'
import {
  GOOGLE_BINDING_STATUS,
  type GoogleBindingState,
} from '../../../lifecycle/ui/property-lifecycle-model'
import {
  googleReviewDestinationText,
  type GoogleReviewDestinationSubject,
} from './property-google-destination'

type Props = Readonly<{
  property: GoogleReviewDestinationSubject &
    Readonly<{ id: string; name?: string; address?: string | null }>
  googleIssue?: PropertySetupStep['googleIssue'] | 'checking' | 'unknown'
  retry?: () => void
  retrying?: boolean
}>

/** What each state of the link means for this property; the pill is `GOOGLE_BINDING_STATUS`. */
const BINDING_DETAIL: Readonly<Record<GoogleBindingState, string>> = {
  active: 'Reviews sync from this Business Profile and replies can be published to it.',
  account_confirmation_required:
    'Google needs the Business Profile account confirmed before reviews sync again.',
  disconnected: 'Reviews no longer sync. Relink the Business Profile to resume.',
  unbound: 'No Business Profile is linked to this property yet.',
}

const SYNC_ISSUES: Record<
  NonNullable<Props['googleIssue']> | 'archived',
  {
    badge: StatusPresentation
    description: string
    sync: string
  }
> = {
  reauth_required: {
    badge: { label: 'Reconnect needed', tone: 'warn' },
    description:
      'Review sync and publishing replies are paused. An account admin needs to reauthorize this property’s account in Google accounts.',
    sync: 'Paused',
  },
  unavailable: {
    badge: { label: 'Unavailable', tone: 'warn' },
    description:
      'Review sync and publishing replies are paused. Ask an account admin to check the Google account for this property.',
    sync: 'Paused',
  },
  paused: {
    badge: { label: 'Paused', tone: 'warn' },
    description:
      'Review sync and publishing replies are paused while this property is suspended.',
    sync: 'Paused while suspended',
  },
  archived: {
    badge: { label: 'Archived', tone: 'neutral' },
    description: 'Google work is paused while this property is archived.',
    sync: 'Paused while archived',
  },
  checking: {
    badge: { label: 'Checking…', tone: 'neutral' },
    description: 'Checking Google access for this property.',
    sync: 'Checking…',
  },
  unknown: {
    badge: { label: 'Unknown', tone: 'neutral' },
    description: 'We couldn’t verify Google access for this property.',
    sync: 'Unknown',
  },
}

function googleLinkState(property: Props['property'], googleIssue: Props['googleIssue']) {
  const isLinked = property.googleBindingState === 'active'
  const reconnect =
    property.googleBindingState === 'account_confirmation_required' ||
    property.googleBindingState === 'disconnected'
  const archived = property.lifecycleState === 'archived'
  const issue = archived
    ? 'archived'
    : property.lifecycleState === 'suspended'
      ? 'paused'
      : isLinked
        ? googleIssue
        : undefined
  const problem = issue ? SYNC_ISSUES[issue] : undefined
  const syncLabel =
    problem?.sync ?? (isLinked ? 'Linked to Google' : reconnect ? 'Paused' : 'Not linked')
  const importLabel = isLinked
    ? 'Relink with Google import'
    : reconnect
      ? 'Reconnect this property'
      : 'Link with Google import'
  return { isLinked, reconnect, archived, syncLabel, importLabel, problem, issue }
}

function GoogleManagementActions({
  propertyId,
  state: { isLinked, archived, issue },
}: Readonly<{ propertyId: string; state: ReturnType<typeof googleLinkState> }>) {
  const { can } = usePermissions()
  const canRemove = isLinked && can(archived ? 'property.disconnect' : 'property.archive')
  return (
    <>
      {can('integration.manage') ? (
        <Button
          asChild
          variant={issue === 'reauth_required' ? 'default' : 'ghost'}
          size="sm"
        >
          <Link to="/settings/integrations">
            Open Google accounts
            <ExternalLink aria-hidden="true" />
          </Link>
        </Button>
      ) : null}
      {canRemove ? (
        <Button asChild variant="ghost" size="sm">
          <Link to="/properties/$propertyId/settings/danger" params={{ propertyId }}>
            {archived ? 'Disconnect…' : 'Archive or remove'}
          </Link>
        </Button>
      ) : null}
    </>
  )
}

/**
 * Where this property's reviews come from. Linking is done through the import
 * flow and the Organization's Google connection; disconnecting is destructive,
 * so it lives in the Danger zone with the other lifecycle actions.
 */
export function PropertyGoogleSection({ property, googleIssue, retry, retrying }: Props) {
  const { can } = usePermissions()
  const state = googleLinkState(property, googleIssue)
  const { isLinked, reconnect, syncLabel, importLabel, problem, issue } = state
  const canImport = can('property.import_gbp_v2')

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle as="h2">Google Business Profile</CardTitle>
        <CardDescription>
          {problem?.description ?? BINDING_DETAIL[property.googleBindingState]}
        </CardDescription>
        <CardAction>
          <StatusBadge
            {...(problem?.badge ?? GOOGLE_BINDING_STATUS[property.googleBindingState])}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {reconnect && !problem && (
          <Alert variant="warning">
            <AlertTitle wrap>
              {property.name ?? 'This property'} needs attention
            </AlertTitle>
            <AlertDescription>
              {canImport
                ? 'Choose this location again in Google import. Leave the other locations unselected to keep their links unchanged.'
                : 'An account admin can reconnect this location in Google import.'}
            </AlertDescription>
          </Alert>
        )}
        <DescriptionList termWidth="wide" aria-label="Google review destination">
          {property.name && (
            <DescriptionItem term="Location" note={property.address ?? undefined}>
              {property.name}
            </DescriptionItem>
          )}
          <DescriptionItem term="Review sync">{syncLabel}</DescriptionItem>
          <DescriptionItem term="Review destination">
            {issue === 'paused'
              ? 'On hold while this property is suspended'
              : googleReviewDestinationText(property)}
          </DescriptionItem>
        </DescriptionList>
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2 border-t">
        {issue === 'unknown' && retry ? (
          <RetryButton onRetry={retry} retrying={retrying} />
        ) : null}
        {property.lifecycleState === 'active' && canImport && !problem ? (
          <Button asChild variant={isLinked ? 'outline' : 'default'} size="sm">
            <Link to="/properties/import-google">{importLabel}</Link>
          </Button>
        ) : null}
        <GoogleManagementActions propertyId={property.id} state={state} />
      </CardFooter>
    </Card>
  )
}
