// Integrations settings page — Google Business Profile connection management.
// Lists connected Google accounts with their status and offers connect/disconnect.
// Every way of starting the OAuth ceremony is the one `ConnectGoogleButton`, which
// fetches the URL from the server (state signed server-side) and redirects to Google;
// disconnect revokes the connection for this org.

import type { ConnectionUsage } from '../contracts'
import { Plug } from 'lucide-react'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { EmptyState } from '#/components/ui/empty-state'
import type { Action } from '#/components/hooks/use-action'
import { ConnectGoogleButton } from '#/contexts/integration/connections/ui/connect-google-button'
import type {
  GoogleAuthUrlInput,
  GoogleConnectionDto,
} from '#/contexts/integration/public-api'
import { GoogleConnectionSettingsRow } from '#/contexts/integration/connections/ui/google-connection-settings-row'

type ConnectInput = Readonly<{ data: GoogleAuthUrlInput }>
type DisconnectInput = Readonly<{ data: Readonly<{ connectionId: string }> }>

type Props = Readonly<{
  connections: readonly GoogleConnectionDto[]
  usage?: readonly ConnectionUsage[] | null | undefined
  connectGoogle: Action<ConnectInput, { url: string }>
  disconnectGoogle: Action<DisconnectInput, { connection: GoogleConnectionDto }>
}>

export function IntegrationsSettingsPage({
  connections,
  usage,
  connectGoogle,
  disconnectGoogle,
}: Props) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">
          {connections.length
            ? `${connections.filter((account) => account.status === 'active').length} connected`
            : 'Google Business Profile'}
        </CardTitle>
        <CardDescription>
          Disconnecting an account affects every property that uses it. To remove one
          property, archive it first in its own settings.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {connections.length === 0 ? (
          <EmptyState
            icon={Plug}
            title="Not connected"
            description="Connect a Google account to start importing your business profile data."
            action={<ConnectGoogleButton getAuthUrl={connectGoogle} />}
          />
        ) : (
          <>
            <div className="divide-y rounded-lg border">
              {connections.map((connection) => (
                <GoogleConnectionSettingsRow
                  key={connection.id}
                  connection={connection}
                  usage={
                    usage === null
                      ? null
                      : usage?.filter((row) => row.account === connection.id)
                  }
                  getAuthUrl={connectGoogle}
                  authorizationPending={connectGoogle.isPending}
                  disconnectPending={disconnectGoogle.isPending}
                  // The confirmation stays open and says a refusal itself.
                  onDisconnect={(connectionId) =>
                    disconnectGoogle({ data: { connectionId } })
                  }
                />
              ))}
            </div>
            <ConnectGoogleButton
              getAuthUrl={connectGoogle}
              label="Connect another account"
              disabled={connectGoogle.isPending}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}
