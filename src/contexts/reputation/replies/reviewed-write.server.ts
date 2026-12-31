import type { Tx } from '#/shared/outbox/commit'
import type { Reply } from '../domain/review-types'
import type {
  ReviewReplyPublicationRequested,
  ReviewReplySubmitted,
} from '../domain/review-events'
import {
  canSubmit,
  deliveryForPublication,
  isAiWording,
  publicationTime,
  reviewedDecision,
  type LockedPublication,
  type PublicationChecks,
} from './publication-proof.server'
import { checkedPublishedEdit } from './reviewed-edit.server'
import type {
  ReviewedInput,
  EditPublishedReplyCommand,
} from './reply-command-store.port.server'
import type { ConditionalReplyUpdate } from './reply-repository.port.server'
import { publishedEditSchema } from './reviewed-reply.contracts'

export async function reviewedSubmit(
  tx: Tx,
  checks: PublicationChecks,
  reply: Reply,
  event: ReviewReplySubmitted,
  reviewed?: ReviewedInput,
) {
  if (
    !reviewed ||
    reviewed.actor.userId !== event.userId ||
    event.reviewId !== reply.reviewId ||
    event.replyId !== reply.id ||
    event.organizationId !== reply.organizationId
  )
    return false
  const current = await deliveryForPublication(tx, checks, event, reply, reviewed)
  return current !== null && canSubmit(tx, checks, current)
}

export type ReviewedAuthorization = Readonly<{
  reviewedInputVersion: string
  adoptionId: string | null
  adoptionExpiresAt: Date | null
  updates: ConditionalReplyUpdate
  unchanged: boolean
}>

// Keep the original writer and deadline for an unchanged AI reply.
async function unchangedAiEdit(
  tx: Tx,
  checks: PublicationChecks,
  current: LockedPublication,
  restoring: boolean,
): Promise<ReviewedAuthorization | null> {
  if (restoring && !(await canSubmit(tx, checks, current))) return null
  const { facts, reply } = current
  return {
    reviewedInputVersion: facts.replyInputVersion,
    adoptionId: reply.adoptionId,
    adoptionExpiresAt: reply.adoptionId ? reply.aiDraftExpiresAt : null,
    unchanged: true,
    updates: { status: 'approved', text: reply.text },
  }
}

export async function publicationApproval(
  tx: Tx,
  checks: PublicationChecks,
  current: LockedPublication,
  command: 'approve' | 'retry_publication' | 'edit_published',
  intent: ReviewReplyPublicationRequested,
  reviewed: ReviewedInput | EditPublishedReplyCommand['reviewed'],
  updates: ConditionalReplyUpdate,
): Promise<ReviewedAuthorization | null> {
  if (!reviewed || reviewed.actor.userId !== intent.userId) return null
  const { facts, reply: row } = current
  const reviewedInputVersion = facts.replyInputVersion
  const base = { reviewedInputVersion, adoptionId: null, adoptionExpiresAt: null }
  if (command === 'edit_published') {
    const { actor: _, ...screen } = reviewed
    const edit = publishedEditSchema.safeParse(screen)
    if (
      !edit.success ||
      edit.data.kind !== 'edit_text' ||
      edit.data.reviewedResult !== updates.text
    )
      return null
    const result = checkedPublishedEdit(current, edit.data)
    if (facts.contentExpiresAt <= (await publicationTime(tx, checks))) return null
    if (result.unchanged && isAiWording(row))
      return unchangedAiEdit(
        tx,
        checks,
        current,
        edit.data.expectedRemovalRevision !== undefined,
      )
    // The original publication retired any library selection. Confirmation
    // uses the manager's reviewed text and checked attachments directly.
    return {
      ...base,
      unchanged: result.unchanged,
      updates: {
        status: 'approved',
        text: result.text,
        reviewedDetails: result.blocks.length ? result.blocks : null,
      },
    }
  }
  const decision = await reviewedDecision(tx, checks, current)
  if (decision?.kind !== (command === 'approve' ? 'approve' : 'retry')) return null
  if (facts.contentExpiresAt <= (await publicationTime(tx, checks))) return null
  return {
    ...base,
    adoptionId: row.adoptionId,
    adoptionExpiresAt: row.adoptionId ? row.aiDraftExpiresAt : null,
    unchanged: false,
    updates:
      command === 'approve'
        ? { status: 'approved', approvedBy: intent.userId, approvedAt: intent.occurredAt }
        : { status: 'approved' },
  }
}
