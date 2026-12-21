import { readyMeasurement } from './draft-measurement-authority'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  isDraftRequestMeasurementEvent,
  type AnyDraftMeasurementEvent,
  type DraftMeasurementEvent,
  type DraftRequestMeasurementEvent,
} from '#/shared/domain/draft-measurement'

export type DraftMeasurementScope = Readonly<{
  organizationId: string
  propertyId: string
  reviewId: string
  actorUserId: string
}>

/** The server-side allowlist: one column per event kind, never a client value. */
const COLUMNS = {
  shown: 'shown_at',
  dismissed: 'dismissed_at',
  superseded: 'superseded_at',
  undo: 'undone_at',
  draft: 'draft_pressed',
  try_again: 'try_again_pressed',
  shorter: 'shorter_pressed',
  tone: 'tone_pressed',
} as const
const INSTANTS: ReadonlySet<string> = new Set([
  'shown',
  'dismissed',
  'superseded',
  'undo',
])

/** First receipt wins; a timestamp is the database's, never the browser's. */
function assignment(event: keyof typeof COLUMNS) {
  const column = sql.identifier(COLUMNS[event])
  const value = INSTANTS.has(event)
    ? sql`coalesce(m.${column}, transaction_timestamp())`
    : sql`true`
  return sql`${column} = ${value}`
}

/**
 * Advisory, once-only and silent: an absent, refused, foreign or mismatched
 * generation changes nothing. Grants no permission and proves no authorship.
 */
export async function recordDraftMeasurementEvent(
  db: Database,
  scope: DraftMeasurementScope,
  event: AnyDraftMeasurementEvent,
): Promise<void> {
  if (isDraftRequestMeasurementEvent(event)) return recordRequestEvent(db, scope, event)
  return recordLegacyEvent(db, scope, event)
}

/** v1/v2 only: the generation ID input never reaches a v3 row. */
async function recordLegacyEvent(
  db: Database,
  scope: DraftMeasurementScope,
  event: DraftMeasurementEvent,
): Promise<void> {
  if (!(event.event in COLUMNS) || (event.event as string) === 'undo') return
  await db.execute(sql`
    UPDATE ai_draft_measurements m SET ${assignment(event.event)}
    WHERE m.id = ${event.generationId}::uuid AND m.contract IN ('v1', 'v2')
      AND m.organization_id = ${scope.organizationId}
      AND m.property_id = ${scope.propertyId}::uuid AND m.review_id = ${scope.reviewId}::uuid
      AND m.actor_user_id = ${scope.actorUserId} AND m.base_reply_revision = ${event.baseReplyRevision}
      AND (${event.event !== 'superseded'} OR m.adopted_at IS NULL)
  `)
}

/**
 * v3: the single ready generation of the original writer under this request
 * key, actor, property and review. Undo stamps `undone_at` once.
 */
async function recordRequestEvent(
  db: Database,
  scope: DraftMeasurementScope,
  event: DraftRequestMeasurementEvent,
): Promise<void> {
  if (!INSTANTS.has(event.event)) return
  await db.execute(sql`
    UPDATE ai_draft_measurements m SET ${assignment(event.event)}
    ${readyMeasurement}
      AND m.request_key = lower(${event.requestKey})
      AND m.organization_id = ${scope.organizationId} AND m.actor_user_id = ${scope.actorUserId}
      AND m.property_id = ${scope.propertyId}::uuid AND m.review_id = ${scope.reviewId}::uuid
      AND (${event.event !== 'superseded'} OR m.adopted_at IS NULL)
  `)
}
