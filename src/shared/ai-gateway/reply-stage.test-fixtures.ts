import { AI_SOURCE_CANONICALIZER_PROFILE_V1 } from '../ai-review-source/ai-source-profile'
import { digestAiReplyBrandDisplayName } from '../reply/ai-reply-brand-profile.server'
import {
  analysisRequest,
  replyRequest,
} from './ai-gateway-transport-contract.test-fixtures'
import {
  AI_ACTIVE_RUNTIMES,
  AI_REGISTERED_REPLY_RUNTIME,
  parseAiRuntimeSelection,
  type AiRuntimePolicy,
} from '../merchant-ai-notice/ai-runtime-capability-contract'
import { MERCHANT_AI_NOTICES_IN_FORCE } from '../merchant-ai-notice-contract'
import type { ReplyStage } from '../domain/reply-drafting-v3'
import { replyInputNameFlags } from '../ai-redaction/reply-input-redaction'
import {
  replyIntentDigest,
  replyStyleDigest,
  type ReplyStageRequest,
} from './ai-gateway-transport-contract'
import type { ReplyScenarioDecision } from '../reply/reply-scenario'

/** In-process tests only. A fictitious notice decision, never a property grant. */
export const syntheticStagePolicy: AiRuntimePolicy = {
  runtimes: parseAiRuntimeSelection([AI_ACTIVE_RUNTIMES[0], AI_REGISTERED_REPLY_RUNTIME]),
  compatibility: [
    ...AI_ACTIVE_RUNTIMES[0]!.bindings,
    ...AI_REGISTERED_REPLY_RUNTIME.bindings.map((binding) => ({
      ...binding,
      noticesInForce: MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting,
    })),
  ],
}
export const moneyDecision: ReplyScenarioDecision = {
  case: 'money',
  primary: [2],
  primaryTopic: 'parking',
  secondary: [{ kind: 'praise', refs: [1], topic: null }],
  pointCoverage: 'complete',
  seriousRefs: [],
  disputeRefs: [2],
  problemRefs: [],
  praiseRefs: [1],
  uncertainty: 'clear',
  avoidSpans: [],
}
export const moneyStyle = {
  register: 'formal',
  opening: 'regret',
  detail: 'specific',
  order: 'issue_first',
  length: { min: 15, max: 40 },
  variety: true,
} as const
export const moneyOutput = {
  languageCode: 'en-Latn',
  mainPoint: [2],
  replyText:
    "We're sorry for the worry about your parking charge. We'd like to check the payment you mention.",
}

export const REPLY_TRIAL_NOW = 1_780_000_100_000
export function stageRequest(
  stage: ReplyStage = 'classify',
  text = 'The room was great. I was charged twice for parking.',
  language = 'en-Latn',
  privacyMode = false,
): ReplyStageRequest {
  const request = replyRequest(text, language)
  const { replyDraftingV2: _old, ...base } = request.binding
  const writer =
    stage === 'classify'
      ? null
      : {
          decision: structuredClone(moneyDecision),
          style: structuredClone(moneyStyle),
          variation: 1,
          ...(privacyMode ? { privacy: true as const } : {}),
        }
  const intentOptionsDigest = 'b'.repeat(64)
  const deadlineEpochMillis = REPLY_TRIAL_NOW + 70_000
  return {
    actorId: request.actorId,
    route: 'reply-suggestion',
    gatewayProfileVersion: 'reply-suggestion-gateway-v3',
    attemptNumber: 1,
    deadlineEpochMillis,
    organizationId: request.organizationId,
    propertyId: request.propertyId,
    internalSubjectId: request.internalSubjectId,
    operationId:
      stage === 'classify'
        ? request.operationId
        : stage === 'write'
          ? '10000000-0000-4000-8000-000000000022'
          : '10000000-0000-4000-8000-000000000023',
    permitId: request.permitId,
    observedContentExpiresAtEpochMillis: deadlineEpochMillis + 30_000,
    redactionCountry: 'US',
    binding: {
      ...base,
      ...AI_SOURCE_CANONICALIZER_PROFILE_V1,
      replyBrandDisplayNameDigest: digestAiReplyBrandDisplayName('Example Hotel'),
      redactionProfileVersion: 'reply-input-redaction-v1',
      operationProfileVersion:
        stage === 'classify' ? 'reply-scenario-v1' : 'reply-suggestion-v3',
      capabilityRuntimeProfileVersion: 'reply-drafting-runtime-v3',
      providerDeploymentProfileVersion: 'private-beta-global-v2',
      replyDraftingV3: {
        requestKey: '10000000-0000-4000-8000-000000000011',
        intentDigest: replyIntentDigest(intentOptionsDigest, privacyMode),
        replyInputVersion: '10000000-0000-4000-8000-000000000012',
        decisionId: '10000000-0000-4000-8000-000000000013',
        deadlineEpochMillis,
        stage,
        classifierOperationId: writer ? request.operationId : null,
        styleDigest: writer ? replyStyleDigest(writer) : null,
        repairParentOperationId:
          stage === 'repair' ? '10000000-0000-4000-8000-000000000022' : null,
        repairFaults: stage === 'repair' ? ['max_words'] : [],
      },
    },
    source: {
      kind: 'review',
      text: request.source.text!,
      sentences: request.source.sentences,
      rating: 5,
      languageCode: language,
      reviewedAtEpochMillis: request.source.reviewedAtEpochMillis,
      businessName: 'Example Hotel',
      identities: ['Jane', 'private@example.test'],
      writer,
      intentOptionsDigest,
      ...replyInputNameFlags(privacyMode),
    },
    provider: { ...analysisRequest().provider, id: 'openai' },
  }
}
