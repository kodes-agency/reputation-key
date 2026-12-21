import { z } from 'zod/v4'
import { replyRevisionSchema } from '#/shared/reply/reply-revision'
import { returnForReviewSchema } from './reviewed-reply.contracts'
import { replyDetailDecisionsSchema } from './reply-detail.contracts'
import { GOOGLE_REPLY_COMMENT_MAX_BYTES } from '#/shared/google-provider-control/reply-comment'
import { replyTagSchema, displayedReplySchema } from '#/shared/reply/draft-session'
export {
  replyTagSchema,
  replyToneSchema,
  replyLocalReasonSchema,
  ordinaryReplyTargetSchema,
  localReplyTargetSchema,
  type DisplayedReply,
  type LocalReason,
  type ReplyDeliveryOptions,
  type ReplyTarget,
} from '#/shared/reply/draft-session'
const text = z.string().max(GOOGLE_REPLY_COMMENT_MAX_BYTES)
const credential = z.string().min(1).max(16_384)
const accept = {
  ...displayedReplySchema.shape,
  requestKey: z.uuid(),
  text: text.min(1),
  credential,
}
const saved = {
  ...displayedReplySchema.shape,
  expectedReply: replyRevisionSchema.strict(),
}
const detail = { ...saved, decisions: replyDetailDecisionsSchema }

/** Never retry an authenticated choice through ordinary autosave. */
export const draftDeliveryCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...displayedReplySchema.shape,
    kind: z.literal('text'),
    text: text.min(1),
    replyLanguageTag: replyTagSchema.nullable(),
  }),
  z.strictObject({ ...accept, kind: z.literal('accept_local') }),
  z.strictObject({ ...accept, kind: z.literal('accept_provider') }),
  z.strictObject({ ...saved, kind: z.literal('restore'), text, receipt: credential }),
  z.strictObject({ ...detail, kind: z.literal('preview_detail_change') }),
  z.strictObject({
    ...detail,
    kind: z.literal('resolve_detail_change'),
    requestKey: z.uuid(),
    reviewedResult: text,
    outcome: z.enum(['text', 'removed', 'cleared']),
  }),
  returnForReviewSchema,
])
export type DraftDeliveryCommand = z.infer<typeof draftDeliveryCommandSchema>
export type DeliveryCommand<K extends DraftDeliveryCommand['kind']> = Extract<
  DraftDeliveryCommand,
  { kind: K }
>
