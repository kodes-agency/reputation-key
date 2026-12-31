// The reviewed guest-edit fence, inside one transaction that always rolls back.
//
// Builds on the protected harness of draft-delivery.test-fixtures.ts (the real
// source trigger and reply delivery triggers) and the reviewed command store
// of reviewed-publication.test-fixtures.ts. Submit, Confirm & Publish and Try
// publishing again are the real use cases with reviewed publication on.
//
// A `Screen` is what one simulated manager saw: the reply pair and guest input
// UUID from their last explicit read (`look`) or from the acknowledgement of
// their own command. Commands send only what the screen holds. No command
// helper reads the current reply or input, so a background change never
// advances what a manager saw.

import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import {
  materialReviewRevisions,
  replies,
  reviews,
} from '#/shared/db/schema/review.schema'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import type { DraftEditMetric } from '#/shared/domain/draft-measurement'
import { replyId } from '#/shared/domain/ids'
import type { Tx } from '#/shared/outbox/commit'
import { takenBackByGuestEdit } from '../domain/reply-command-preconditions'
import type { Reply } from '../domain/review-types'
import type { PublishReplyJobData } from '../publication/reply-queue.port.server'
import { createGoogleReplyObservationStore } from '../publication/google-reply-observation-store.server'
import { createReplyPublicationDispatchEvidence } from '../publication/reply-publication-dispatch-evidence.server'
import { createReviewRepository } from '../reviews/review-repository.server'
import { setup } from './draft-delivery.test-fixtures'
import { replyFromRow } from './reply-mapper.server'
import {
  approveReply,
  deleteReply,
  editPublishedReply,
  retryPublish,
  submitReply,
  type ReplyDeps,
} from './reply-operations.server'
import { createReplyRepository } from './reply-repository.server'
import { publicationFixture } from './reviewed-publication.test-fixtures'
import {
  returnReplyAfterGuestEdit,
  supersedeCurrentPublicationAttempt,
} from './row-commands.server'
import { replyScopeEffects } from './scope-effects.server'

/** What one manager's screen holds. Never refreshed behind their back. */
export type Screen = Readonly<{
  expectedReply: Pick<Reply, 'id' | 'stateRevision'> | null
  expectedInputVersion: string
}>

// `invalid_transition` is shared by unrelated refusals, so each is matched on
// the sentence of the command that refused.
const refusal = (message: string) => ({
  _tag: 'ReviewError',
  code: 'invalid_transition',
  message,
})
/** The pair on screen is not the reply any more: checked before eligibility. */
export const CHANGED_CONCURRENTLY = refusal('Reply status changed concurrently')
export const NOT_AWAITING_APPROVAL = refusal(
  'Only a reply that is waiting for approval can be confirmed and published',
)
export const NOT_A_FAILED_REPLY = refusal(
  'Only a reply that failed to publish can be sent again',
)

const pairOf = (reply: Readonly<{ id: string; stateRevision: number }>) => ({
  id: replyId(reply.id),
  stateRevision: reply.stateRevision,
})

/** The screen after a command it sent was acknowledged: only the pair moves. */
export const acknowledged = (screen: Screen, reply: Reply): Screen => ({
  ...screen,
  expectedReply: pairOf(reply),
})

