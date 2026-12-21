import { sql } from 'drizzle-orm'
import type {
  ReplyLibraryRetirementResult,
  ReplyLibraryRetirementScope,
} from '#/shared/db/reply-scope-effects'
import { organizationId, reviewId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import { lockReplyTruthScope } from '../reviews/reply-truth-serialization.server'

// Retirement of legacy layered library links (Property reply voice, "Retire
// legacy library links"). Shared retention selects one Reply at a time and
// supplies the transaction; this is the only code that changes the row. It
// clears the four layer fields and their two library voice fields together and
// nothing else: no text, approval, cycle or revision moves. Anything it cannot
// prove — an unknown scope, a hold, a stale counter, a malformed or unowned
// tuple, a live approval or publication — is reported, never rewritten.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const BUILTIN_REF = /^builtin:[A-Z][A-Z0-9_-]*$/u

/** Publication states with work, or an outcome, still in flight. */
const LIVE_STATES: ReadonlySet<string> = new Set([
  'requested',
  'authorized',
  'sending',
  'pending_observation',
  'ambiguous',
])
const LIVE_PUBLICATION = sql.raw(
  `(${[...LIVE_STATES].map((state) => `'${state}'`).join(', ')})`,
)
/** Attempt outcomes Google may still settle. */
const UNSETTLED_ATTEMPT = sql.raw(`('sending', 'provider_outcome_pending', 'ambiguous')`)

/** Every column retirement must leave exactly as it found it. */
const KEPT = sql.raw(`md5(ROW(
  text, status, source, authorship, ai_generated, state_revision,
  created_by, submitted_by, submitted_at, approved_by, approved_at, rejected_by,
  rejection_reason, published_at, publication_state, publication_cycle,
  publication_attempts, publication_last_error_class, reconcile_due_at,
  reply_language_tag, submitted_input_version, origin_kind, origin_input_version,
  origin_selection_id, origin_writer, adoption_id, detail_blocks, origin_operation_id,
  updated_at
)::text)`)

type LockedReply = {
  source: string
  status: string
  authorship: string | null
  origin_operation_id: string | null
  origin_kind: string | null
  publication_state: string | null
  state_revision: string
  publication_cycle: string
  template_layer: string | null
  template_ref: string | null
  template_revision: number | null
  template_wording_key: string | null
  tuple_members: number
  unsettled_attempt: boolean
  kept: string
}

function validScope(scope: ReplyLibraryRetirementScope): boolean {
  return (
    typeof scope.organizationId === 'string' &&
    scope.organizationId.length > 0 &&
    [scope.propertyId, scope.reviewId, scope.replyId].every(
      (id) => typeof id === 'string' && UUID.test(id),
    ) &&
    Number.isSafeInteger(scope.stateRevision) &&
    scope.stateRevision >= 1 &&
    Number.isSafeInteger(scope.publicationCycle) &&
    scope.publicationCycle >= 0
  )
}

/**
 * Normal writer order: Property fence, Reply truth, Review, any surviving
 * source, then the Reply. Property is resolved through the Review, and a
 * missing or expired source neither justifies nor prevents retirement.
 */
async function lockScope(
  tx: Tx,
  scope: ReplyLibraryRetirementScope,
): Promise<LockedReply | null> {
  const property = await tx.execute(sql`
    SELECT id FROM properties
    WHERE organization_id = ${scope.organizationId} AND id = ${scope.propertyId}::uuid
    FOR NO KEY UPDATE`)
  if (property.rows.length !== 1) return null
  await lockReplyTruthScope(
    tx,
    organizationId(scope.organizationId),
    reviewId(scope.reviewId),
  )
  const review = await tx.execute<{ property_id: string }>(sql`
    SELECT property_id FROM reviews
    WHERE organization_id = ${scope.organizationId} AND id = ${scope.reviewId}::uuid
    FOR UPDATE`)
  if (review.rows[0]?.property_id !== scope.propertyId.toLowerCase()) return null
  // A surviving source references its Review on Organization, Property and ID
  // together, so this scoped lock finds it whenever it exists.
  await tx.execute(sql`
    SELECT 1 FROM review_source_contents
    WHERE organization_id = ${scope.organizationId}
      AND property_id = ${scope.propertyId}::uuid
      AND review_id = ${scope.reviewId}::uuid
    FOR UPDATE`)
  const reply = await tx.execute<LockedReply>(sql`
    SELECT reply.source::text, reply.status::text, reply.authorship::text,
      reply.origin_operation_id, reply.origin_kind, reply.publication_state,
      reply.state_revision::text, reply.publication_cycle::text,
      reply.template_layer, reply.template_ref, reply.template_revision,
      reply.template_wording_key,
      num_nonnulls(reply.template_layer, reply.template_ref,
        reply.template_revision, reply.template_wording_key) AS tuple_members,
      EXISTS (
        SELECT 1 FROM reply_publication_attempts AS attempt
        WHERE attempt.organization_id = reply.organization_id
          AND attempt.reply_id = reply.id
          AND attempt.outcome IN ${UNSETTLED_ATTEMPT}
      ) AS unsettled_attempt,
      ${KEPT} AS kept
    FROM replies AS reply
    WHERE reply.organization_id = ${scope.organizationId}
      AND reply.review_id = ${scope.reviewId}::uuid
      AND reply.id = ${scope.replyId}::uuid
    FOR UPDATE OF reply`)
  return reply.rows[0] ?? null
}

async function activeHold(tx: Tx, organization: string): Promise<boolean> {
  const held = await tx.execute<{ held: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM operational_action_history_legal_holds
      WHERE organization_id = ${organization} AND released_at IS NULL
    ) AS held`)
  return held.rows[0]?.held !== false
}

/** A Reply the library may have written: internal, human, never in delivery. */
function retirable(reply: LockedReply): boolean {
  return (
    reply.tuple_members === 4 &&
    reply.template_revision !== null &&
    reply.template_revision >= 1 &&
    reply.source === 'internal' &&
    reply.authorship === 'human' &&
    reply.origin_operation_id === null &&
    reply.origin_kind === null &&
    reply.status !== 'pending_approval' &&
    reply.status !== 'approved' &&
    !reply.unsettled_attempt &&
    !LIVE_STATES.has(reply.publication_state ?? '')
  )
}

/**
 * The reference must resolve exactly as the legacy resolver named it: a
 * built-in key, an account template, or a property template (its own ID, the
 * account template it customises, or the built-in key it overrides).
 */
async function libraryOwns(
  tx: Tx,
  scope: ReplyLibraryRetirementScope,
  reply: LockedReply,
): Promise<boolean> {
  const ref = reply.template_ref ?? ''
  if (reply.template_layer === 'builtin') return BUILTIN_REF.test(ref)
  if (reply.template_layer !== 'account' && reply.template_layer !== 'property')
    return false
  const layerScope =
    reply.template_layer === 'account'
      ? sql`template.property_id IS NULL`
      : sql`template.property_id = ${scope.propertyId}::uuid`
  const owned = await tx.execute<{ owned: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM reply_templates AS template
      WHERE template.organization_id = ${scope.organizationId}
        AND ${layerScope}
        AND ${ref} = CASE
          WHEN template.builtin_key IS NOT NULL THEN 'builtin:' || template.builtin_key
          WHEN template.based_on_template_id IS NOT NULL
            THEN 'template:' || template.based_on_template_id::text
          ELSE 'template:' || template.id::text
        END
    ) AS owned`)
  return owned.rows[0]?.owned === true
}

