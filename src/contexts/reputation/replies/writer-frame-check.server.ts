import { isDeepStrictEqual } from 'node:util'
import { and, eq, isNull } from 'drizzle-orm'
import { replyAiFrameReservations as frames } from '#/shared/db/schema/reply-library.schema'
import { digestOf } from '#/shared/ai-operation/ai-digest'
import { shorterReplyMaxWords } from '#/shared/domain/reply-frame'
import { digestAiReplyBrandDisplayName } from '#/shared/reply/ai-reply-brand-profile.server'
import {
  replyWriterOriginSchema,
  type ReplyWriterOrigin,
  type ReplyWriterProof,
} from '#/shared/reply/reply-drafting-v3-binding'
import { bodyWordCount } from '#/shared/reply-library/local-replies'
import { renderScenarioReply } from '#/shared/reply-library/scenario-reply'
import { writtenScenarioBand } from '#/shared/reply-library/scenario-voice'
import type { Tx } from '#/shared/outbox/commit'
import type { ReplyWriterAuthority } from '#/contexts/ai/public-api'
import { buildScenarioFrame, writerFrameProof } from '../library/scenario-frame.server'
import {
  changed,
  type DeliveryFacts,
  type InternalReply,
} from './reply-delivery-snapshot.server'
import { decideReplyRoute, recordedGuestLanguage } from './local-reply-choice.server'
import { exactAttachments } from './reply-origin-check.server'

function verifiedBody(
  facts: DeliveryFacts,
  origin: ReplyWriterOrigin,
  text: string,
  resolved: Extract<
    ReturnType<typeof buildScenarioFrame>,
    { status: 'ready' }
  >['resolved'],
) {
  const { frame: chosen } = origin
  const chars = Array.from(text)
  const body = chars.slice(origin.body.start, origin.body.end).join('')
  if (!body || origin.body.end > chars.length) return null
  const rendered = renderScenarioReply({
    route: 'written',
    body,
    voice: facts.voice,
    propertyName: facts.propertyName,
    reviewerDisplayName: facts.reviewerDisplayName,
    resolved,
    choices: chosen.indices,
  })
  if (
    rendered.status !== 'ready' ||
    rendered.text !== text ||
    rendered.body !== body ||
    origin.body.start !==
      (rendered.parts.greeting ? Array.from(rendered.parts.greeting).length + 2 : 0)
  )
    return null
  return body
}

/** Delivery and acceptance require the precise settings revision. Later,
 * an unrelated account change is allowed only after resolving all fields. */
export function checkWriterFrame(
  facts: DeliveryFacts,
  origin: ReplyWriterOrigin,
  text: string,
  outstanding: boolean,
) {
  const { frame: chosen, concreteLanguageTag: languageTag } = origin
  if (
    !facts.original ||
    decideReplyRoute(facts).kind !== 'written' ||
    origin.googleConnectionId !== facts.googleConnectionId ||
    origin.replyBrandProfileVersion !== facts.brandVersion ||
    origin.replyBrandDisplayNameDigest !==
      digestAiReplyBrandDisplayName(facts.propertyName) ||
    (outstanding && !isDeepStrictEqual(chosen.versions, facts.versions))
  )
    return null
  const reviewTag = recordedGuestLanguage(facts)
  if (
    origin.targetKind === 'property_default'
      ? languageTag !== facts.propertyLanguage
      : reviewTag && languageTag !== reviewTag
  )
    return null
  const intent = {
    ...facts,
    languageTag,
    scenario: chosen.scenario,
    topic: chosen.topic,
    guestWords: bodyWordCount(facts.original),
    tone: chosen.tone ?? undefined,
    includeContact: chosen.includeContact ?? undefined,
    openingCount: 3,
    shorter: chosen.shorter ?? undefined,
  }
  const commitment = writerFrameProof(
    intent,
    chosen.indices,
    chosen.override ?? undefined,
  )
  if (
    !commitment ||
    !isDeepStrictEqual({ ...commitment, versions: chosen.versions }, chosen)
  )
    return null
  const frame = buildScenarioFrame(intent)
  if (frame.status !== 'ready') return null
  const body = verifiedBody(facts, origin, text, frame.resolved)
  if (!body) return null
  return { text, frame, body }
}

