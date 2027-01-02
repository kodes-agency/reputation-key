import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { ConnectionUsage } from '../contracts'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { offersPropertySearch, searchMatcher } from '#/components/ui/property-search'
import { SearchField } from '#/components/ui/search-field'
import { InlineLink } from '#/components/ui/inline-link'
import { ConnectGoogleButton } from './connect-google-button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { StatusBadge, type StatusMap } from '#/components/ui/status-badge'
import type {
  GoogleAuthUrlInput,
  GoogleConnectionDto,
  GoogleConnectionStatus,
} from '#/contexts/integration/public-api'
import { googleConnectionLabel } from './google-connection-label'
import {
  accountEmailConsentForConnection,
  reauthorizationForConnection,
} from './google-connection-authorization'

type Props = Readonly<{
  connection: GoogleConnectionDto
  usage?: readonly ConnectionUsage[] | null | undefined
  /** Starts a Google authorization: the page's one request, which every button here uses. */
  getAuthUrl: (opts: { data: GoogleAuthUrlInput }) => Promise<{ url: string }>
  /** Another authorization is starting; this row waits for it. */
  authorizationPending: boolean
  disconnectPending: boolean
  /** Rejects with the refusal, which the confirmation says in place. */
  onDisconnect: (connectionId: string) => Promise<unknown>
}>

const CONNECTION_STATUS: StatusMap<GoogleConnectionStatus> = {
  pending: { label: 'Connecting…', tone: 'neutral' },
  active: { label: 'Connected', tone: 'positive' },
  degraded: { label: 'Temporarily unavailable', tone: 'warn' },
  reauth_required: { label: 'Needs attention', tone: 'warn' },
  disconnecting: { label: 'Disconnecting…', tone: 'neutral' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
  failed: { label: 'Connection unavailable', tone: 'negative' },
}

/** A few properties are shown outright; so is any list with one that needs a person. */
const OPEN_UP_TO_PROPERTIES = 3

function LinkedProperties({ usage }: Readonly<{ usage: readonly ConnectionUsage[] }>) {
  const [query, setQuery] = useState('')
  const searchable = offersPropertySearch(usage.length)
  const matches = searchMatcher(query)
  const visible = searchable ? usage.filter((row) => matches(row.name)) : usage

  return (
    <Collapsible
      className="mt-2"
      defaultOpen={
        usage.length <= OPEN_UP_TO_PROPERTIES ||
        usage.some((row) => row.state !== 'active')
      }
    >
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="group -ml-3">
          {usage.length} {usage.length === 1 ? 'property' : 'properties'} on this account
          <ChevronDown
            aria-hidden="true"
            className="transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 pt-1">
        {searchable ? (
          <SearchField label="Find a property" value={query} onValueChange={setQuery} />
        ) : null}
        {visible.length === 0 ? (
          <p className="text-sm text-muted-foreground" role="status">
            No matching properties.
          </p>
        ) : null}
        <ul className="space-y-1">
          {visible.map((row) => (
            <li key={row.propertyId} className="text-sm">
              <InlineLink
                standalone
                to="/properties/$propertyId/settings/google"
                params={{ propertyId: row.propertyId }}
              >
                {row.name}
                {row.state !== 'active' && (
                  <span className="text-warn">
                    {' '}
                    ·{' '}
                    {row.state === 'account_confirmation_required'
                      ? 'Confirm account'
                      : 'Check connection'}
                  </span>
                )}
              </InlineLink>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function GoogleConnectionSettingsRow({
  connection,
  usage,
  getAuthUrl,
  authorizationPending,
  disconnectPending,
  onDisconnect,
}: Props) {
  const reauthorization = reauthorizationForConnection(connection)
  const accountEmailConsent = accountEmailConsentForConnection(connection)

  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium wrap-anywhere">
            {googleConnectionLabel(connection)}
          </p>
          <StatusBadge status={connection.status} map={CONNECTION_STATUS} />
        </div>
        {usage === null ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Property links unavailable.
          </p>
        ) : usage && usage.length > 0 ? (
          <LinkedProperties usage={usage} />
        ) : null}
        {reauthorization ? (
          <p className="mt-2 max-w-lg text-sm text-muted-foreground">
            Google needs your permission again to keep this connection working.
          </p>
        ) : accountEmailConsent ? (
          <p className="mt-2 max-w-lg text-sm text-muted-foreground">
            Sign in with the same Google account once more to show which account this is.
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {reauthorization ? (
          <ConnectGoogleButton
            getAuthUrl={getAuthUrl}
            request={reauthorization}
            label="Reauthorize"
            variant="outline"
            size="sm"
            disabled={authorizationPending}
          />
        ) : accountEmailConsent ? (
          <ConnectGoogleButton
            getAuthUrl={getAuthUrl}
            request={accountEmailConsent}
            label="Show account email"
            variant="outline"
            size="sm"
            disabled={authorizationPending}
          />
        ) : null}
        {/* Account-wide access revocation affects every bound Property, so it
            confirms here too. Imported content keeps its existing expiry,
            30 days from the last successful fetch, rather than from disconnect.
            The red belongs to the confirmation, because this button stops reviews
            and replies for every property of the account and almost nobody wants
            it. */}
        {connection.status === 'disconnected' ? null : (
          <ConfirmationDialog
            trigger={
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disconnectPending}
              >
                Disconnect
              </Button>
            }
            title="Disconnect this Google account?"
            description="RepKey stops syncing and replying through this account for every property that uses it, and revokes its access. Imported reviews and replies stay in the Inbox until 30 days after they were last fetched from Google. Disconnecting does not restart that clock. Nothing is deleted on Google."
            cancelLabel="Keep connected"
            confirmLabel="Disconnect account"
            pendingLabel="Disconnecting…"
            tone="destructive"
            onConfirm={() => onDisconnect(connection.id)}
          />
        )}
      </div>
    </div>
  )
}
