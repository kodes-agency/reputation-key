import type { GoogleConnectionId, OrganizationId, UserId } from '#/shared/domain/ids'
import type {
  GoogleConnectorDepartureCause,
  GoogleConnectorDepartureStore,
} from './google-connector-departure-store.port.server'

export type PrepareGoogleConnectorDepartureInput = Readonly<{
  organizationId: OrganizationId
  connectorUserId: UserId
  cause: GoogleConnectorDepartureCause
}>

export type PrepareGoogleConnectorDepartureDeps = Readonly<{
  store: GoogleConnectorDepartureStore
  cancelGoogleImportsForConnection: (
    organizationId: OrganizationId,
    connectionId: GoogleConnectionId,
    throughLifecycleVersion: number,
    outcome: 'reconnect_required',
  ) => Promise<unknown>
  clock: () => Date
}>

/**
 * Fence provider use before an AccountAdmin leaves or loses that role, then
 * converge every durable import owned by the affected connection. The fence
 * intentionally lands first: a cancellation failure can be retried without
 * ever reopening provider access.
 */
export const prepareGoogleConnectorDeparture = (
  deps: PrepareGoogleConnectorDepartureDeps,
) => {
  return async (input: PrepareGoogleConnectorDepartureInput) => {
    const result = await deps.store.fenceForDeparture({
      ...input,
      occurredAt: deps.clock(),
    })

    for (const { connectionId, throughLifecycleVersion } of result.connections) {
      await deps.cancelGoogleImportsForConnection(
        input.organizationId,
        connectionId,
        throughLifecycleVersion,
        'reconnect_required',
      )
    }

    return result
  }
}

export type PrepareGoogleConnectorDeparture = ReturnType<
  typeof prepareGoogleConnectorDeparture
>
