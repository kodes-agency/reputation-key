import { and, eq, lte, notExists, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { googleImportDiscoveryRecords } from '#/shared/db/schema/google-import-discovery.schema'
import { idempotencyReceipts } from '#/shared/db/schema/outbox.schema'
import { member } from '#/shared/db/schema/auth'
import { permissionVersion } from '#/shared/db/schema/dac.schema'
import type {
  ImportConnectionScope,
  GoogleImportReferenceStore,
} from './durable-import-reference-store.port.server'
import {
  invalidationDigest,
  invalidationScopeFor,
  SERVER_ID_VERSION,
  type DurableImportInvalidationScope,
} from './durable-import-reference-keys.server'
import { acquireDurableImportScopeLocks } from './durable-import-reference-persistence.server'

const INVALIDATION_FENCE_MS = 30_000

type InvalidationMethod = 'invalidateUser' | 'invalidateConnection' | 'invalidateProperty'

type InvalidationInput =
  | Readonly<{ kind: 'user'; organizationId: string; userId: string }>
  | (Readonly<{ kind: 'connection' }> & ImportConnectionScope)
  | Readonly<{ kind: 'property'; organizationId: string; propertyId: string }>

const scopeFor = (input: InvalidationInput): DurableImportInvalidationScope => {
  if (input.kind === 'user') {
    return invalidationScopeFor('user', [input.organizationId, input.userId])
  }
  if (input.kind === 'connection') {
    return invalidationScopeFor('connection', [input.organizationId, input.connectionId])
  }
  return invalidationScopeFor('property', [input.organizationId, input.propertyId])
}

const deleteScope = async (
  tx: Parameters<Parameters<Database['transaction']>[0]>[0],
  input: InvalidationInput,
): Promise<void> => {
  const organization = eq(
    googleImportDiscoveryRecords.organizationId,
    input.organizationId,
  )
  if (input.kind === 'user') {
    // Keep only pages published under the returning admin's current authority.
    const currentAdmin = tx
      .select({ id: member.id })
      .from(member)
      .innerJoin(
        permissionVersion,
        eq(permissionVersion.organizationId, member.organizationId),
      )
      .where(
        and(
          eq(member.organizationId, input.organizationId),
          eq(member.userId, input.userId),
          eq(member.role, 'owner'),
          sql`${googleImportDiscoveryRecords.authorizationVector}->>'permissionVersion' = ${permissionVersion.version}::text`,
        ),
      )
    await tx
      .delete(googleImportDiscoveryRecords)
      .where(
        and(
          organization,
          eq(googleImportDiscoveryRecords.userId, input.userId),
          notExists(currentAdmin),
        ),
      )
  } else if (input.kind === 'connection') {
    await tx
      .delete(googleImportDiscoveryRecords)
      .where(
        and(
          organization,
          eq(googleImportDiscoveryRecords.connectionId, input.connectionId),
          input.throughLifecycleVersion === undefined
            ? undefined
            : lte(
                googleImportDiscoveryRecords.connectionLifecycleVersion,
                input.throughLifecycleVersion,
              ),
        ),
      )
  } else {
    await tx
      .delete(googleImportDiscoveryRecords)
      .where(
        and(
          organization,
          eq(googleImportDiscoveryRecords.affectedPropertyId, input.propertyId),
        ),
      )
  }
}

export const createDurableImportReferenceInvalidation = (
  deps: Readonly<{
    db: Database
    clock: () => Date
  }>,
): Pick<GoogleImportReferenceStore, InvalidationMethod> => {
  const invalidate = async (input: InvalidationInput): Promise<boolean> => {
    const target = scopeFor(input)
    const now = deps.clock()
    const expiresAt = new Date(now.getTime() + INVALIDATION_FENCE_MS)
    try {
      await deps.db.transaction(async (tx) => {
        await acquireDurableImportScopeLocks(tx, [target])
        await deleteScope(tx, input)
        // Publication checks current authority under this scope lock. A
        // blanket fence would block fresh discovery after rejoin or reconnect.
        if (input.kind === 'user') return
        if (input.kind === 'connection' && input.throughLifecycleVersion !== undefined)
          return
        await tx
          .insert(idempotencyReceipts)
          .values({
            scope: 'google_import_discovery',
            key: invalidationDigest(target),
            payload: {
              keyVersion: SERVER_ID_VERSION,
              scopeKind: target.kind,
              invalidatedAt: now.toISOString(),
              expiresAt: expiresAt.toISOString(),
            },
            recordedAt: now,
          })
          .onConflictDoUpdate({
            target: [idempotencyReceipts.scope, idempotencyReceipts.key],
            set: {
              payload: sql`excluded.payload`,
              recordedAt: sql`excluded.recorded_at`,
            },
          })
      })
      return true
    } catch {
      return false
    }
  }

  return Object.freeze({
    invalidateUser: (input) =>
      invalidate({
        kind: 'user',
        organizationId: input.organizationId,
        userId: input.userId,
      }),
    invalidateConnection: (input) => invalidate({ ...input, kind: 'connection' }),
    invalidateProperty: (input) =>
      invalidate({
        kind: 'property',
        organizationId: input.organizationId,
        propertyId: input.propertyId,
      }),
  })
}