export async function reviewedGuestEditFence() {
  const f = await setup()
  try {
    const p = await publicationFixture(f.db, f.ctx, f.property, f.review, f)
    let queued: readonly PublishReplyJobData[] = []
    const deps: ReplyDeps = {
      reviewedPublication: true,
      replyRepo: createReplyRepository(f.db, f.clock),
      reviewRepo: createReviewRepository(f.db, f.clock, undefined, replyScopeEffects),
      queue: {
        addPublishJob: async (data) => {
          queued = [...queued, data]
        },
      },
      commandStore: p.store,
      replyLibrary: { loadSnapshot: async () => null },
      dispatchEvidence: createReplyPublicationDispatchEvidence(f.db),
      googleReplyObservationStore: createGoogleReplyObservationStore(f.db, f),
      propertyPublicationScope: {
        getPublicationScope: async () => ({ lifecycleState: 'active', sourceEpoch: 1 }),
      },
      clock: f.clock,
      idGen: () => replyId(randomUUID()),
      staffPublicApi: {
        getAccessiblePropertyIds: async () => null,
        getAssignedPortals: async () => [],
      },
    }
    const useCases = {
      submit: submitReply(deps),
      approve: approveReply(deps),
      retry: retryPublish(deps),
      delete: deleteReply(deps),
    }
    const held = (screen: Screen) => ({
      reviewId: f.review,
      expectedReply: screen.expectedReply ?? undefined,
      expectedInputVersion: screen.expectedInputVersion,
    })

    /** An explicit read of the detail: the only way a screen learns anything. */
    async function look(): Promise<Screen> {
      const row = await f.read()
      const [source] = await f.db
        .select({ version: contents.replyInputVersion })
        .from(contents)
        .where(eq(contents.reviewId, f.review))
      if (!source?.version) throw Error('The review has no reply input version')
      return {
        expectedReply: row ? pairOf(row) : null,
        expectedInputVersion: source.version,
      }
    }

    /** The manager saves text, fenced on the pair and input on their screen. */
    async function save(screen: Screen, text: string): Promise<Screen> {
      const saved = await f.perform({
        ...f.manual(text, screen.expectedReply),
        replyInputVersion: screen.expectedInputVersion,
      })
      return { ...screen, expectedReply: pairOf(saved.reply) }
    }

    const manager = {
      save,
      editPublished: editPublishedReply(deps),
      async submit(screen: Screen, measurement?: DraftEditMetric) {
        const reply = await useCases.submit({ ...held(screen), measurement }, f.ctx)
        return acknowledged(screen, reply)
      },
      async approve(screen: Screen) {
        return acknowledged(screen, await useCases.approve(held(screen), f.ctx))
      },
      async retry(screen: Screen) {
        return acknowledged(screen, await useCases.retry(held(screen), f.ctx))
      },
      async delete(screen: Screen) {
        await useCases.delete(
          { reviewId: f.review, expectedReply: screen.expectedReply },
          f.ctx,
        )
      },
    }

    /** The publish worker of one queued job. It claims the reply as it is now,
     * under the fence the job was queued with. */
    const worker = {
      async claim(jobIndex: number) {
        const job = queued[jobIndex]
        if (!job) throw Error(`No publish job ${jobIndex}`)
        const row = await f.read()
        if (!row) throw Error('The reply is gone')
        return p.store.markPublicationSending(
          replyFromRow(row),
          {
            propertyId: f.property,
            sourceEpoch: job.sourceEpoch,
            materialReviewRevision: job.materialReviewRevision,
            baseObservationRevision: job.baseObservationRevision,
            providerOperationKey: randomUUID(),
          },
          f.clock(),
        )
      },
      fail: (reply: Reply, unconfirmed = false) => p.fail(reply, unconfirmed),
    }

    /** The sync's take-back of a reply put forward before a guest edit, with
     * the row commands review-command-store.server.ts runs for it. */
    async function takeBack(tx: Tx, occurredAt: Date): Promise<void> {
      const rows = await tx
        .select()
        .from(replies)
        .where(
          and(
            eq(replies.organizationId, f.org),
            eq(replies.reviewId, f.review),
            eq(replies.source, 'internal'),
          ),
        )
        .for('update')
      for (const row of rows) {
        const target = takenBackByGuestEdit(replyFromRow(row))
        if (!target) continue
        const returned = await returnReplyAfterGuestEdit(
          tx,
          row,
          { status: target.status, publicationState: target.publicationState },
          occurredAt,
        )
        if (returned && target.supersedesAttempt)
          await supersedeCurrentPublicationAttempt(tx, row, occurredAt)
      }
    }

    /**
     * The guest rewrites the review and a sync records it: a new Material
     * Review Revision, the source row rewritten under the real trigger (a new
     * reply input UUID) and the reply put forward before it taken back.
     */
    async function guestEdits(edit: Readonly<{ text: string; rating: number }>) {
      return f.db.transaction(async (tx) => {
        const [review] = await tx
          .update(reviews)
          .set({ sourceRevision: sql`${reviews.sourceRevision} + 1` })
          .where(eq(reviews.id, f.review))
          .returning({ revision: reviews.sourceRevision })
        if (!review) throw Error('The review is gone')
        await tx.insert(materialReviewRevisions).values({
          organizationId: f.org,
          propertyId: f.property,
          reviewId: f.review,
          sourceEpoch: 1,
          revision: review.revision,
          normalizationVersion: 'legacy-unverified-v0',
          rating: edit.rating,
        })
        const [source] = await tx
          .update(contents)
          .set({ ...edit, sourceRevision: review.revision })
          .where(eq(contents.reviewId, f.review))
          .returning({ version: contents.replyInputVersion })
        if (!source?.version) throw Error('The source lost its reply input version')
        await takeBack(tx, f.clock())
        return { revision: review.revision, replyInputVersion: source.version }
      })
    }

    /** Google restates the review: new guest input, same Inbox revision. */
    const restates = async (patch: Parameters<typeof f.source>[0]) =>
      (await f.source(patch)).replyInputVersion

    /** Everything that could lead to a Google send: queued jobs, authorized
     * publication cycles and claimed attempts. */
    const witness = async () => ({
      jobs: [...queued],
      cycles: await p.cycles(),
      attempts: await p.attempts(),
    })

    async function measurementLinks(ids: readonly string[]): Promise<number> {
      const result = await f.db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM ai_draft_measurement_links
        WHERE reply_id IN (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`)
      return Number(result.rows[0]?.n ?? 0)
    }

    return {
      f,
      p,
      observations: deps.googleReplyObservationStore,
      jobs: () => queued,
      look,
      manager,
      worker,
      guestEdits,
      restates,
      witness,
      measurementLinks,
      rollBack: f.rollBack,
    }
  } catch (error) {
    await f.rollBack()
    throw error
  }
}

export type ReviewedGuestEditFence = Awaited<ReturnType<typeof reviewedGuestEditFence>>
