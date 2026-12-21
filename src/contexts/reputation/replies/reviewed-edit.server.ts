import { isDeepStrictEqual } from 'node:util'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { Tx } from '#/shared/outbox/commit'
import { replyCommandMayStart } from '../domain/reply-command-preconditions'
import { replyFromRow } from './reply-mapper.server'
import {
  previewPublishedDetailEdit,
  commitPublishedDetailEdit,
} from './draft-detail-change.server'
import { replyContentAllowed } from './reply-content-policy.server'
import { checkedBlocks, currentDetails } from './reply-detail-authority.server'
import {
  reviewedRemovals,
  type PublishedReplyEdit,
  type CommitReplyEdit,
} from './reviewed-reply.contracts'
import {
  type DeliveryFacts,
  type InternalReply,
  changed,
  validateSourceDeadline,
} from './reply-delivery-snapshot.server'
import { type PublicationChecks, publicationTime } from './publication-proof.server'
import { lockedAction } from './reviewed-action.server'

type Current = { facts: DeliveryFacts; reply: InternalReply }

function comparison({ facts, reply }: Current, input: PublishedReplyEdit) {
  if (
    !replyCommandMayStart('edit_published', replyFromRow(reply)) ||
    reply.id !== input.expectedReply.id ||
    reply.reviewId !== input.reviewId ||
    reply.stateRevision !== input.expectedReply.stateRevision ||
    reply.publicationCycle !== input.observedCycle ||
    facts.replyInputVersion !== input.expectedInputVersion
  )
    changed()
  const plan = {
    publishedText: reply.text,
    editedText: input.text,
    blocks: checkedBlocks(reply.detailBlocks),
    replyLanguageTag: reply.replyLanguageTag,
    approvedForm: currentDetails(facts.state),
  }
  const preview = previewPublishedDetailEdit(plan)
  if (
    preview.status === 'ready' &&
    !replyContentAllowed(facts, { ...reply, text: preview.resultText })
  )
    return {
      plan,
      preview: {
        status: 'blocked',
        reason: 'unsendable',
        groups: preview.groups,
      } as const,
    }
  return { plan, preview }
}

export async function inspectPublishedEdit(
  tx: Tx,
  checks: PublicationChecks,
  screen: PublishedReplyEdit,
  ctx: AuthContext,
) {
  const current = await lockedAction(tx, checks, screen, ctx)
  const { preview } = comparison(current, screen)
  validateSourceDeadline(current.facts, await publicationTime(tx, checks))
  return {
    kind: 'edit_preview',
    reviewId: screen.reviewId,
    expectedReply: screen.expectedReply,
    expectedInputVersion: screen.expectedInputVersion,
    observedCycle: screen.observedCycle,
    publishedText: current.reply.text,
    editedText: screen.text,
    preview,
  } as const
}

export function checkedPublishedEdit(current: Current, input: CommitReplyEdit) {
  const { preview, plan } = comparison(current, input)
  if (
    preview.status !== 'ready' ||
    !isDeepStrictEqual(reviewedRemovals(preview.groups), input.removals)
  )
    changed()
  const result = commitPublishedDetailEdit({
    ...plan,
    removals: input.removals.flatMap((item) => item.blockIds),
    reviewedResult: input.reviewedResult,
  })
  if (result.status !== 'commit') changed()
  return result
}