const reviewRevision = (tx: Tx, scope: ReplyLibraryRetirementScope) =>
  tx
    .execute<{ revision: string }>(
      sql`
      SELECT reply_state_revision::text AS revision FROM reviews
      WHERE organization_id = ${scope.organizationId} AND id = ${scope.reviewId}::uuid`,
    )
    .then((result) => result.rows[0]?.revision)

/**
 * Clears one Reply's legacy library links in the caller's transaction. Throws,
 * rolling the row back with that transaction, when the guarded statement does
 * anything but clear exactly those six fields of exactly that row.
 */
export async function retireLegacyLibraryLinks(
  tx: Tx,
  scope: ReplyLibraryRetirementScope,
): Promise<ReplyLibraryRetirementResult> {
  if (!validScope(scope)) return 'blocked'
  const reply = await lockScope(tx, scope)
  if (!reply) return 'blocked'
  if (reply.tuple_members === 0) return 'already_clear'
  if (await activeHold(tx, scope.organizationId)) return 'held'
  if (
    reply.state_revision !== String(scope.stateRevision) ||
    reply.publication_cycle !== String(scope.publicationCycle)
  ) {
    return 'stale'
  }
  if (!retirable(reply) || !(await libraryOwns(tx, scope, reply))) return 'blocked'

  const parentBefore = await reviewRevision(tx, scope)
  const cleared = await tx.execute<{ kept: string }>(sql`
    UPDATE replies
    SET template_layer = NULL, template_ref = NULL, template_revision = NULL,
        template_wording_key = NULL, voice_digest = NULL, voice_choices = NULL
    WHERE organization_id = ${scope.organizationId}
      AND review_id = ${scope.reviewId}::uuid
      AND id = ${scope.replyId}::uuid
      AND state_revision = ${scope.stateRevision}
      AND publication_cycle = ${scope.publicationCycle}
      AND template_layer = ${reply.template_layer}
      AND template_ref = ${reply.template_ref}
      AND template_revision = ${reply.template_revision}
      AND template_wording_key = ${reply.template_wording_key}
      AND (publication_state IS NULL OR publication_state NOT IN ${LIVE_PUBLICATION})
    RETURNING ${KEPT} AS kept`)
  if (
    cleared.rows.length !== 1 ||
    cleared.rows[0]?.kept !== reply.kept ||
    (await reviewRevision(tx, scope)) !== parentBefore
  ) {
    throw new Error('Library retirement changed more than its links')
  }
  return 'changed'
}