export function writerScope(facts: DeliveryFacts) {
  const {
    organizationId,
    propertyId,
    reviewId,
    replyInputVersion,
    sourceEpoch,
    sourceRevision,
    googleConnectionId,
  } = facts
  return {
    organizationId,
    propertyId,
    reviewId,
    replyInputVersion,
    sourceEpoch,
    sourceRevision,
    googleConnectionId,
  }
}

function savedOriginMatches(
  facts: DeliveryFacts,
  row: InternalReply,
  origin: ReplyWriterOrigin,
) {
  return (
    row.authorship === 'ai_assisted' &&
    row.aiGenerated &&
    !!row.adoptionId &&
    row.originKind === 'provider' &&
    row.originAiProfileVersion === 'reply-draft-v5' &&
    row.originOperationId === origin.operationId &&
    row.originConcreteLanguageTag === origin.concreteLanguageTag &&
    row.replyLanguageTag === origin.concreteLanguageTag &&
    row.originTemplateGroup === origin.templateGroup &&
    row.originSourceEpoch === facts.sourceEpoch &&
    row.originSourceRevision === facts.sourceRevision &&
    row.originInputVersion === facts.replyInputVersion
  )
}

/** An unexpired provider draft remains subject to all dependencies even
 * after a manager has approved it. Only a proved earlier send may waive age. */
export async function savedWriter(
  tx: Tx,
  authority: ReplyWriterAuthority | undefined,
  facts: DeliveryFacts,
  row: InternalReply,
  at: Date,
  priorAttempt = false,
) {
  const parsed = replyWriterOriginSchema.safeParse(row.originWriter)
  if (
    !parsed.success ||
    !authority ||
    !savedOriginMatches(facts, row, parsed.data) ||
    row.originBaseReplyStateRevision === null ||
    !row.originReplyDraftingEpoch ||
    !row.originPropertyProfileVersion ||
    !row.aiDraftExpiresAt ||
    (!priorAttempt && row.aiDraftExpiresAt <= at)
  )
    return null
  const origin = parsed.data
  const rendered = checkWriterFrame(facts, origin, row.text, false)
  if (!rendered || !exactAttachments(facts, rendered, row.detailBlocks)) return null
  const valid = await authority.current(tx, {
    ...writerScope(facts),
    origin,
    adopted: 'retained',
    baseReplyStateRevision: row.originBaseReplyStateRevision,
    replyDraftingEpoch: row.originReplyDraftingEpoch,
    propertyProfileVersion: row.originPropertyProfileVersion,
  })
  return valid ? { origin, body: rendered.body } : null
}
export async function shorterPredecessor(
  tx: Tx,
  authority: ReplyWriterAuthority | undefined,
  facts: DeliveryFacts,
  row: InternalReply | null,
  tag: string,
  at: Date,
) {
  if (!row || row.status !== 'draft' || row.replyLanguageTag !== tag) return null
  const saved = await savedWriter(tx, authority, facts, row, at)
  if (!saved) return null
  const words = bodyWordCount(saved.body)
  if (words <= 12) return null
  return {
    predecessor: saved.origin.operationId,
    targetKind: saved.origin.targetKind,
    cap: Math.min(80, shorterReplyMaxWords(words)),
    signerDigest: saved.origin.frame.signerDigest,
    signOff: saved.origin.frame.indices.signOff,
  }
}

/** The reservation belongs to this user action. A repair never reserves
 * another frame, and a retried acceptance cannot rotate it a second time. */
export async function adoptWriterFrame(
  tx: Tx,
  proof: ReplyWriterProof,
  voiceDigest: string,
  at: Date,
) {
  const { organizationId, propertyId, actorId, requestKey, templateGroup, frame } = proof
  const seed = digestOf('repkey-reply-action-v3\0', [organizationId, actorId, requestKey])
  const rows = await tx
    .update(frames)
    .set({ adoptedAt: at })
    .where(
      and(
        eq(frames.organizationId, organizationId),
        eq(frames.propertyId, propertyId),
        eq(frames.generationSeed, seed),
        eq(frames.voiceDigest, voiceDigest),
        eq(frames.languageGroup, templateGroup),
        eq(frames.ratingBand, writtenScenarioBand(frame.scenario)),
        isNull(frames.adoptedAt),
      ),
    )
    .returning({ choices: frames.choices })
  const selected = rows[0]?.choices
  if (
    rows.length !== 1 ||
    !selected ||
    !isDeepStrictEqual({ ...frame.indices, includeContact: true }, selected)
  )
    changed()
}
