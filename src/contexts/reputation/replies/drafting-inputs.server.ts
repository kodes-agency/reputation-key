import { and, eq } from 'drizzle-orm'
import { properties } from '#/shared/db/schema/property.schema'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { DraftSession } from '#/shared/reply/draft-session'
import type { AiReviewObservation } from '../reviews/ai-review-source.port.server'
import {
  findStoredAiReviewSourceProvenance,
  computeAiReviewSourceSentences,
} from '../reviews/ai-review-source.server'
import { editorVersions } from './reply-editor-versions.server'
import {
  changed,
  managerDeliverySnapshot,
  managerTransaction,
  requireEditable,
  type DeliveryFacts,
  type DeliverySnapshot,
  type DeliveryScope,
} from './reply-delivery-snapshot.server'
import { decideReplyRoute, recordedGuestLanguage } from './local-reply-choice.server'
import {
  createDraftDelivery,
  type DraftDeliveryDependencies,
} from './draft-delivery.server'
import { shorterPredecessor } from './writer-frame-check.server'
import { checkFallbackOffer } from './local-preview.server'

function originalObservation(facts: DeliveryFacts): AiReviewObservation {
  const {
    rating,
    organizationId,
    propertyId,
    reviewId,
    original,
    reviewedAtEpochMillis,
    reviewerDisplayName,
    sourceRevision,
    sourceEpoch,
    analysisSequence,
  } = facts
  if (
    !original ||
    !(rating === 1 || rating === 2 || rating === 3 || rating === 4 || rating === 5)
  )
    changed()
  const raw = {
    text: original,
    rating: rating as 1 | 2 | 3 | 4 | 5,
    languageCode: facts.reviewLanguage,
    reviewedAtEpochMillis,
    reviewerDisplayName,
  }
  const current = findStoredAiReviewSourceProvenance(raw, {
    digest: facts.sourceDigest,
    byteLength: facts.sourceByteLength,
  })
  if (!current?.text) changed()
  return {
    organizationId,
    propertyId,
    reviewId,
    sourceEpoch,
    sourceRevision,
    analysisSequence,
    kind: 'review',
    originalStatus: 'original_present',
    text: current.text,
    languageCode: current.languageCode,
    reviewedAtEpochMillis: current.reviewedAtEpochMillis,
    rating: current.rating,
    sentences: computeAiReviewSourceSentences(raw),
    contentExpiresAtEpochMillis: facts.contentExpiresAt.getTime(),
  }
}

/** The delivery snapshot holds the property row share-locked. */
async function googlePrimaryCategory(tx: Tx, scope: DeliveryScope) {
  const [row] = await tx
    .select({ category: properties.googlePrimaryCategory })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, scope.organizationId),
        eq(properties.id, scope.propertyId),
      ),
    )
  if (!row) changed()
  return row.category
}

function checkedRoute({ facts, reply }: DeliverySnapshot, input: DraftSession) {
  const { target, targetTag } = input
  const route = decideReplyRoute(facts).kind
  const guestLanguage = recordedGuestLanguage(facts)
  if (
    route === 'manual' ||
    input.observedCycle !== (reply?.publicationCycle ?? null) ||
    (reply && input.preparation === 'automatic') ||
    (route !== 'written' && (input.override || input.trigger === 'shorter')) ||
    (target.kind === 'explicit' && (route === 'written' || targetTag !== target.tag)) ||
    (target.kind === 'property_default' &&
      (route === 'short_phrase' || !targetTag || targetTag !== facts.propertyLanguage)) ||
    (target.kind === 'review_language' &&
      (route !== 'written' || guestLanguage !== null) &&
      guestLanguage !== targetTag)
  )
    changed()
  return { route, guestLanguage }
}

/** Source, reply and editor versions are compared under the same locks used
 * for acceptance. A local action never exposes a review or a directory to AI. */
export function createDraftingInputs(deps: DraftDeliveryDependencies) {
  const delivery = createDraftDelivery(deps)
  return Object.freeze({
    prepareWriter: delivery.prepareWriter,
    localPreview: delivery.localPreview,
    checkFallback: (
      input: Parameters<typeof delivery.localPreview>[0],
      actor: AuthContext,
    ) =>
      managerTransaction(deps.db, async (tx) => {
        const current = await managerDeliverySnapshot(tx, deps, input, actor)
        return checkFallbackOffer(tx, deps, current, input, actor)
      }),
    async read(tx: Tx, input: DraftSession, actor: AuthContext) {
      const { facts, reply } = await managerDeliverySnapshot(tx, deps, input, actor)
      requireEditable(reply, input.expectedReply)
      const {
        organizationId,
        propertyId,
        reviewId,
        replyInputVersion,
        sourceEpoch,
        sourceRevision,
        googleConnectionId,
      } = facts
      const { target, targetTag } = input
      const { route, guestLanguage } = checkedRoute({ facts, reply }, input)
      const versions = await editorVersions(tx, facts, deps.drafting)
      if (
        versions.profileVersion !== input.profileVersion ||
        versions.voiceVersion !== input.voiceVersion ||
        versions.catalogueVersion !== input.catalogueVersion
      )
        changed()
      const base = {
        organizationId,
        propertyId,
        reviewId,
        replyInputVersion,
        sourceEpoch,
        sourceRevision,
        googleConnectionId,
        ...versions,
        guestLanguage,
        baseReplyStateRevision: facts.replyStateRevision,
        expiresAt: facts.contentExpiresAt.getTime(),
      }
      if (route !== 'written') return { ...base, route } as const
      if (!googleConnectionId || target.kind === 'explicit') changed()
      const shorter =
        input.trigger === 'shorter' && targetTag
          ? await shorterPredecessor(
              tx,
              deps.writerAuthority,
              facts,
              reply,
              targetTag,
              deps.clock(),
            )
          : null
      return {
        ...base,
        route,
        googleConnectionId,
        observation: originalObservation(facts),
        voiceVersions: facts.versions,
        voice: facts.voice,
        state: facts.state,
        brand: { version: facts.brandVersion, displayName: facts.propertyName },
        reviewerDisplayName: facts.reviewerDisplayName,
        googlePrimaryCategory: await googlePrimaryCategory(tx, facts),
        shorter,
        delivery: {
          baseReply: input.expectedReply,
          googleConnectionId,
          targetKind: target.kind,
        },
      } as const
    },
  })
}
export type DraftingInputs = ReturnType<typeof createDraftingInputs>
