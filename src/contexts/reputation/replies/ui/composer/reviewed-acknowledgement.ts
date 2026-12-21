import { z } from 'zod/v4'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { matchesExpectedReply, replyRevisionSchema } from '#/shared/reply/reply-revision'
import type { DraftPreview } from '#/shared/reply/draft-session'
import {
  savedReplyFields,
  type DraftAcknowledgement,
  type SavedReply,
} from '../../saved-reply.contracts'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'
import type { DeliveryCommand } from '../../reply-delivery.contracts'
import type {
  LoadedReplyTemplateDto,
  ReplyTemplatePreviewDto,
} from '../../../library/contracts'
import { matchesTemplatePreview } from '../use-reply-template'
import { normalizedDraftEditDistance } from '../reply-measurement'
import { pairFor, afterDraftChange, readReviewedScreen } from './reviewed-screen'
import type { SubmitReviewed, DeliveryOutcome } from './reviewed-editor-actions'

type Comparison = Readonly<{ text: string; generationId: string }>
export type ReviewedBase = Readonly<{
  screen: ReplyEditorDetails
  reply: SavedReply | null
  baseline?: Comparison
  title?: string | null
}>
export type DraftWrite = DeliveryCommand<
  'text' | 'accept_provider' | 'accept_local' | 'restore' | 'resolve_detail_change'
>
const uuid = z.uuid()
export function mustReview(): never {
  throw Error('Review the latest saved reply before continuing.')
}
export function fromDetail(detail: InboxItemDetailResult): ReviewedBase | null {
  const screen = readReviewedScreen(detail)
  if (!screen) return null
  const { reply } = detail
  if (!reply) return { screen, reply: null }
  const action = screen.action
  if (!action || reply.kind === 'google_observation') return null
  return {
    screen,
    reply: {
      ...savedReplyFields(reply),
      origin: action.origin,
      warnings: action.warnings,
      measurementGenerationId: reply.measurementGenerationId,
    },
  }
}

export function baselineFor(
  id: string | null | undefined,
  baseline: Comparison | undefined,
) {
  return id && baseline?.generationId === id ? baseline : undefined
}

function verifiedSuccessor(before: ReviewedBase, reply: SavedReply, unchanged: boolean) {
  const predecessor = before.reply
  const same = unchanged && predecessor?.status === 'draft'
  if (
    !reply ||
    !replyRevisionSchema.safeParse(reply).success ||
    !matchesExpectedReply(predecessor, before.screen.expectedReply) ||
    reply.reviewId !== before.screen.reviewId ||
    reply.stateRevision !== (predecessor?.stateRevision ?? 0) + (same ? 0 : 1) ||
    (predecessor && reply.id !== predecessor.id) ||
    !consistentSavedDraft(reply, predecessor)
  )
    mustReview()
}

function consistentSavedDraft(reply: SavedReply, predecessor: SavedReply | null) {
  return (
    reply.source === 'internal' &&
    reply.status === 'draft' &&
    reply.publicationCycle === (predecessor?.publicationCycle ?? 0) &&
    reply.publicationState === (predecessor?.publicationState ?? null) &&
    Array.isArray(reply.warnings) &&
    ['manual', 'provider', 'local'].includes(reply.origin) &&
    reply.aiGenerated === (reply.origin === 'provider')
  )
}

function acceptedPreviewBaseline(
  command: DeliveryCommand<'accept_local' | 'accept_provider'>,
  after: SavedReply,
  preview: DraftPreview | undefined,
) {
  const id = after.measurementGenerationId
  const writer = command.kind === 'accept_provider'
  if (
    !preview ||
    preview.status !== (writer ? 'writer_preview' : 'local_preview') ||
    after.origin !== (writer ? 'provider' : 'local') ||
    after.replyLanguageTag !== preview.languageTag ||
    command.text !== preview.text ||
    command.credential !== preview.credential ||
    after.text !== preview.text ||
    (!writer && id)
  )
    mustReview()
  return writer && id && uuid.safeParse(id).success
    ? { text: preview.text, generationId: id }
    : undefined
}

function restoredMetadata(
  command: DeliveryCommand<'restore'>,
  after: SavedReply,
  predecessor: ReviewedBase | undefined,
) {
  const prior = predecessor?.reply
  if (
    !prior ||
    prior.id !== after.id ||
    command.text !== prior.text ||
    after.text !== prior.text ||
    after.origin !== prior.origin ||
    after.replyLanguageTag !== prior.replyLanguageTag
  )
    mustReview()
  return {
    baseline: baselineFor(after.measurementGenerationId, predecessor.baseline),
    title: predecessor.title,
  }
}

function acknowledgedMetadata(
  before: ReviewedBase,
  command: DraftWrite,
  after: SavedReply,
  unchanged: boolean,
  preview?: DraftPreview,
  predecessor?: ReviewedBase,
): Pick<ReviewedBase, 'baseline' | 'title'> {
  const baseline = baselineFor(after.measurementGenerationId, before.baseline)
  switch (command.kind) {
    case 'accept_local':
    case 'accept_provider':
      return { baseline: acceptedPreviewBaseline(command, after, preview) }
    case 'text':
      if (
        after.text.trim() !== command.text.trim() ||
        after.replyLanguageTag !== command.replyLanguageTag ||
        after.origin !== (unchanged ? before.reply?.origin : 'manual')
      )
        mustReview()
      return { baseline, title: unchanged ? before.title : undefined }
    case 'resolve_detail_change':
      if (command.outcome !== 'text' || command.reviewedResult !== after.text)
        mustReview()
      return { baseline }
    case 'restore':
      return restoredMetadata(command, after, predecessor)
  }
}

