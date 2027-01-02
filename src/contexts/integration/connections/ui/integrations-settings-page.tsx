// Integrations settings page — Google Business Profile connection management.
// Lists connected Google accounts with their status and offers connect/disconnect.
// Every way of starting the OAuth ceremony is the one `ConnectGoogleButton`, which
// fetches the URL from the server (state signed server-side) and redirects to Google;
// disconnect revokes the connection for this org.

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { ConnectionUsage } from '../contracts'
import { ChevronDown, Plug } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { EmptyState } from '#/components/ui/empty-state'
import type { Action } from '#/components/hooks/use-action'
import { ConnectGoogleButton } from '#/contexts/integration/connections/ui/connect-google-button'
import type {
  GoogleAuthUrlInput,
  GoogleConnectionDto,
} from '#/contexts/integration/public-api'
import { GoogleConnectionSettingsRow } from '#/contexts/integration/connections/ui/google-connection-settings-row'
import { plural } from '#/shared/format/format'

type ConnectInput = Readonly<{ data: GoogleAuthUrlInput }>
type DisconnectInput = Readonly<{ data: Readonly<{ connectionId: string }> }>

type Props = Readonly<{
  connections: readonly GoogleConnectionDto[]
  usage?: readonly ConnectionUsage[] | null | undefined
  connectGoogle: Action<ConnectInput, { url: string }>
  disconnectGoogle: Action<DisconnectInput, { connection: GoogleConnectionDto }>
}>

type DisconnectedFoldProps = Readonly<{
  accounts: readonly GoogleConnectionDto[]
  /** Properties that still depend on one of these accounts: no reviews, no replies. */
  propertyCount: number
  isOnlyList: boolean
  trigger: RefObject<HTMLButtonElement | null>
  children: ReactNode
}>

/**
 * Disconnected accounts step back behind one line, unless that would hide something
 * to act on: properties that still depend on one, or a page with no other account.
 */
function DisconnectedFold({
  accounts,
  propertyCount,
  isOnlyList,
  trigger,
  children,
}: DisconnectedFoldProps) {
  // What the person chose, and the accounts they saw then. Closing the fold holds
  // for those; an account that is disconnected afterwards opens it again.
  const [choice, setChoice] = useState<Readonly<{
    isOpen: boolean
    seen: readonly string[]
  }> | null>(null)
  const isChoiceCurrent =
    choice !== null &&
    (choice.isOpen || accounts.every(({ id }) => choice.seen.includes(id)))

  return (
    <Collapsible
      className="space-y-2"
      open={isChoiceCurrent ? choice.isOpen : isOnlyList || propertyCount > 0}
      onOpenChange={(isOpen) => setChoice({ isOpen, seen: accounts.map(({ id }) => id) })}
    >
      <CollapsibleTrigger asChild>
        <Button ref={trigger} type="button" variant="ghost" wrap className="group -ml-3">
          Disconnected accounts ({accounts.length})
          {propertyCount > 0
            ? ` · ${plural(propertyCount, 'property', 'properties')}`
            : null}
          <ChevronDown
            aria-hidden="true"
            className="transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  )
}

export function IntegrationsSettingsPage({
  connections,
  usage,
  connectGoogle,
  disconnectGoogle,
}: Props) {
  // A disconnected account leaves the list for the fold, and its Disconnect button
  // with it, so the focus that was on that button goes to the fold.
  const foldTrigger = useRef<HTMLButtonElement>(null)
  const leavingId = useRef<string | null>(null)
  useEffect(() => {
    const hasLeft = connections.some(
      ({ id, status }) => id === leavingId.current && status === 'disconnected',
    )
    if (!hasLeft) return
    leavingId.current = null
    foldTrigger.current?.focus()
  }, [connections])
  const disconnect = async (connectionId: string) => {
    leavingId.current = connectionId
    try {
      await disconnectGoogle({ data: { connectionId } })
    } catch (refusal) {
      leavingId.current = null
      throw refusal
    }
  }

  // Accounts that work come first, then the ones that need attention.
  const current = [
    ...connections.filter((account) => account.status === 'active'),
    ...connections.filter(
      (account) => account.status !== 'active' && account.status !== 'disconnected',
    ),
  ]
  const disconnected = connections.filter((account) => account.status === 'disconnected')
  const accountList = (accounts: readonly GoogleConnectionDto[]) => (
    <div className="divide-y rounded-lg border">
      {accounts.map((connection) => (
        <GoogleConnectionSettingsRow
          key={connection.id}
          connection={connection}
          usage={
            usage === null ? null : usage?.filter((row) => row.account === connection.id)
          }
          getAuthUrl={connectGoogle}
          authorizationPending={connectGoogle.isPending}
          disconnectPending={disconnectGoogle.isPending}
          // The confirmation stays open and says a refusal itself.
          onDisconnect={disconnect}
        />
      ))}
    </div>
  )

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
            {current.length > 0 ? accountList(current) : null}
            {disconnected.length > 0 ? (
              <DisconnectedFold
                accounts={disconnected}
                propertyCount={
                  (usage ?? []).filter((row) =>
                    disconnected.some((account) => account.id === row.account),
                  ).length
                }
                isOnlyList={current.length === 0}
                trigger={foldTrigger}
              >
                {accountList(disconnected)}
              </DisconnectedFold>
            ) : null}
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
