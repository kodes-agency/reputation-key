import { isDeepStrictEqual } from 'node:util'
import type { AiReviewSourcePort } from '#/contexts/reputation/public-api'
import type { OrganizationId, PropertyId, UserId, ReviewId } from '#/shared/domain/ids'
import { REPLY_DRAFTING_V3 as draft } from '#/shared/domain/reply-drafting-v3'
import {
  mapReviewLanguageMetadata,
  parseCanonicalReplyLanguageTag,
} from '#/shared/ai-review-language-catalogue'
import {
  resolveConcreteReplyLanguage,
  type ReplyLanguageDetector,
} from '#/shared/ai-reply-language-verifier'
import { AI_SOURCE_CANONICALIZER_PROFILE_V1 } from '#/shared/ai-review-source/ai-source-profile'
import { encodeCanonicalAiReviewSource } from '#/shared/ai-review-source/ai-review-source-contract'
import { AI_REDACTION_PROFILE_VERSION } from '#/shared/ai-redaction/ai-deterministic-redactor'
import {
  isNumberedReplyOriginal,
  redactReplyInput,
  replyInputNameFlags,
} from '#/shared/ai-redaction/reply-input-redaction'
import { digestOf } from '#/shared/ai-operation/ai-digest'
import { replyIntentDigest } from '#/shared/ai-gateway/ai-gateway-transport-contract'
import { AI_ROUTING_POLICY } from '#/shared/ai-operation/ai-operation-profiles'
import {
  runtimeCoversNotice,
  type AiRuntimePolicy,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { digestAiReplyBrandDisplayName } from '#/shared/reply/ai-reply-brand-profile.server'
import { draftingLanguage } from '#/shared/reply/reply-drafting-v3'
import { isPestControlCategory } from '#/shared/reply/reply-pest-control'
import { reportsEmergencyInjury } from '../domain/reported-emergency-injury'
import { REPLY_CLASSIFIER } from '#/shared/reply/reply-scenario-profile'
import type { WrittenScenario } from '#/shared/reply/reply-scenario'
import { buildReplyScenarioPayload } from '#/shared/reply/reply-scenario-request'
import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import type { ScenarioState } from '#/shared/reply-library/scenario-settings'
import type { ScenarioInput } from '#/shared/reply-library/scenario-voice'
import { matchShortPhrase } from '#/shared/reply-library/local-replies'
import type { AiExecutionStopFence, AiPropertyProcessingProfile } from '../domain/types'
import type { AiMerchantAuthorizationSnapshot } from '../consent/ai-authorization.port.server'
import { aiReviewSourceProvenance } from '../application/ai-workflow-support'
import {
  replyExecutionBinding,
  replyOperationIdentity,
} from '../execution/ai-operation-binding.server'

type Observation = Extract<
  Awaited<ReturnType<AiReviewSourcePort['readForAi']>>,
  { status: 'available' }
>['observation']
type Shorter = Readonly<{
  predecessor: string
  cap: number
  signerDigest?: string
  signOff?: number
}>
type Delivery = Pick<
  import('#/shared/reply/reply-drafting-v3-binding').ReplyWriterAssembly,
  'googleConnectionId' | 'baseReply' | 'targetKind'
>

/** Trusted server facts read together for this actor. A missing read or evidence of
 * staleness always closes the request. This is not a browser or persistence DTO. */
export type WrittenReplySnapshot = Readonly<{
  access: 'granted' | 'denied'
  accessExpiresAtEpochMillis: number
  actorUserId: UserId
  urgentConflict: boolean
  observation: Observation
  replyInputVersion: string
  baseReplyStateRevision: number
  voiceVersion: string
  voiceVersions: Readonly<{ account: number; property: number }>
  state: ScenarioState
  voice: ResolvedReplyVoice
  reviewerDisplayName: string | null
  knownIdentities: readonly string[]
  /** The property's Google primary category, as stored. */
  googlePrimaryCategory: string | null
  brand: Readonly<{ version: number; displayName: string }>
  authorization: Pick<
    AiMerchantAuthorizationSnapshot,
    | 'organizationId'
    | 'propertyId'
    | 'state'
    | 'capabilities'
    | 'authorizedSourceEpoch'
    | 'noticeVersion'
    | 'noticeDigest'
    | 'redactionProfileFamily'
    | 'sourcePolicyId'
    | 'sourceCanonicalizerDigest'
    | 'authorizationLineageId'
  > &
    Readonly<{ replyDraftingEpoch: number }>
  profile: AiPropertyProcessingProfile
  stopFence: AiExecutionStopFence
  /** Derived from the exact acknowledged predecessor by the delivery owner. */
  acknowledgedShorter?: Shorter
  delivery?: Delivery
}>

export type WrittenReplyIntent = Readonly<{
  requestKey: string
  organizationId: OrganizationId
  propertyId: PropertyId
  actorUserId: UserId
  reviewId: ReviewId
  sourceEpoch: number
  sourceRevision: number
  replyInputVersion: string
  baseReplyStateRevision: number
  voiceVersion: string
  languageTag: string
  admission: 'interactive' | 'background'
  editor?: Readonly<{
    profileVersion: string
    catalogueVersion: string
    trigger: string
    initialTag: string | null
  }>
  override?: WrittenScenario
  tone?: ScenarioInput['tone']
  includeContact?: boolean
  shorter?: Shorter
  delivery?: Delivery
}>

export type ReadWrittenReply = (
  input: WrittenReplyIntent,
) => Promise<WrittenReplySnapshot | null>

function validShorter(input: WrittenReplyIntent, facts: WrittenReplySnapshot) {
  return (
    !input.shorter ||
    (!input.override &&
      (!input.delivery ||
        (!!input.delivery.baseReply &&
          !!input.shorter.signerDigest &&
          input.shorter.signOff !== undefined)) &&
      Number.isInteger(input.shorter.cap) &&
      input.shorter.cap >= 8 &&
      input.shorter.cap <= 80 &&
      !!input.shorter.predecessor &&
      isDeepStrictEqual(input.shorter, facts.acknowledgedShorter))
  )
}

function currentAuthorization(
  input: WrittenReplyIntent,
  facts: WrittenReplySnapshot,
  policy: AiRuntimePolicy,
) {
  const { profile, authorization } = facts
  return (
    profile.lifecycleState === 'active' &&
    profile.sourceEpoch === input.sourceEpoch &&
    profile.processingRegion === 'global' &&
    profile.routingPolicyVersion === AI_ROUTING_POLICY.version &&
    authorization.state === 'enabled' &&
    authorization.authorizedSourceEpoch === input.sourceEpoch &&
    authorization.capabilities.includes('reply_drafting') &&
    authorization.sourcePolicyId === AI_SOURCE_CANONICALIZER_PROFILE_V1.sourcePolicyId &&
    authorization.sourceCanonicalizerDigest ===
      AI_SOURCE_CANONICALIZER_PROFILE_V1.sourceCanonicalizerDigest &&
    authorization.redactionProfileFamily === AI_REDACTION_PROFILE_VERSION &&
    runtimeCoversNotice(
      'reply_drafting',
      authorization,
      policy.runtimes,
      policy.compatibility,
    )
  )
}

function authorized(
  input: WrittenReplyIntent,
  facts: WrittenReplySnapshot,
  policy: AiRuntimePolicy,
) {
  const { observation: review, authorization, profile } = facts
  return (
    facts.access === 'granted' &&
    facts.urgentConflict === false &&
    input.actorUserId === facts.actorUserId &&
    [review, authorization, profile].every(
      (row) =>
        row.organizationId === input.organizationId &&
        row.propertyId === input.propertyId,
    ) &&
    review.reviewId === input.reviewId &&
    review.sourceEpoch === input.sourceEpoch &&
    review.sourceRevision === input.sourceRevision &&
    facts.replyInputVersion === input.replyInputVersion &&
    facts.baseReplyStateRevision === input.baseReplyStateRevision &&
    facts.voiceVersion === input.voiceVersion &&
    isDeepStrictEqual(facts.delivery, input.delivery) &&
    [facts.voiceVersions.account, facts.voiceVersions.property].every(
      (v) => Number.isSafeInteger(v) && v >= 0,
    ) &&
    /^[a-f0-9]{64}$/.test(facts.voiceVersion) &&
    validShorter(input, facts) &&
    currentAuthorization(input, facts, policy)
  )
}

function localIdentities(facts: WrittenReplySnapshot) {
  const { voice } = facts
  const values = [
    ...facts.knownIdentities,
    facts.reviewerDisplayName,
    voice.signerName.value,
    voice.signerTitle.value,
    voice.contact.value,
    voice.businessNameShort.value,
  ]
  for (const detail of facts.state.details) {
    for (const form of Object.values(detail.forms)) {
      if (typeof form === 'string') values.push(form)
      else if (form) values.push(form.name ?? null, form.title ?? null, form.team ?? null)
    }
  }
  return [...new Set(values.filter((v): v is string => !!v))]
}

/** No sentence numbers, source terms, case or prose are hashed into a request key. */
function digestIntentOptions(input: WrittenReplyIntent) {
  return digestOf('repkey-reply-intent-v3\0', {
    voiceVersion: input.voiceVersion,
    languageTag: input.languageTag,
    override: input.override ?? null,
    tone: input.tone ?? null,
    includeContact: input.includeContact ?? null,
    shorter: input.shorter ?? null,
    ...(input.delivery ? { delivery: input.delivery } : {}),
    ...(input.editor ? { editor: input.editor, preparation: input.admission } : {}),
    contract: draft.gateway,
  })
}

function replyLimits(
  input: WrittenReplyIntent,
  facts: WrittenReplySnapshot,
  start: number,
) {
  const { observation: review } = facts
  const target = parseCanonicalReplyLanguageTag(input.languageTag)
  const metadata = mapReviewLanguageMetadata(review.languageCode)
  const expiry = review.contentExpiresAtEpochMillis
  const deadline = Math.min(
    start + draft.requestMillis,
    expiry,
    facts.accessExpiresAtEpochMillis,
  )
  if (
    !target ||
    !draftingLanguage(target.tag) ||
    metadata.status !== 'supported' ||
    !Number.isSafeInteger(expiry) ||
    !Number.isSafeInteger(facts.accessExpiresAtEpochMillis) ||
    deadline - start < draft.classifier.requiredMillis
  )
    return null
  return { metadata, target, deadline, expiry }
}

export function prepareWrittenReply(
  input: WrittenReplyIntent,
  facts: WrittenReplySnapshot,
  policy: AiRuntimePolicy,
  detector: ReplyLanguageDetector,
  start: number,
) {
  const { observation: review, authorization, profile, brand } = facts
  if (
    !authorized(input, facts, policy) ||
    !authorization.authorizationLineageId ||
    review.originalStatus !== 'original_present' ||
    !review.text?.trim() ||
    !isNumberedReplyOriginal(review.text, review.sentences) ||
    matchShortPhrase(review.text)
  )
    return null
  const limits = replyLimits(input, facts, start)
  if (!limits) return null
  const { metadata, target, deadline, expiry } = limits
  const { text, rating, languageCode, reviewedAtEpochMillis } = review
  const sentences = review.sentences.map((piece) => ({ ...piece }))
  const { bytes } = encodeCanonicalAiReviewSource({
    text,
    rating,
    languageCode,
    reviewedAtEpochMillis,
  })
  const provenance = aiReviewSourceProvenance(bytes)
  bytes.fill(0)
  if (provenance.byteCount > draft.sourceBytes || reportsEmergencyInjury(sentences))
    return null
  const guest = resolveConcreteReplyLanguage({
    text,
    evaluatedLanguage: metadata.language,
    detector,
  })
  if (
    guest.status !== 'resolved' ||
    !draftingLanguage(guest.language.tag) ||
    (input.delivery?.targetKind === 'review_language' &&
      guest.language.tag !== input.languageTag)
  )
    return null
  const identities = localIdentities(facts)
  // Outside privacy mode a name after a staff job title or thanks reaches the
  // model, as it reaches the live replies; in privacy mode common given names are
  // masked too. The gateway redacts again under the same flags.
  const privacyMode = facts.voice.privacyMode?.value
  if (typeof privacyMode !== 'boolean') return null
  const nameFlags = replyInputNameFlags(privacyMode)
  const redacted = redactReplyInput({
    ...nameFlags,
    text,
    sentences,
    languageCode: guest.language.tag,
    countryCode: profile.countryCode,
    identities: [
      ...identities,
      brand.displayName,
      input.reviewId,
      input.actorUserId,
      input.propertyId,
      input.organizationId,
    ],
  })
  if (redacted.status !== 'redacted') return null
  const numbered = buildReplyScenarioPayload({
    languageCode: guest.language.tag,
    rating,
    sentences: redacted.sentences,
  })
  const request = {
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    reviewId: input.reviewId,
    actorUserId: input.actorUserId,
    expectedSourceEpoch: input.sourceEpoch,
    expectedSourceRevision: input.sourceRevision,
    tone: input.tone ?? ('professional' as const),
  }
  const identity = replyOperationIdentity(
    request,
    reviewedAtEpochMillis,
    input.baseReplyStateRevision,
  )
  const binding = replyExecutionBinding({
    input: request,
    authorization,
    authorizationLineageId: authorization.authorizationLineageId,
    operationProfile: REPLY_CLASSIFIER.profile,
    evaluatedLanguage: metadata.language.group,
    concreteReplyLanguage: target,
    reviewedAtEpochMillis,
    profile,
    brandProfile: {
      version: brand.version,
      displayNameDigest: digestAiReplyBrandDisplayName(brand.displayName),
    },
    replyDraftingEpoch: authorization.replyDraftingEpoch,
    baseReplyStateRevision: input.baseReplyStateRevision,
    stopFence: facts.stopFence,
  })
  // Read by the checks only: pests at a pest-control business may be the work.
  const pest = isPestControlCategory(facts.googlePrimaryCategory)
    ? { pestControl: true as const }
    : {}
  const intentOptionsDigest = digestIntentOptions(input)
  return {
    input,
    identity,
    provenance,
    target,
    numbered,
    deadline,
    expiry,
    // Keep the existing reply operation horizon for the whole family. A
    // writer or repair never extends it, even on a much longer source lease.
    operationExpiresAt: Math.min(expiry, start + 15 * 60_000),
    binding,
    intentDigest: replyIntentDigest(intentOptionsDigest, privacyMode),
    country: profile.countryCode,
    actionKey: digestOf('repkey-reply-action-v3\0', [
      input.organizationId,
      input.actorUserId,
      input.requestKey,
    ]),
    source: {
      kind: 'review' as const,
      text,
      sentences,
      rating,
      languageCode,
      reviewedAtEpochMillis,
      identities,
      businessName: brand.displayName,
      intentOptionsDigest,
      ...nameFlags,
      ...pest,
    },
  }
}
export type WrittenReplyContext = NonNullable<ReturnType<typeof prepareWrittenReply>>
