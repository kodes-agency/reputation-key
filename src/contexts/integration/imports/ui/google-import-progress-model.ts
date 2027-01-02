import type {
  GbpImportItemStatus,
  ImportOutcomeCode,
  ImportParentStatus,
  ImportProfileField,
  ImportProgressDto,
  ImportProgressItemDto,
} from '#/contexts/integration/public-api'

const ITEM_STATUS_MESSAGES: Record<GbpImportItemStatus, string> = {
  pending: 'Waiting to start',
  processing: 'Importing property',
  imported: 'Property imported',
  relinked: 'Existing property linked',
  already_exists: 'Property already exists',
  failed: 'Import failed',
  cancelled: 'Import canceled',
}

const OUTCOME_MESSAGES: Record<ImportOutcomeCode, string> = {
  imported: 'Property imported',
  relinked: 'Existing property linked',
  already_exists: 'Property already exists',
  active_binding_conflict:
    'This Google location is linked elsewhere. Rediscover locations.',
  stale_binding: 'This location changed. Rediscover locations before importing.',
  reauthentication_required: 'Reconnect Google to continue.',
  reconnect_required:
    'Google access was lost during import. Reconnect if needed, then import again.',
  authorization_changed: 'Import stopped because access changed.',
  user_cancelled: 'Import canceled.',
  policy_disabled: 'Import stopped because this feature is unavailable.',
  organization_suspended: 'Import stopped because the organization is suspended.',
  property_suspended: 'Import stopped because the property is suspended.',
  property_deleted: 'Import stopped because the property was deleted.',
  temporarily_unavailable: 'Import is temporarily unavailable. Try again.',
  cleanup_required: 'Import could not finish safely. Contact support.',
  internal_error: 'Import could not be completed.',
  tenant_profile_invalid:
    'A property detail was rejected. Correct it and import this location again.',
}

const PROFILE_FIELD_MESSAGES: Record<ImportProfileField, string> = {
  name: 'The property name was rejected. Correct it and import this location again.',
  timezone:
    'The timezone was rejected. Choose a valid timezone and import this location again.',
  country:
    'The country was rejected. Choose a valid country and import this location again.',
}

/** How the import reads to the person: the server's status, or one they stopped. */
export type ImportStanding = ImportParentStatus | 'stopped'

const PARENT_MESSAGES: Record<ImportStanding, string> = {
  queued: 'Import queued',
  processing: 'Import in progress',
  completed: 'Import complete',
  completed_with_issues: 'Import complete with issues',
  failed: 'Import failed',
  cancelled: 'Import canceled',
  stopped: 'Import stopped',
}

export function importItemMessage(
  item: Readonly<{
    status: GbpImportItemStatus
    outcomeCode: ImportOutcomeCode | null
    invalidProfileField?: ImportProfileField | null
  }>,
): string {
  if (item.outcomeCode === 'tenant_profile_invalid' && item.invalidProfileField) {
    return PROFILE_FIELD_MESSAGES[item.invalidProfileField]
  }
  return item.outcomeCode
    ? OUTCOME_MESSAGES[item.outcomeCode]
    : ITEM_STATUS_MESSAGES[item.status]
}

/** A rejected profile is fixed by importing the location again, not by a retry. */
export function importItemNeedsReimport(
  item: Readonly<{ outcomeCode: ImportOutcomeCode | null }>,
): boolean {
  return item.outcomeCode === 'tenant_profile_invalid'
}

export function parentStatusMessage(status: ImportStanding): string {
  return PARENT_MESSAGES[status]
}

export function isImportParentTerminal(status: ImportParentStatus): boolean {
  return status !== 'queued' && status !== 'processing'
}

export function importProgressPercent(progress: ImportProgressDto): number {
  if (progress.totalCount <= 0) return 0
  return Math.min(
    100,
    Math.max(0, Math.round((progress.processedCount / progress.totalCount) * 100)),
  )
}

export type ImportProgressSummary = Readonly<{
  completed: number
  alreadyLinked: number
  issues: number
  /** Cancelled by the person who ran the import; cancelled by RepKey is an issue. */
  cancelled: number
  remaining: number
}>

const isCancelledByPerson = (item: ImportProgressItemDto): boolean =>
  item.status === 'cancelled' && item.outcomeCode === 'user_cancelled'

/** The person's own cancel is no surprise and leaves nothing to do about the location. */
export const importItemNeedsAttention = (item: ImportProgressItemDto): boolean =>
  item.status === 'failed' || (item.status === 'cancelled' && !isCancelledByPerson(item))

/**
 * Partitions every item status into exactly one summary figure. `already_exists`
 * gets its own bucket: the location was already bound, so nothing was imported and
 * nothing needs attention — folding it into either one, or into neither, made an
 * all-already-bound import render as 0 / 0 / 0.
 *
 * Every status is named explicitly, so the colocated partition test detects a status
 * that is dropped or double counted. Only the items say who cancelled, so those the
 * person cancelled are counted there and taken out of the issues.
 */
export function importProgressSummary(
  progress: ImportProgressDto,
): ImportProgressSummary {
  const { counts } = progress
  const cancelled = progress.items.filter(isCancelledByPerson).length
  return {
    completed: counts.imported + counts.relinked,
    alreadyLinked: counts.already_exists,
    issues: counts.failed + counts.cancelled - cancelled,
    cancelled,
    remaining: counts.pending + counts.processing,
  }
}

export type ImportedPropertyForAi = Readonly<{ propertyId: string; propertyName: string }>

/**
 * The Properties this import produced, in item order: the AI-analysis step
 * offers one consent card each. An item whose Property was deleted since (its
 * reference swept) is not offered, and neither is the Property an
 * `already_exists` item links to: this import did not produce it.
 */
export function importedPropertiesForAi(
  progress: ImportProgressDto,
): readonly ImportedPropertyForAi[] {
  return progress.items.flatMap((item) =>
    item.propertyId === null || (item.status !== 'imported' && item.status !== 'relinked')
      ? []
      : [{ propertyId: item.propertyId, propertyName: item.propertyName }],
  )
}

/** Issues that are only the person's own cancel are no warning: they stopped it. */
export function importStanding(progress: ImportProgressDto): ImportStanding {
  const { issues, cancelled } = importProgressSummary(progress)
  return progress.status === 'completed_with_issues' && cancelled > 0 && issues === 0
    ? 'stopped'
    : progress.status
}
