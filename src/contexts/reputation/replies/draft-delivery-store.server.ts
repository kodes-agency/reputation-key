import { and, eq, isNull } from 'drizzle-orm'
import { replies } from '#/shared/db/schema/review.schema'
import { replyFromRow } from './reply-mapper.server'
import { savedReplyFields, type SavedReply } from './saved-reply.contracts'
import { readDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import { assertReplyTextSendable } from './reply-content-policy.server'
import {
  changed,
  requireEditable,
  deliveryTime,
  validateSourceDeadline,
  type DeliveryFacts,
  type DeliverySnapshot,
  type InternalReply,
} from './reply-delivery-snapshot.server'
import {
  replaceSelection,
  warningsFor,
  type SavedChoice,
} from './reply-origin-check.server'
import { issueRestore, revisionOf, type Predecessor } from './reply-restore.server'
import { credentialScope, type PreviewServices } from './local-preview.server'

export type DraftReplacement = Pick<
  InternalReply,
  | 'text'
  | 'replyLanguageTag'
  | 'originKind'
  | 'originInputVersion'
  | 'originSelectionId'
  | 'detailBlocks'
> &
  Partial<
    Pick<
      InternalReply,
      | 'originOperationId'
      | 'originSourceEpoch'
      | 'originSourceRevision'
      | 'originBaseReplyStateRevision'
      | 'originReplyDraftingEpoch'
      | 'originPropertyProfileVersion'
      | 'originAiProfileVersion'
      | 'originConcreteLanguageTag'
      | 'originTemplateGroup'
      | 'aiDraftExpiresAt'
      | 'originWriter'
      | 'adoptionId'
    >
  >

export const freshManual = {
  originKind: 'manual',
  originInputVersion: null,
  originSelectionId: null,
} as const

export function exactPredecessor(reply: InternalReply) {
  return and(
    eq(replies.id, reply.id),
    eq(replies.organizationId, reply.organizationId),
    eq(replies.reviewId, reply.reviewId),
    eq(replies.source, 'internal'),
    eq(replies.stateRevision, reply.stateRevision),
    eq(replies.status, reply.status),
    eq(replies.publicationCycle, reply.publicationCycle),
    reply.publicationState === null
      ? isNull(replies.publicationState)
      : eq(replies.publicationState, reply.publicationState),
  )
}

// Have one explicit projection at the data boundary. Even the saved
// acknowledgement contains no directory references or library choice.
export async function publicSavedReply(
  tx: Tx,
  facts: DeliveryFacts,
  row: InternalReply,
): Promise<SavedReply> {
  return {
    ...savedReplyFields(replyFromRow(row)),
    origin:
      row.originKind ?? (row.aiGenerated ? ('provider' as const) : ('manual' as const)),
    warnings: warningsFor(facts, row),
    measurementGenerationId: await readDraftMeasurementAssignment(tx, row),
  }
}

export async function savedAck(
  tx: Tx,
  services: PreviewServices,
  ctx: AuthContext,
  facts: DeliveryFacts,
  row: InternalReply,
  predecessor: 'absent' | 'saved' | 'unchanged' | 'none',
  prior: Predecessor | null,
  end?: Date,
) {
  const reply = await publicSavedReply(tx, facts, row)
  const now = services.clock()
  const verifiedAt = await deliveryTime(tx, services)
  validateSourceDeadline(facts, verifiedAt)
  if (end && verifiedAt >= end) changed()
  const restoreReceipt = issueRestore(
    services.credentials,
    credentialScope(ctx),
    facts,
    prior,
    row,
    now,
    end?.getTime(),
  )
  return { status: 'saved', reply, predecessor, restoreReceipt } as const
}

export const clearedOrigin = {
  originOperationId: null,
  originSourceEpoch: null,
  originSourceRevision: null,
  originBaseReplyStateRevision: null,
  originReplyDraftingEpoch: null,
  originPropertyProfileVersion: null,
  originAiProfileVersion: null,
  originConcreteLanguageTag: null,
  originTemplateGroup: null,
  aiDraftExpiresAt: null,
  originReplyTemplateId: null,
  originReplyTemplateCatalogueVersion: null,
  originReplyTemplateCatalogueDigest: null,
  originWriter: null,
  adoptionId: null,
  templateLayer: null,
  templateRef: null,
  templateRevision: null,
  templateWordingKey: null,
  voiceDigest: null,
  voiceChoices: null,
} as const

/** Only a verified restoration or the checked empty-detail outcome may opt
 * into an empty row. An existing row keeps its closed publication record. */
export async function replaceDraft(
  tx: Tx,
  ctx: AuthContext,
  current: DeliverySnapshot,
  replacement: DraftReplacement,
  selection: SavedChoice | null,
  at: Date,
  empty?: 'restore' | 'clear',
) {
  const { facts, reply } = current
  requireEditable(reply, reply ? revisionOf(reply) : null)
  validateSourceDeadline(facts, at)
  if (!replacement.text) {
    if (
      !empty ||
      !reply ||
      reply.publicationCycle <= 0 ||
      reply.publicationState !== 'cancelled' ||
      replacement.replyLanguageTag !== null ||
      replacement.detailBlocks !== null ||
      replacement.originKind !== 'manual' ||
      selection
    )
      changed()
  } else assertReplyTextSendable(replacement.text)
  const provider = replacement.originKind === 'provider'
  const fields = {
    ...clearedOrigin,
    ...replacement,
    status: 'draft',
    authorship: provider ? 'ai_assisted' : 'human',
    aiGenerated: provider,
    rejectedBy: null,
    rejectionReason: null,
    submittedBy: null,
    submittedAt: null,
    submittedInputVersion: null,
    approvedBy: null,
    approvedAt: null,
    updatedAt: at,
  } as const
  const [saved] = reply
    ? await tx.update(replies).set(fields).where(exactPredecessor(reply)).returning()
    : await tx
        .insert(replies)
        .values({
          ...fields,
          organizationId: facts.organizationId,
          reviewId: facts.reviewId,
          source: 'internal',
          createdBy: ctx.userId,
          createdAt: at,
        })
        .onConflictDoNothing({
          target: [replies.reviewId, replies.source, replies.organizationId],
        })
        .returning()
  if (!saved || saved.stateRevision !== (reply?.stateRevision ?? 0) + 1) changed()
  await replaceSelection(tx, facts, saved, selection, at)
  return saved
}

export async function reopenUnchanged(tx: Tx, reply: InternalReply, at: Date) {
  if (reply.status === 'draft') return reply
  if (reply.status !== 'rejected') changed()
  const [saved] = await tx
    .update(replies)
    .set({ status: 'draft', rejectedBy: null, rejectionReason: null, updatedAt: at })
    .where(exactPredecessor(reply))
    .returning()
  if (!saved || saved.stateRevision !== reply.stateRevision + 1) changed()
  return saved
}
