import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { googleConnections } from '#/shared/db/schema/google-connection.schema'
import { member } from '#/shared/db/schema/auth'
import { isOwnerToken } from '#/shared/domain/roles'
import { googleConnectionId } from '#/shared/domain/ids'
import { insertOutboxRow } from '#/shared/outbox/commit'
import type { GoogleConnectorDepartureStore } from './google-connector-departure-store.port.server'
import { integrationGoogleAccountReauthorizationRequired } from '../domain/events'

type LockedConnection = Readonly<{
  id: string
  status: string
  lifecycle_version: number
}>

/**
 * PostgreSQL implementation of the connector-departure fence. Rows are locked
 * in UUID order so concurrent membership/offboarding paths cannot invert lock
 * acquisition. State and one identifier-only fact per transition commit in the
 * same transaction; already-fenced rows are returned for cancellation retry.
 */
export const createGoogleConnectorDepartureStore = (
  db: Database,
): GoogleConnectorDepartureStore => ({
  fenceForDeparture: async (input) => {
    return db.transaction(async (tx) => {
      const locked = await tx.execute(sql`
        SELECT id, status, lifecycle_version
        FROM google_connections
        WHERE organization_id = ${input.organizationId}
          AND COALESCE(credential_authorized_by, connected_by) = ${input.connectorUserId}
          AND credential_use_state = 'active'
          AND status NOT IN ('disconnecting', 'disconnected')
        ORDER BY id
        FOR UPDATE
      `)
      const rows = locked.rows as LockedConnection[]
      // Rejoining or promotion can commit after the handler reads membership.
      // Check again after locking the grants, in case a replacement won that race.
      const current = await tx
        .select({ role: member.role })
        .from(member)
        .where(
          and(
            eq(member.organizationId, input.organizationId),
            eq(member.userId, input.connectorUserId),
          ),
        )
      if (
        current.some(({ role }) => input.cause === 'member_removed' || isOwnerToken(role))
      ) {
        return { connections: [], transitionedConnectionIds: [] }
      }
      // Capture the fence while locked. Reauthorization advances the lifecycle
      // again and can commit as soon as this transaction releases the row.
      const connections = rows.map((row) => ({
        connectionId: googleConnectionId(row.id),
        throughLifecycleVersion:
          row.lifecycle_version + (row.status === 'reauth_required' ? 0 : 1),
      }))
      const transitionedConnectionIds = rows
        .filter((row) => row.status !== 'reauth_required')
        .map((row) => googleConnectionId(row.id))

      if (transitionedConnectionIds.length > 0) {
        const transitioned = await tx
          .update(googleConnections)
          .set({
            status: 'reauth_required',
            lifecycleVersion: sql`${googleConnections.lifecycleVersion} + 1`,
            accessVersion: sql`${googleConnections.accessVersion} + 1`,
            statusReason: `connector_departure_${input.cause}`,
            statusChangedAt: input.occurredAt,
            updatedAt: input.occurredAt,
          })
          .where(
            and(
              eq(googleConnections.organizationId, input.organizationId),
              inArray(googleConnections.id, [...transitionedConnectionIds]),
            ),
          )

          .returning({
            id: googleConnections.id,
            throughLifecycleVersion: googleConnections.lifecycleVersion,
          })

        for (const { id, throughLifecycleVersion } of transitioned) {
          const event = integrationGoogleAccountReauthorizationRequired({
            connectionId: googleConnectionId(id),
            throughLifecycleVersion,
            organizationId: input.organizationId,
            cause: input.cause,
            occurredAt: input.occurredAt,
          })
          await insertOutboxRow(tx, event, { recordedAt: input.occurredAt })
        }
      }

      return { connections, transitionedConnectionIds }
    })
  },
})
