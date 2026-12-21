import type { DraftScenario } from './draft-channels.test-fixtures'
import { eq } from 'drizzle-orm'
import { createDraftDelivery } from '#/contexts/reputation/replies/draft-delivery.server'
import { createReplyEditorRead } from '#/contexts/reputation/replies/reply-editor-inputs.server'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { replyLocalSelections, replies } from '#/shared/db/schema'
import type { DraftPreview, DraftStart } from '#/shared/reply/draft-session'

export function acceptance(asked: DraftStart, preview: DraftPreview) {
  return {
    reviewId: asked.reviewId,
    propertyId: asked.propertyId,
    expectedReply: asked.expectedReply,
    requestKey: asked.requestKey,
    replyInputVersion: asked.replyInputVersion,
    kind:
      preview.status === 'local_preview'
        ? ('accept_local' as const)
        : ('accept_provider' as const),
    text: preview.text,
    credential: preview.credential,
  }
}

/** No owner state crosses the process boundary. The second web process
 * has the same installed keys, the same database and the submitted proof. */
export async function replica(t: DraftScenario) {
  const held = t.committedReplica ? null : await holdTransaction()
  const b = { ...t.replica(), db: t.committedReplica ?? held!.db }
  const close = async () => {
    b.credentials.dispose()
    await held?.rollBack()
  }
  try {
    return {
      db: b.db,
      checks: b,
      close,
      api: createDraftDelivery(b),
      read: createReplyEditorRead(b),
      saved: () => b.db.select().from(replies).where(eq(replies.reviewId, t.f.review)),
      selections: () =>
        b.db
          .select()
          .from(replyLocalSelections)
          .where(eq(replyLocalSelections.reviewId, t.f.review)),
    }
  } catch (error) {
    await close()
    throw error
  }
}
