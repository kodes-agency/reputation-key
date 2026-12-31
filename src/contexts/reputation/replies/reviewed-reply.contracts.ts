import { z } from 'zod/v4'
import { replyRevisionSchema } from '#/shared/reply/reply-revision'
import { GOOGLE_REPLY_COMMENT_MAX_BYTES } from '#/shared/google-provider-control/reply-comment'
import type { PublicationDecision } from '../domain/reviewed-publication'
import {
  MAX_REPLY_DETAIL_BLOCKS,
  type ReplyDetailWarningGroup,
} from './reply-detail.contracts'

const reviewedReplySchema = z.strictObject({
  reviewId: z.uuid(),
  expectedReply: replyRevisionSchema.strict(),
  expectedInputVersion: z.uuid(),
})
export const reviewedCycleSchema = reviewedReplySchema.extend({
  observedCycle: z.int().nonnegative(),
})
export const returnForReviewSchema = reviewedCycleSchema.extend({
  kind: z.literal('return_for_review'),
})
export type ReviewedReply = z.infer<typeof reviewedReplySchema>
export type ReviewedCycle = z.infer<typeof reviewedCycleSchema>

const text = z.string().max(GOOGLE_REPLY_COMMENT_MAX_BYTES)
const removal = z.strictObject({
  blockIds: z.array(z.uuid()).min(1).max(MAX_REPLY_DETAIL_BLOCKS),
  action: z.enum(['remove', 'confirm_absent']),
})
const proposed = reviewedCycleSchema.extend({ text })
/** Only a confirmation to publish again names the observed removal. */
export const expectedRemovalRevision = z.int().positive().optional()
export const publishedEditSchema = z.discriminatedUnion('kind', [
  proposed.extend({ kind: z.literal('preview_edit') }),
  proposed.extend({
    kind: z.literal('edit_text'),
    expectedRemovalRevision,
    removals: z.array(removal).max(MAX_REPLY_DETAIL_BLOCKS),
    reviewedResult: text.min(1),
  }),
])
export type PublishedReplyEdit = z.infer<typeof publishedEditSchema>
export type CommitReplyEdit = Extract<PublishedReplyEdit, { kind: 'edit_text' }>
export function reviewedRemovals(groups: readonly ReplyDetailWarningGroup[]) {
  return groups.map((group) => ({
    blockIds: [...group.blockIds],
    action: group.parts.every((part) => part.absent)
      ? ('confirm_absent' as const)
      : ('remove' as const),
  }))
}

/** Projection for one held detail. A missing decision authorises no action. */
export type ReviewedAction = ReviewedCycle &
  Readonly<{
    warnings: readonly ReplyDetailWarningGroup[]
    origin: 'manual' | 'provider' | 'local'
    decision: PublicationDecision | { kind: 'submit' | 'edit' | 'check' | 'blocked' }
    staleSelection: boolean
    shorter: boolean
    /** Keeps two requests for the same language distinct without sharing a signer. */
    shorterTarget?: 'review_language' | 'property_default'
  }>
