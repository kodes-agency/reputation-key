import { z } from 'zod/v4'
import type { ReplyWebCredentials } from './reply-web-credential.server'
import { draftVersionsSchema } from './draft-session'
import { replyRevisionSchema } from './reply-revision'

const writerClaims = z.strictObject({
  editor: draftVersionsSchema,
  innerProof: z.string().min(1).max(11000),
  /** Optional, independently sealed by Reputation for just the saved predecessor. */
  restoreReceipt: z.string().min(1).max(16384).nullable(),
})
export function writerEnvelope(service: ReplyWebCredentials) {
  return service.purpose('writer-preview-v1', writerClaims)
}

export const pendingWriterSchema = z.strictObject({
  propertyId: z.uuid(),
  reviewId: z.uuid(),
  replyInputVersion: z.uuid(),
  expectedReply: replyRevisionSchema.strict().nullable(),
  requestKey: z.uuid(),
  text: z.string().min(1).max(4096),
  innerProof: writerClaims.shape.innerProof,
})
export type PendingWriter = z.infer<typeof pendingWriterSchema>
