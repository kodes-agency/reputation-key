// Typed manager commands for the fixed Phase D histories of the reply workflow
// model. Each command takes the frozen screen a history holds: the reply pair,
// the displayed publication cycle and the guest input UUID it last read or
// was acknowledged. A command never looks up the latest revision or input on
// the actor's behalf. Only `read` (an explicit simulated read) and
// `acknowledged` (the screen a saved acknowledgement leaves) make a screen,
// and `acknowledged` refuses an acknowledgement the row has moved past.
//
// Everything runs through the real post-cutover services of
// draft-delivery.test-fixtures.ts (two web replicas) and the reviewed command
// store of reviewed-publication.test-fixtures.ts.

import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { replies } from '#/shared/db/schema/review.schema'
import { reviewSourceContents } from '#/shared/db/schema/review-source-content.schema'
import type { ReplyRevision } from '#/shared/reply/reply-revision'
import type { Reply } from '../domain/review-types'
import { replyAuthor } from '../domain/reply-author'
import { reviewReplyRejected } from '../domain/review-events'
import type { Case } from './draft-delivery.test-fixtures'
import { replyFromRow } from './reply-mapper.server'
import type { ReplyDetailDecision } from './reply-detail.contracts'
import type { DraftAcknowledgement } from './saved-reply.contracts'
import {
  reviewedRemovals,
  type CommitReplyEdit,
  type ReviewedCycle,
} from './reviewed-reply.contracts'
import type { publicationFixture } from './reviewed-publication.test-fixtures'

export type Publication = Awaited<ReturnType<typeof publicationFixture>>

/** What one manager's screen shows. Never refreshed by a command. */
export type ManagerScreen = Readonly<{
  reply: Reply | null
  /** The guest input UUID displayed beside the reply. */
  inputVersion: string
}>

export type ShownReply = ManagerScreen & Readonly<{ reply: Reply }>

export const shownPair = (screen: ManagerScreen): ReplyRevision | null =>
  screen.reply && { id: screen.reply.id, stateRevision: screen.reply.stateRevision }

function requireReply(screen: ManagerScreen): ShownReply {
  if (!screen.reply) throw Error('The screen shows no reply to act on')
  return screen as ShownReply
}

/** The reviewed screen: pair, displayed cycle and displayed guest input. */
function reviewedScreen(screen: ManagerScreen): ReviewedCycle {
  const { reply, inputVersion } = requireReply(screen)
  return {
    reviewId: reply.reviewId,
    expectedReply: { id: reply.id, stateRevision: reply.stateRevision },
    expectedInputVersion: inputVersion,
    observedCycle: reply.publicationCycle,
  }
}

type Saved = Readonly<{ ack: DraftAcknowledgement; screen: ShownReply }>

