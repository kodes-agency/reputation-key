import { replies } from '#/shared/db/schema/review.schema'
import type { Database } from '#/shared/db'
import { replyFromRow, replyToRow } from './reply-mapper.server'
import type { Reply } from '../domain/review-types'

/**
 * What a seeded row records as the guest input its manager reviewed.
 *
 * `legacy` writes no reviewed input, as rows written before reviewed
 * publication have none; after the cutover such a pending row cannot be
 * approved. `reviewed` carries the reply input UUID of the exact source the
 * test seeded, read explicitly by the test before seeding. The seed never
 * looks it up itself, so it can never adopt a newer input than the one shown.
 */
export type ReplySeedProof =
  | Readonly<{ kind: 'legacy' }>
  | Readonly<{ kind: 'reviewed'; submittedInputVersion: string }>

export const LEGACY_REPLY_SEED: ReplySeedProof = Object.freeze({ kind: 'legacy' })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/** A pending reply submitted against the guest input UUID the manager saw. */
export function reviewedReplySeed(submittedInputVersion: string): ReplySeedProof {
  if (!UUID.test(submittedInputVersion))
    throw new Error('seedReply: a reviewed seed needs the reply input UUID shown')
  return Object.freeze({ kind: 'reviewed', submittedInputVersion })
}

/** The submission column a proof writes; none for a legacy seed. */
function submissionColumns(
  reply: Omit<Reply, 'createdAt' | 'updatedAt'>,
  proof: ReplySeedProof,
): Readonly<{ submittedInputVersion?: string }> {
  if (proof.kind === 'legacy') return {}
  if (reply.source !== 'internal' || reply.status !== 'pending_approval')
    throw new Error('seedReply: only a pending internal reply has a reviewed input')
  return { submittedInputVersion: proof.submittedInputVersion }
}

/**
 * Seeds a Reply row for a test, or replaces the content of the one the review
 * already has. Production writes go through the Reply writer; this only
 * arranges rows. Without `proof` the seed is legacy and behaves as it always
 * has: no reviewed input on insert, the stored one untouched on replace.
 */
export async function seedReply(
  db: Database,
  reply: Omit<Reply, 'createdAt' | 'updatedAt'>,
  now: Date = new Date(),
  proof: ReplySeedProof = LEGACY_REPLY_SEED,
): Promise<Reply> {
  const submission = submissionColumns(reply, proof)
  const row = { ...replyToRow(reply), ...submission }
  const [saved] = await db
    .insert(replies)
    .values(row)
    .onConflictDoUpdate({
      target: [replies.reviewId, replies.source, replies.organizationId],
      set: {
        text: row.text,
        replyLanguageTag: row.replyLanguageTag,
        templateLayer: row.templateLayer,
        templateRef: row.templateRef,
        templateRevision: row.templateRevision,
        templateWordingKey: row.templateWordingKey,
        voiceDigest: row.voiceDigest,
        voiceChoices: row.voiceChoices,
        status: row.status,
        approvedBy: row.approvedBy,
        rejectedBy: row.rejectedBy,
        rejectionReason: row.rejectionReason,
        aiGenerated: row.aiGenerated,
        stateRevision: row.stateRevision,
        submittedAt: row.submittedAt,
        approvedAt: row.approvedAt,
        publishedAt: row.publishedAt,
        ...submission,
        updatedAt: now,
      },
    })
    .returning()
  if (!saved) throw new Error('seedReply: no row returned')
  return replyFromRow(saved)
}
