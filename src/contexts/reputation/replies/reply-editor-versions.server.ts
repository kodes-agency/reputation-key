import { createHmac } from 'node:crypto'
import type { Tx } from '#/shared/outbox/commit'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import { REPLY_TEMPLATE_LANGUAGE_GROUPS } from '#/shared/reply-language-catalogue'
import { LOCAL_REPLY_CATALOGUE } from '#/shared/reply-library/local-reply-catalogue'
import type { DeliveryFacts } from './reply-delivery-snapshot.server'
import type { ReplyEditorVersions } from './reply-editor-inputs.contracts'
import { decideReplyRoute } from './local-reply-choice.server'
import type { LocalDraftingChecks } from './local-preview.server'

/** These are change detectors, never authority or directory lookup keys.
 * The catalogue label and the profile for a provider are private. */
export async function editorVersions(
  tx: Tx,
  facts: DeliveryFacts,
  drafting?: LocalDraftingChecks,
): Promise<ReplyEditorVersions> {
  const {
    organizationId,
    propertyId,
    versions,
    state,
    voice,
    propertyLanguage,
    brandVersion,
    propertyName,
    propertyVersion,
  } = facts
  function commitment(purpose: string, value: unknown) {
    return createHmac('sha256', facts.key)
      .update(canonicalizeRfc8785({ purpose, organizationId, propertyId, value }))
      .digest('hex')
  }
  const route = decideReplyRoute(facts).kind
  const catalogue =
    route === 'short_phrase'
      ? [LOCAL_REPLY_CATALOGUE.phrases, LOCAL_REPLY_CATALOGUE.phraseResponses]
      : route === 'rating'
        ? [
            LOCAL_REPLY_CATALOGUE.ratingBodies,
            LOCAL_REPLY_CATALOGUE.invitations,
            LOCAL_REPLY_CATALOGUE.closings,
          ]
        : route === 'written'
          ? LOCAL_REPLY_CATALOGUE.caseTemplates
          : []
  const catalogueVersion = commitment('reply-editor-catalogue-v1', catalogue)
  const voiceVersion = commitment('reply-editor-voice-v1', { versions, state, voice })
  const profileVersion = commitment('reply-editor-profile-v1', {
    propertyVersion,
    brandVersion,
    propertyName,
    propertyLanguage,
    languageGroups: REPLY_TEMPLATE_LANGUAGE_GROUPS,
    rendering: 'scenario-reply-v1',
    catalogueVersion,
    ...(route === 'written'
      ? {
          drafting: REPLY_DRAFTING_V3,
          processing: (await drafting?.profile?.(tx, facts)) ?? null,
        }
      : {}),
  })
  return { voiceVersion, profileVersion, catalogueVersion }
}