export function createWorkflowCommands(f: Case, p: Publication) {
  const displayed = (screen: ManagerScreen) => ({
    reviewId: f.review,
    propertyId: f.property,
    replyInputVersion: screen.inputVersion,
    expectedReply: shownPair(screen),
  })
  const rowOf = async (id: string) =>
    (await f.db.select().from(replies).where(eq(replies.id, id)))[0]

  /** An explicit simulated read: the stored reply and the live guest input. */
  async function read(): Promise<ManagerScreen> {
    const [row] = await f.db.select().from(replies).where(eq(replies.reviewId, f.review))
    const [input] = await f.db
      .select({ version: reviewSourceContents.replyInputVersion })
      .from(reviewSourceContents)
      .where(eq(reviewSourceContents.reviewId, f.review))
    if (!input?.version) throw Error('The review has no reply input version')
    return { reply: row ? replyFromRow(row) : null, inputVersion: input.version }
  }

  /** The screen an acknowledgement leaves. The displayed guest input stays
   * the one the manager had; the row must still be the acknowledged pair. */
  async function acknowledged(
    prior: ManagerScreen,
    pair: ReplyRevision,
  ): Promise<ShownReply> {
    const row = await rowOf(pair.id)
    if (!row || row.stateRevision !== pair.stateRevision)
      throw Error('The acknowledged reply moved before the screen was built')
    return { reply: replyFromRow(row), inputVersion: prior.inputVersion }
  }

  const storeAck = (prior: ManagerScreen, row: Reply | null): ShownReply | null =>
    row && { reply: row, inputVersion: prior.inputVersion }

  async function saved(
    prior: ManagerScreen,
    result: Awaited<ReturnType<Case['b']['command']>>,
  ): Promise<Saved> {
    if (result.status !== 'saved') throw Error('Expected a saved acknowledgement')
    return { ack: result, screen: await acknowledged(prior, result.reply) }
  }

  const save = async (screen: ManagerScreen, text: string, tag: string | null = null) =>
    saved(
      screen,
      await f.b.command(
        { ...displayed(screen), kind: 'text', text, replyLanguageTag: tag },
        f.ctx,
      ),
    )

  const restore = async (screen: ManagerScreen, text: string, receipt: string) =>
    saved(
      screen,
      await f.b.command(
        {
          ...displayed(screen),
          expectedReply: shownPair(requireReply(screen))!,
          kind: 'restore',
          text,
          receipt,
        },
        f.ctx,
      ),
    )

  const details = (screen: ManagerScreen, decisions: ReplyDetailDecision[]) => ({
    ...displayed(screen),
    expectedReply: shownPair(requireReply(screen))!,
    decisions,
  })

  async function previewDetails(screen: ManagerScreen, decisions: ReplyDetailDecision[]) {
    const result = await f.a.command(
      { ...details(screen, decisions), kind: 'preview_detail_change' },
      f.ctx,
    )
    if (result.status !== 'detail_preview') throw Error('Expected a detail comparison')
    return result
  }

  type DetailPreview = Awaited<ReturnType<typeof previewDetails>>
  const resolveDetails = (
    screen: ManagerScreen,
    decisions: ReplyDetailDecision[],
    reviewed: Pick<DetailPreview, 'resultText' | 'outcome'>,
    requestKey: string = randomUUID(),
  ) =>
    f.b.command(
      {
        ...details(screen, decisions),
        kind: 'resolve_detail_change',
        requestKey,
        reviewedResult: reviewed.resultText,
        outcome: reviewed.outcome,
      },
      f.ctx,
    )

  const submit = async (screen: ManagerScreen) => {
    const { reply, inputVersion } = requireReply(screen)
    return storeAck(screen, await p.submit(reply, inputVersion))
  }
  const approve = async (screen: ManagerScreen) => {
    const { reply, inputVersion } = requireReply(screen)
    return storeAck(screen, await p.approve(reply, inputVersion))
  }
  const retry = async (screen: ManagerScreen) => {
    const { reply, inputVersion } = requireReply(screen)
    return storeAck(screen, await p.retry(reply, inputVersion))
  }
  async function reject(screen: ManagerScreen, reason = 'Make it warmer') {
    const { reply } = requireReply(screen)
    const row = await p.store.rejectReply(
      reply,
      { status: 'rejected', rejectedBy: f.ctx.userId, rejectionReason: reason },
      reviewReplyRejected({
        replyId: reply.id,
        reviewId: reply.reviewId,
        propertyId: f.property,
        organizationId: reply.organizationId,
        userId: f.ctx.userId,
        authorId: replyAuthor(reply),
        reason,
        occurredAt: f.clock(),
      }),
      f.clock(),
    )
    return storeAck(screen, row)
  }

  const action = (screen: ManagerScreen) => f.a.action(reviewedScreen(screen), f.ctx)

  async function returnForReview(screen: ManagerScreen) {
    const result = await f.b.command(
      { ...reviewedScreen(screen), kind: 'return_for_review' },
      f.ctx,
    )
    if (result.status !== 'returned' || !result.reply)
      throw Error('Expected a returned draft acknowledgement')
    return { result, screen: await acknowledged(screen, result.reply) }
  }

  /** Review changes on a published reply, then the explicit confirmation. */
  async function previewEdit(screen: ManagerScreen, text: string) {
    const shown = { ...reviewedScreen(screen), kind: 'preview_edit' as const, text }
    const { preview } = await f.a.inspectPublishedEdit(shown, f.ctx)
    if (preview.status !== 'ready')
      throw Error('Expected a published comparison: ' + preview.reason)
    const commit: CommitReplyEdit = {
      ...shown,
      kind: 'edit_text',
      removals: reviewedRemovals(preview.groups),
      reviewedResult: preview.resultText,
    }
    return { preview, commit }
  }
  const commitEdit = async (screen: ManagerScreen, commit: CommitReplyEdit) =>
    storeAck(screen, await p.edit(requireReply(screen).reply, commit))

  /** Seed only: a legacy publication with no earlier authority, as
   * reviewed-edit.integration.test.ts makes one. The history reads it again. */
  async function seedLegacyPublication(screen: ManagerScreen) {
    await f.db
      .update(replies)
      .set({ status: 'published', publishedAt: f.clock() })
      .where(eq(replies.id, requireReply(screen).reply.id))
  }

  /** Worker steps. A worker is not a manager: it acts on what it claimed. */
  const worker = {
    claim: (claimed: ManagerScreen) => p.claim(requireReply(claimed).reply),
    fail: (sending: Reply) => p.fail(sending),
  }

  return {
    read,
    acknowledged,
    save,
    restore,
    previewDetails,
    resolveDetails,
    submit,
    approve,
    retry,
    reject,
    action,
    returnForReview,
    previewEdit,
    commitEdit,
    seedLegacyPublication,
    worker,
  }
}

export type WorkflowCommands = ReturnType<typeof createWorkflowCommands>
