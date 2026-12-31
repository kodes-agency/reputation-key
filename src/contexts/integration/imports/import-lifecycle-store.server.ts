import { and, asc, eq, inArray, isNotNull, lte, notExists, or, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { googleImportItems, googleImports } from '#/shared/db/schema/google-import.schema'
import { member } from '#/shared/db/schema/auth'
import { permissionVersion } from '#/shared/db/schema/dac.schema'
import type {
  GoogleImportLifecycleScope,
  GoogleImportStore,
} from './import-store.port.server'
import { assertLifecycleSweepLimit } from './import-store-helpers.server'

function lifecycleScopePredicate(db: Database, scope: GoogleImportLifecycleScope) {
  const tenant = and(
    eq(googleImports.organizationId, scope.organizationId),
    eq(googleImportItems.organizationId, scope.organizationId),
  )
  switch (scope.kind) {
    case 'user': {
      const currentAdmin = db
        .select({ id: member.id })
        .from(member)
        .innerJoin(
          permissionVersion,
          eq(permissionVersion.organizationId, member.organizationId),
        )
        .where(
          and(
            eq(member.organizationId, scope.organizationId),
            eq(permissionVersion.organizationId, scope.organizationId),
            eq(member.userId, scope.userId),
            eq(member.role, 'owner'),
            eq(permissionVersion.version, googleImportItems.expectedPermissionVersion),
          ),
        )
      // Rejoining cannot revive prior imports. Keep only the current admin's
      // generation. A scrubbed sibling has no authority and cannot fence its parent.
      return and(
        tenant,
        eq(googleImports.initiatedBy, scope.userId),
        isNotNull(googleImportItems.expectedPermissionVersion),
        notExists(currentAdmin),
      )
    }
    case 'connection':
      return and(
        tenant,
        eq(googleImportItems.connectionId, scope.connectionId),
        scope.throughLifecycleVersion === undefined
          ? undefined
          : lte(
              googleImportItems.expectedConnectionLifecycleVersion,
              scope.throughLifecycleVersion,
            ),
      )
    case 'request':
      return and(tenant, eq(googleImports.id, scope.importJobId))
  }
}

// Provider authority still held by an item: the lifecycle sweeps for a
// connection, user or request visit these rows to cancel and scrub them.
// The destination Property is deliberately absent: a terminal `imported` row
// keeps it as a plain internal reference and holds no authority through it.
const lifecycleAuthorityPresent = or(
  sql`${googleImportItems.status} IN ('pending', 'processing')`,
  eq(googleImportItems.outcomeCode, 'temporarily_unavailable'),
  isNotNull(googleImportItems.connectionId),
  isNotNull(googleImportItems.existingPropertyId),
  isNotNull(googleImportItems.providerAccountSuffix),
  isNotNull(googleImportItems.providerLocationSuffix),
  isNotNull(googleImportItems.expectedConnectionLifecycleVersion),
  isNotNull(googleImportItems.expectedConnectionAccessVersion),
  isNotNull(googleImportItems.expectedCredentialGeneration),
  isNotNull(googleImportItems.expectedSourceEpoch),
  isNotNull(googleImportItems.expectedProfileVersion),
)

export function createImportLifecycleStore(
  db: Database,
): Pick<
  GoogleImportStore,
  | 'listLifecycleScopeParents'
  | 'fenceLifecycleParent'
  | 'listLifecycleScopeItems'
  | 'scrubLifecycleItems'
> {
  return {
    listLifecycleScopeParents: async (scope, limit) => {
      assertLifecycleSweepLimit(limit)
      return db
        .selectDistinct({
          organizationId: googleImports.organizationId,
          importJobId: googleImports.id,
        })
        .from(googleImports)
        .innerJoin(
          googleImportItems,
          and(
            eq(googleImportItems.organizationId, googleImports.organizationId),
            eq(googleImportItems.importId, googleImports.id),
          ),
        )
        .where(
          and(lifecycleScopePredicate(db, scope), eq(googleImports.deletionFence, 0)),
        )
        .orderBy(asc(googleImports.id))
        .limit(limit)
    },

    fenceLifecycleParent: async (input) => {
      const [fenced] = await db
        .update(googleImports)
        .set({
          deletionFence: sql`${googleImports.deletionFence} + 1`,
          updatedAt: input.now,
        })
        .where(
          and(
            eq(googleImports.organizationId, input.organizationId),
            eq(googleImports.id, input.importJobId),
            eq(googleImports.deletionFence, 0),
          ),
        )
        .returning({ id: googleImports.id })
      return fenced ? ('fenced' as const) : ('lost' as const)
    },

    listLifecycleScopeItems: async (scope, limit) => {
      assertLifecycleSweepLimit(limit)
      const rows = await db
        .select({
          organizationId: googleImportItems.organizationId,
          importJobId: googleImportItems.importId,
          itemId: googleImportItems.id,
          retryRevision: googleImportItems.retryRevision,
          dispatchEpoch: googleImportItems.dispatchEpoch,
          status: googleImportItems.status,
          outcomeCode: googleImportItems.outcomeCode,
        })
        .from(googleImportItems)
        .innerJoin(
          googleImports,
          and(
            eq(googleImports.organizationId, googleImportItems.organizationId),
            eq(googleImports.id, googleImportItems.importId),
          ),
        )
        .where(and(lifecycleScopePredicate(db, scope), lifecycleAuthorityPresent))
        .orderBy(asc(googleImportItems.createdAt), asc(googleImportItems.id))
        .limit(limit)
      return rows.map((row) => ({
        organizationId: row.organizationId,
        importJobId: row.importJobId,
        itemId: row.itemId,
        retryRevision: row.retryRevision,
        active:
          row.status === 'pending' ||
          row.status === 'processing' ||
          row.outcomeCode === 'temporarily_unavailable',
      }))
    },

    scrubLifecycleItems: async (input) => {
      const itemIds = [...new Set(input.itemIds)]
      if (itemIds.length < 1 || itemIds.length > 100) {
        throw new Error('google import lifecycle scrub requires 1 to 100 unique items')
      }
      const rows = await db
        .update(googleImportItems)
        .set({
          connectionId: null,
          existingPropertyId: null,
          // Receipt reconciliation (or a worker racing cancellation) can
          // have completed this item since the batch was read.
          destinationPropertyId: sql`case
              when ${googleImportItems.status} in ('imported', 'relinked', 'already_exists')
              then ${googleImportItems.destinationPropertyId}
              else null end`,
          providerAccountSuffix: null,
          providerLocationSuffix: null,
          googleReviewUri: null,
          googlePrimaryCategory: null,
          expectedConnectionLifecycleVersion: null,
          expectedConnectionAccessVersion: null,
          expectedCredentialGeneration: null,
          expectedExecutionPolicyVersion: null,
          expectedActorRole: null,
          expectedPermissionDigest: null,
          expectedPrincipalKind: null,
          expectedPermissionVersion: null,
          expectedSourceEpoch: null,
          expectedProfileVersion: null,
          claimFence: null,
          claimLeaseExpiresAt: null,
          updatedAt: input.now,
        })
        .where(
          and(
            eq(googleImportItems.organizationId, input.organizationId),
            inArray(googleImportItems.id, itemIds),
            sql`${googleImportItems.status} NOT IN ('pending', 'processing')`,
            sql`${googleImportItems.outcomeCode} <> 'temporarily_unavailable'`,
          ),
        )
        .returning({ id: googleImportItems.id })
      return rows.length
    },
  }
}
