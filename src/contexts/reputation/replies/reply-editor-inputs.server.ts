import type { Database } from '#/shared/db'
import { parseCanonicalReplyLanguageTag } from '#/shared/reply-language-catalogue'
import { matchesExpectedReply } from '#/shared/reply/reply-revision'
import {
  decideReplyRoute,
  localLanguageChoices,
  prepareLocalChoice,
  recordedGuestLanguage,
} from './local-reply-choice.server'
import {
  changed,
  managerDeliverySnapshot,
  managerTransaction,
} from './reply-delivery-snapshot.server'
import { reviewedActionFor } from './reviewed-action.server'
import type { PublicationChecks } from './publication-proof.server'
import type { ReadReplyEditor } from './reply-editor-inputs.contracts'

import { editorVersions } from './reply-editor-versions.server'
export function createReplyEditorRead(
  deps: PublicationChecks & {
    db: Database
    drafting?: import('./local-preview.server').LocalDraftingChecks
  },
): ReadReplyEditor {
  return (input, actor) =>
    managerTransaction(deps.db, async (tx) => {
      const { facts, reply } = await managerDeliverySnapshot(tx, deps, input, actor)
      if (
        !matchesExpectedReply(reply, input.expectedReply) ||
        (reply?.publicationCycle ?? null) !== input.observedCycle
      )
        changed()
      const route = decideReplyRoute(facts).kind
      const guestLanguage = recordedGuestLanguage(facts)
      const local = route === 'short_phrase' || route === 'rating'
      const defaultTarget =
        route === 'rating' &&
        facts.propertyLanguage &&
        parseCanonicalReplyLanguageTag(facts.propertyLanguage)
          ? { kind: 'property_default' as const }
          : { kind: 'review_language' as const }
      const choice = local
        ? await prepareLocalChoice(facts, { target: defaultTarget }, async () => [])
        : null
      const action = reply
        ? await reviewedActionFor(
            tx,
            deps,
            {
              reviewId: input.reviewId,
              expectedReply: { id: reply.id, stateRevision: reply.stateRevision },
              expectedInputVersion: facts.replyInputVersion,
              observedCycle: reply.publicationCycle,
            },
            { facts, reply },
          )
        : null
      return {
        status: 'current',
        reviewId: facts.reviewId,
        propertyId: facts.propertyId,
        replyInputVersion: facts.replyInputVersion,
        expectedReply: action?.expectedReply ?? null,
        observedCycle: input.observedCycle,
        ...(await editorVersions(tx, facts, deps.drafting)),
        route,
        defaultTarget,
        guestLanguage,
        propertyDefault: facts.propertyLanguage,
        targets: local ? localLanguageChoices(facts) : [],
        localReason: choice?.status === 'unavailable' ? choice.reason : null,
        action,
      }
    })
}