/** One successful acknowledgement advances the saved pair, never the guest
 * UUID. Proof to restore a predecessor stays in the initiating editor. */
export function acknowledgeDraft(
  before: ReviewedBase,
  command: DraftWrite,
  result: DraftAcknowledgement,
  preview?: DraftPreview,
  predecessor?: ReviewedBase,
): ReviewedBase {
  const { reply, screen } = before
  const after = result?.reply
  if (
    !after ||
    result.status !== 'saved' ||
    command.reviewId !== screen.reviewId ||
    command.propertyId !== screen.propertyId ||
    command.replyInputVersion !== screen.replyInputVersion ||
    !matchesExpectedReply(reply, command.expectedReply)
  )
    mustReview()
  const unchanged = command.kind === 'text' && command.text.trim() === reply?.text.trim()
  const disposition =
    command.kind === 'restore' || command.kind === 'resolve_detail_change'
      ? 'none'
      : unchanged
        ? 'unchanged'
        : reply
          ? 'saved'
          : 'absent'
  if (disposition !== result.predecessor) mustReview()
  verifiedSuccessor(before, after, unchanged)
  const { baseline, title } = acknowledgedMetadata(
    before,
    command,
    after,
    unchanged,
    preview,
    predecessor,
  )
  return {
    screen: afterDraftChange(screen, after),
    reply: after,
    ...(baseline ? { baseline } : {}),
    ...(title ? { title } : {}),
  }
}

export function acknowledgeLibrary(
  before: ReviewedBase,
  preview: ReplyTemplatePreviewDto,
  loaded: LoadedReplyTemplateDto,
  title: string | null,
): ReviewedBase {
  const ack = loaded.acknowledgement
  const unchanged = ack?.predecessor === 'unchanged'
  const { screen, reply } = before
  if (
    !ack ||
    ack.replyInputVersion !== screen.replyInputVersion ||
    !matchesExpectedReply(reply, preview.expectedReply) ||
    !matchesTemplatePreview(loaded, preview, unchanged) ||
    !ack.warnings ||
    loaded.aiGenerated ||
    (unchanged
      ? !reply ||
        reply.origin !== 'local' ||
        reply.text !== loaded.text ||
        reply.replyLanguageTag !== loaded.replyLanguageTag ||
        !!ack.restorationReceipt
      : ack.predecessor !== (reply ? 'saved' : 'absent'))
  )
    mustReview()
  const saved: SavedReply = {
    ...savedReplyFields(loaded),
    origin: 'local',
    warnings: ack.warnings,
    measurementGenerationId: null,
  }
  verifiedSuccessor(before, saved, unchanged)
  return { screen: afterDraftChange(screen, saved), reply: saved, title }
}

export function submissionFor({ screen, reply, baseline }: ReviewedBase): SubmitReviewed {
  if (
    !reply ||
    !matchesExpectedReply(reply, screen.expectedReply) ||
    !replyRevisionSchema.safeParse(reply).success ||
    reply.reviewId !== screen.reviewId ||
    !uuid.safeParse(screen.replyInputVersion).success ||
    reply.status !== 'draft' ||
    reply.warnings.length ||
    !reply.text.trim()
  )
    mustReview()
  const generationId = reply.measurementGenerationId
  const comparison = baselineFor(generationId, baseline)
  const measurement =
    generationId && uuid.safeParse(generationId).success
      ? {
          generationId,
          replyId: reply.id,
          replyRevision: reply.stateRevision,
          distance: comparison
            ? normalizedDraftEditDistance(comparison.text, reply.text)
            : null,
        }
      : undefined
  return {
    reviewId: screen.reviewId,
    expectedReply: pairFor(reply),
    expectedInputVersion: screen.replyInputVersion,
    ...(measurement ? { measurement } : {}),
  }
}

function matchesClearedReply(original: SavedReply, reply: SavedReply) {
  return (
    original.publicationState === 'cancelled' &&
    original.publicationCycle > 0 &&
    reply.id === original.id &&
    reply.reviewId === original.reviewId &&
    reply.stateRevision === original.stateRevision + 1 &&
    reply.status === 'draft' &&
    reply.text === '' &&
    !reply.aiGenerated &&
    reply.replyLanguageTag === null &&
    reply.publicationCycle === original.publicationCycle &&
    reply.publicationState === 'cancelled' &&
    reply.origin === 'manual' &&
    !reply.warnings.length &&
    !reply.measurementGenerationId
  )
}

/** A confirmed detail removal can delete an unsubmitted draft or clear
 * the retained row of a cancelled cycle. Never infer one from the other. */
export function acknowledgeDetailChange(
  before: ReviewedBase,
  command: DeliveryCommand<'resolve_detail_change'>,
  answer: DeliveryOutcome,
): ReviewedBase {
  const original = before.reply
  if (
    !original ||
    command.reviewId !== before.screen.reviewId ||
    command.replyInputVersion !== before.screen.replyInputVersion ||
    command.propertyId !== before.screen.propertyId ||
    !matchesExpectedReply(original, command.expectedReply)
  )
    mustReview()
  if (answer.status === 'saved' && command.outcome === 'text')
    return acknowledgeDraft(before, command, answer)
  if (
    command.outcome === 'removed' &&
    answer.status === 'removed' &&
    original.publicationCycle === 0 &&
    original.publicationState === null
  ) {
    return { screen: afterDraftChange(before.screen, null), reply: null }
  }
  if (command.outcome === 'cleared' && answer.status === 'cleared') {
    const { reply } = answer
    if (!matchesClearedReply(original, reply)) mustReview()
    return { screen: afterDraftChange(before.screen, reply), reply }
  }

  mustReview()
}
