import type { Reply } from '../domain/review-types'
import type { ReplyDetailWarningGroup } from './reply-detail.contracts'

/** One allowlist for a save and the detail patch. Never copy an entire
 * acknowledgement, even one that happens to be assignable to Reply. */
export function savedReplyFields(row: Reply) {
  return {
    id: row.id,
    reviewId: row.reviewId,
    organizationId: row.organizationId,
    text: row.text,
    replyLanguageTag: row.replyLanguageTag ?? null,
    status: row.status,
    source: row.source,
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    rejectedBy: row.rejectedBy,
    rejectionReason: row.rejectionReason,
    aiGenerated: row.aiGenerated,
    stateRevision: row.stateRevision,
    submittedAt: row.submittedAt,
    approvedAt: row.approvedAt,
    publishedAt: row.publishedAt,
    publicationState: row.publicationState,
    publicationCycle: row.publicationCycle,
    publicationAttempts: row.publicationAttempts,
    publicationLastErrorClass: row.publicationLastErrorClass,
    reconcileDueAt: row.reconcileDueAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export type SavedReply = ReturnType<typeof savedReplyFields> &
  Readonly<{
    origin: 'manual' | 'provider' | 'local'
    warnings: readonly ReplyDetailWarningGroup[]
    measurementGenerationId?: string | null
  }>

export type DraftAcknowledgement = Readonly<{
  status: 'saved'
  reply: SavedReply
  predecessor: 'saved' | 'absent' | 'unchanged' | 'none'
  restoreReceipt: string | null
}>
