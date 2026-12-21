import { and, eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import {
  endDraftMeasurementAssignment,
  restoreDraftMeasurementAssignment,
} from '#/shared/db/ai/draft-measurement-assignment'
import { reviewError } from '../domain/review-errors'
import { draftDisposal } from '../domain/reply-draft-disposal'
import { advanceLibraryRotation } from '../library/library-rotation.server'
import {
  draftDeliveryCommandSchema,
  type DeliveryCommand,
  type DraftDeliveryCommand,
} from './reply-delivery.contracts'
import {
  managerDeliverySnapshot,
  managerTransaction,
  requireEditable,
  changed,
  type DeliverySnapshot,
  type ReplyChecks,
} from './reply-delivery-snapshot.server'
import {
  issueLocalPreview,
  verifyLocalPreview,
  credentialScope,
  type LocalPreparation,
} from './local-preview.server'
import { capturePredecessor, verifyRestore } from './reply-restore.server'
import { checkedBlocks, currentDetails } from './reply-detail-authority.server'
import {
  remapDetailBlocks,
  commitDraftDetailChange,
  previewDraftDetailChange,
} from './draft-detail-change.server'
import { localReplacement } from './reply-origin-check.server'
import {
  replaceDraft,
  reopenUnchanged,
  savedAck,
  freshManual,
  exactPredecessor,
  publicSavedReply,
} from './draft-delivery-store.server'
import { deleteUnpublishedDraft } from './store.server'
import { replyFromRow } from './reply-mapper.server'
import { replies } from '#/shared/db/schema/review.schema'
import { assertReplyTextSendable } from './reply-content-policy.server'

import type { PendingWriter } from '#/shared/reply/writer-preview.server'
import {
  prepareWriter,
  acceptWriter,
  type WriterServices,
} from './writer-delivery.server'

export type DraftDeliveryDependencies = WriterServices &
  ReplyChecks &
  Readonly<{ db: Database }>
type Session = Readonly<{
  tx: Tx
  deps: DraftDeliveryDependencies
  ctx: AuthContext
  current: DeliverySnapshot
}>

async function saveText(
  { tx, ctx, deps, current }: Session,
  input: DeliveryCommand<'text'>,
) {
  const { facts, reply } = current
  requireEditable(reply, input.expectedReply)
  const text = input.text.trim()
  assertReplyTextSendable(text)
  const { replyLanguageTag } = input
  if (reply && text === reply.text.trim()) {
    if (replyLanguageTag !== reply.replyLanguageTag) changed()
    const row = await reopenUnchanged(tx, reply, deps.clock())
    return savedAck(tx, deps, ctx, facts, row, 'unchanged', null)
  }
  const blocks = reply?.detailBlocks
    ? remapDetailBlocks({
        before: reply.text,
        after: text,
        blocks: checkedBlocks(reply.detailBlocks),
        replyLanguageTag,
        approvedForm: currentDetails(facts.state),
      })
    : []
  const prior = await capturePredecessor(tx, deps.credentials, facts, reply, deps.clock())
  const row = await replaceDraft(
    tx,
    ctx,
    current,
    {
      ...freshManual,
      text,
      replyLanguageTag,
      detailBlocks: blocks.length ? blocks : null,
    },
    null,
    deps.clock(),
  )
  // A real edit ends authorship, but preserves measurement of the adopted
  // generation until a genuine replacement, disposal or verified Undo.
  return savedAck(tx, deps, ctx, facts, row, reply ? 'saved' : 'absent', prior)
}

async function acceptLocal(
  { tx, deps, ctx, current }: Session,
  input: DeliveryCommand<'accept_local'>,
) {
  const { facts, reply } = current
  const { result, replay, expiresAt, selectionId, predecessor } =
    await verifyLocalPreview(tx, deps, current, input, ctx)
  const saved =
    replay ??
    (await replaceDraft(
      tx,
      ctx,
      current,
      localReplacement(facts, result, deps.idGen, selectionId),
      {
        route: result.route,
        choice: result.choice,
        expiresAt: facts.contentExpiresAt.getTime(),
      },
      deps.clock(),
    ))
  if (!replay) {
    await advanceLibraryRotation(tx, facts, result.rotation)
    if (reply) await endDraftMeasurementAssignment(tx, { before: reply, after: saved })
  }
  return savedAck(
    tx,
    deps,
    ctx,
    facts,
    saved,
    input.expectedReply ? 'saved' : 'absent',
    predecessor,
    expiresAt,
  )
}

async function restore(
  { tx, deps, ctx, current }: Session,
  input: DeliveryCommand<'restore'>,
) {
  const { facts, reply } = current
  requireEditable(reply, input.expectedReply)
  if (!reply || !deps.credentials) changed()
  const proof = await verifyRestore(
    tx,
    deps.credentials,
    credentialScope(ctx),
    facts,
    reply,
    input,
    deps.clock(),
    deps.idGen,
  )
  const saved = await replaceDraft(
    tx,
    ctx,
    current,
    proof.replacement,
    proof.selection,
    deps.clock(),
    'restore',
  )
  await restoreDraftMeasurementAssignment(
    tx,
    { before: reply, after: saved },
    proof.predecessorRevision,
  )
  return savedAck(tx, deps, ctx, facts, saved, 'none', null, proof.end)
}

async function changeDetails(
  { tx, deps, ctx, current }: Session,
  input: DeliveryCommand<'preview_detail_change' | 'resolve_detail_change'>,
) {
  const { facts, reply } = current
  requireEditable(reply, input.expectedReply)
  if (!reply || reply.status !== 'draft') changed()
  const request = {
    text: reply.text,
    blocks: checkedBlocks(reply.detailBlocks),
    decisions: input.decisions,
    replyLanguageTag: reply.replyLanguageTag,
    approvedForm: currentDetails(facts.state),
  }
  const preview = previewDraftDetailChange(request)
  if (preview.status !== 'ready')
    throw reviewError('invalid_reply', 'Review the affected reply details again.')
  const outcome = draftDisposal(preview.outcome, replyFromRow(reply)) ?? changed()
  if (input.kind === 'preview_detail_change')
    return {
      status: 'detail_preview',
      outcome,
      resultText: preview.resultText,
      removed: preview.removed,
      inserted: preview.inserted,
      resolvedBlockIds: preview.resolvedBlockIds,
    } as const
  if (outcome !== input.outcome) changed()
  const plan = commitDraftDetailChange({
    ...request,
    reviewedResult: input.reviewedResult,
    newBlockId: deps.idGen,
  })
  if (plan.status !== 'commit') changed()
  if (outcome === 'removed') {
    if (!(await deleteUnpublishedDraft(tx, replyFromRow(reply)))) changed()
    return { status: 'removed', reply: null } as const
  }
  const detailBlocks = plan.blocks.length ? plan.blocks : null
  if (!plan.manual && outcome === 'text') {
    const [saved] = await tx
      .update(replies)
      .set({ detailBlocks, updatedAt: deps.clock() })
      .where(and(eq(replies.organizationId, ctx.organizationId), exactPredecessor(reply)))
      .returning()
    if (!saved || saved.stateRevision !== reply.stateRevision + 1) changed()
    return savedAck(tx, deps, ctx, facts, saved, 'none', null)
  }
  const saved = await replaceDraft(
    tx,
    ctx,
    current,
    {
      ...freshManual,
      text: plan.text,
      replyLanguageTag: outcome === 'cleared' ? null : reply.replyLanguageTag,
      detailBlocks,
    },
    null,
    deps.clock(),
    outcome === 'cleared' ? 'clear' : undefined,
  )
  if (outcome === 'cleared') {
    await endDraftMeasurementAssignment(tx, { before: reply, after: saved })
    return { status: 'cleared', reply: await publicSavedReply(tx, facts, saved) } as const
  }
  return savedAck(tx, deps, ctx, facts, saved, 'none', null)
}

import { inspectPublishedEdit } from './reviewed-edit.server'
import { publishedEditSchema, type PublishedReplyEdit } from './reviewed-reply.contracts'
import { returnForReview, reviewedAction } from './reviewed-action.server'
import { reviewedCycleSchema, type ReviewedCycle } from './reviewed-reply.contracts'

export function createDraftDelivery(deps: DraftDeliveryDependencies) {
  return {
    inspectPublishedEdit: (input: PublishedReplyEdit, ctx: AuthContext) =>
      managerTransaction(deps.db, (tx) =>
        inspectPublishedEdit(tx, deps, publishedEditSchema.parse(input), ctx),
      ),
    action: (screen: ReviewedCycle, ctx: AuthContext) =>
      managerTransaction(deps.db, (tx) =>
        reviewedAction(tx, deps, reviewedCycleSchema.parse(screen), ctx),
      ),
    prepareWriter: (input: PendingWriter, ctx: AuthContext) =>
      managerTransaction(deps.db, async (tx) => {
        const current = await managerDeliverySnapshot(tx, deps, input, ctx)
        return prepareWriter({ tx, ctx, deps, current }, input)
      }),
    localPreview: (input: LocalPreparation, actor: AuthContext) =>
      managerTransaction(deps.db, async (tx) => {
        const current = await managerDeliverySnapshot(tx, deps, input, actor)
        return issueLocalPreview(tx, deps, current, input, actor)
      }),
    command: async (raw: DraftDeliveryCommand, ctx: AuthContext) => {
      const parsed = draftDeliveryCommandSchema.safeParse(raw)
      if (!parsed.success)
        throw reviewError('invalid_input', 'Check the reply command and try again.')
      const cmd = parsed.data
      return managerTransaction(deps.db, async (tx) => {
        if (cmd.kind === 'return_for_review') return returnForReview(tx, deps, cmd, ctx)
        const current = await managerDeliverySnapshot(tx, deps, cmd, ctx)
        const session = { tx, deps, current, ctx }
        switch (cmd.kind) {
          case 'accept_local':
            return acceptLocal(session, cmd)
          case 'text':
            return saveText(session, cmd)
          case 'restore':
            return restore(session, cmd)
          case 'preview_detail_change':
          case 'resolve_detail_change':
            return changeDetails(session, cmd)
          case 'accept_provider':
            return acceptWriter(session, cmd)
        }
      })
    },
  }
}
