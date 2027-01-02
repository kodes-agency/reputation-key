import { and, asc, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { googleImportItems, googleImports } from '#/shared/db/schema/google-import.schema'
import type { Clock } from '#/shared/domain/clock'
import {
  GBP_IMPORT_ITEM_STATUSES,
  GOOGLE_PROPERTY_IMPORT_CONTRACT_VERSION,
  IMPORT_OUTCOME_PRESENTATION,
  getImportOutcomePresentation,
  isImportProfileField,
  type GbpImportItemStatus,
  type ImportParentStatus,
  type ImportProgressDto,
  type ImportProgressItemDto,
} from '../application/google-import-contract'
import { googleImportProgressPollAfterMs } from './import-progress-policy.server'
import { parentScope } from './import-store-helpers.server'

type Item = typeof googleImportItems.$inferSelect

function progressItem(row: Item): ImportProgressItemDto {
  const presentation = row.outcomeCode
    ? getImportOutcomePresentation(row.outcomeCode)
    : null
  const retryable =
    (presentation?.retryable ?? false) &&
    row.connectionId !== null &&
    row.providerAccountSuffix !== null &&
    row.providerLocationSuffix !== null
  return {
    itemId: row.id,
    propertyName: row.propertyName,
    action: row.action,
    status: row.status,
    outcomeCode: row.outcomeCode,
    messageKey: `property_import.${row.outcomeCode ?? row.status}`,
    retryable,
    retryRevision: row.retryRevision,
    // Reconnect is the recovery option at failure time. The scrubbed item
    // cannot tell us whether the manager has since restored the grant.
    userAction:
      retryable || row.outcomeCode === 'reconnect_required'
        ? (presentation?.userAction ?? 'none')
        : 'none',
    propertyId: ['imported', 'relinked', 'already_exists'].includes(row.status)
      ? row.destinationPropertyId
      : null,
    invalidProfileField:
      row.outcomeCode === 'tenant_profile_invalid' &&
      isImportProfileField(row.invalidProfileField)
        ? row.invalidProfileField
        : null,
  }
}

type ItemGroup = Readonly<{
  status: GbpImportItemStatus
  outcomeCode: Item['outcomeCode']
  count: number
  attempted: boolean
}>
type StatusCounts = Readonly<Record<GbpImportItemStatus, number>>

const countByStatus = (groups: readonly ItemGroup[]): StatusCounts =>
  Object.fromEntries(
    GBP_IMPORT_ITEM_STATUSES.map((status) => [
      status,
      groups
        .filter((group) => group.status === status)
        .reduce((total, group) => total + group.count, 0),
    ]),
  ) as Record<GbpImportItemStatus, number>

/** How the finished items ended; an item without an outcome says nothing. */
function outcomeKinds(groups: readonly ItemGroup[]) {
  const kinds = groups.flatMap(({ outcomeCode }) =>
    outcomeCode ? [IMPORT_OUTCOME_PRESENTATION[outcomeCode].reducerClass] : [],
  )
  const hasSuccess = kinds.includes('success')
  return {
    hasSuccess,
    hasPositive: hasSuccess || kinds.includes('benign_skip'),
    hasFailure: kinds.includes('failure'),
    isAllCancelled: kinds.every((kind) => kind === 'cancellation'),
  }
}

function finishedStatus(
  groups: readonly ItemGroup[],
  counts: StatusCounts,
  totalCount: number,
): ImportParentStatus {
  const { hasSuccess, hasPositive, hasFailure, isAllCancelled } = outcomeKinds(groups)
  if (hasSuccess && counts.imported + counts.relinked === totalCount) return 'completed'
  if (!hasPositive && isAllCancelled) return 'cancelled'
  if (!hasPositive && hasFailure) return 'failed'
  // A location that was already linked is no issue by itself.
  return hasPositive && counts.failed === 0 && counts.cancelled === 0
    ? 'completed'
    : 'completed_with_issues'
}

function parentStatus(
  groups: readonly ItemGroup[],
  counts: StatusCounts,
  totalCount: number,
  hasFinishedBefore: boolean,
): ImportParentStatus {
  if (counts.pending + counts.processing === 0) {
    return finishedStatus(groups, counts, totalCount)
  }
  const hasStarted = hasFinishedBefore || groups.some((group) => group.attempted)
  return counts.pending === totalCount && !hasStarted ? 'queued' : 'processing'
}

/** Counts and outcomes come from checkpoints; there are no writable progress counters. */
export async function getImportProgress(
  db: Database,
  organizationId: string,
  importId: string,
  clock: Clock,
  initiatedBy?: string,
): Promise<ImportProgressDto | null> {
  return db.transaction(
    async (tx) => {
      const [parent] = await tx
        .select()
        .from(googleImports)
        .where(
          and(
            parentScope(organizationId, importId),
            initiatedBy === undefined
              ? undefined
              : eq(googleImports.initiatedBy, initiatedBy),
          ),
        )
        .limit(1)
      if (!parent) return null
      const groups = await tx
        .select({
          status: googleImportItems.status,
          outcomeCode: googleImportItems.outcomeCode,
          count: sql<number>`count(*)::integer`,
          attempted: sql<boolean>`bool_or(${googleImportItems.highestAttemptForRevision} > 0)`,
        })
        .from(googleImportItems)
        .where(
          and(
            eq(googleImportItems.organizationId, organizationId),
            eq(googleImportItems.importId, importId),
          ),
        )
        .groupBy(googleImportItems.status, googleImportItems.outcomeCode)
      const counts = countByStatus(groups)
      const totalCount = Object.values(counts).reduce((a, b) => a + b, 0)
      if (totalCount !== parent.totalCount)
        throw new Error('Google import item checkpoint is incomplete')
      const processedCount = totalCount - counts.pending - counts.processing
      const status = parentStatus(
        groups,
        counts,
        totalCount,
        parent.firstTerminalAt !== null,
      )
      const rows = await tx
        .select()
        .from(googleImportItems)
        .where(
          and(
            eq(googleImportItems.organizationId, organizationId),
            eq(googleImportItems.importId, importId),
          ),
        )
        .orderBy(asc(googleImportItems.createdAt), asc(googleImportItems.id))
      const items = rows.map(progressItem)
      return {
        contractVersion: GOOGLE_PROPERTY_IMPORT_CONTRACT_VERSION,
        importJobId: parent.id,
        requestId: parent.requestId,
        status,
        totalCount,
        processedCount,
        counts,
        items,
        canRetry: items.some((item) => item.retryable),
        pollAfterMs: googleImportProgressPollAfterMs(
          status,
          parent.updatedAt.getTime(),
          clock().getTime(),
        ),
        purgeAt: parent.purgeAt?.toISOString() ?? null,
        updatedAt: parent.updatedAt.toISOString(),
      }
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
}
