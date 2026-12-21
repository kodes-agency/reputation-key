import {
  boundReplyPrivacy,
  type ReplyStageRequest,
  type ReplyStagePayload,
} from '../ai-gateway/ai-gateway-transport-contract'
import { canonicalizeRfc8785 } from '../json/canonical-json'
import {
  REPLY_DRAFTING_V3,
  replyStageFits,
  type ReplyRepairFault,
} from '../domain/reply-drafting-v3'
import { AI_SOURCE_CANONICALIZER_PROFILE_V1 } from '../ai-review-source/ai-source-profile'
import {
  REPLY_INPUT_REDACTION_VERSION,
  isNumberedReplyOriginal,
  redactReplyInput,
  replyInputNameFlags,
  replyPayloadSafe,
} from '../ai-redaction/reply-input-redaction'
import {
  AI_REPLY_LANGUAGE_VERIFIER_PROFILE_DIGEST,
  resolveConcreteReplyLanguage,
} from '../ai-reply-language-verifier'
import { AI_LANGUAGE_SCRIPT_CONSISTENCY_PROFILE_DIGEST } from '../ai-language-script-consistency'
import type { EvaluatedReviewLanguage } from '../ai-review-language-catalogue'
import { OPENAI_PRICE_CATALOGUE_V2 } from '../ai-provider-profile/ai-openai-provider-profile'
import { OPENAI_PROVIDER_ATTESTATION_V1 } from '../ai-provider-profile/ai-openai-provider-attestation'
import { providerRequestProfileOf } from '../ai-provider-profile/ai-provider-attestations'
import { buildClosedOpenAiRequest } from '../ai-provider-profile/ai-openai-request-contract'
import { replyScenarioDecisionSchema } from '../reply/reply-scenario'
import {
  buildReplyScenarioPayload,
  buildReplyClassifierPayload,
  checkedReplyDecision,
} from '../reply/reply-scenario-request'
import { draftingLanguage, replyDraftingV3OutputSchema } from '../reply/reply-drafting-v3'
import {
  buildReplyWriterPayload,
  replyWriterDeveloperMessage,
} from '../reply/reply-drafting-v3-request'
import { judgeReplyWriter } from '../reply/reply-drafting-v3-acceptance'
import { REPLY_CLASSIFIER, REPLY_WRITER } from '../reply/reply-scenario-profile'
import {
  AI_REPLY_OUTPUT_LEAKAGE_PROFILE_VERSION,
  AI_REPLY_OUTPUT_LEAKAGE_PROFILE_DIGEST,
} from '../reply/ai-reply-output-leakage'
import {
  AI_REPLY_TEMPLATE_CATALOGUE_VERSION,
  AI_REPLY_TEMPLATE_CATALOGUE_DIGEST,
} from '../reply/ai-reply-template-catalogue'
import { digestAiReplyBrandDisplayName } from '../reply/ai-reply-brand-profile.server'
import {
  GatewayPreparationError,
  type PreparedGatewayRouteExecution,
  type AcceptedGatewayResult,
} from './contracts'
import { computePromptCacheShard } from './prepared-invocation'
import { derivePropertySafetyIdentifier } from './safety-identifier'
import type {
  AiProviderPreparation,
  PrepareProviderInvocationInput,
} from './provider-contracts'
import type { RoutePreparationProfile } from './route-preparer'

import { acceptedWriter, type ReplySigning } from './reply-writer-proof'

type Dependencies = ReplySigning &
  Readonly<{
    provider: AiProviderPreparation
    profile: RoutePreparationProfile
    evaluated: EvaluatedReviewLanguage
    sourceBytes: Uint8Array
    safetyIdentifierKey: Uint8Array
    createDescriptor: PrepareProviderInvocationInput['createDescriptor']
  }>

function matchesReplyProfiles({ binding, source }: ReplyStageRequest) {
  return (
    binding.sourceCanonicalizerDigest ===
      AI_SOURCE_CANONICALIZER_PROFILE_V1.sourceCanonicalizerDigest &&
    binding.sourcePolicyId === AI_SOURCE_CANONICALIZER_PROFILE_V1.sourcePolicyId &&
    binding.redactionProfileVersion === REPLY_INPUT_REDACTION_VERSION &&
    binding.replyBrandDisplayNameDigest ===
      digestAiReplyBrandDisplayName(source.businessName) &&
    binding.replyLanguageVerifierDigest === AI_REPLY_LANGUAGE_VERIFIER_PROFILE_DIGEST &&
    binding.languageScriptConsistencyDigest ===
      AI_LANGUAGE_SCRIPT_CONSISTENCY_PROFILE_DIGEST &&
    binding.outputLeakageProfileVersion === AI_REPLY_OUTPUT_LEAKAGE_PROFILE_VERSION &&
    binding.outputLeakageProfileDigest === AI_REPLY_OUTPUT_LEAKAGE_PROFILE_DIGEST &&
    binding.replyTemplateCatalogueVersion === AI_REPLY_TEMPLATE_CATALOGUE_VERSION &&
    binding.replyTemplateCatalogueDigest === AI_REPLY_TEMPLATE_CATALOGUE_DIGEST
  )
}

/** The source is re-established for each stage, including the repair. */
function checkStage(request: ReplyStageRequest, deps: Dependencies) {
  const { binding, source, deadlineEpochMillis } = request
  const { profile, provider } = deps
  const metadata = binding.replyDraftingV3!
  const classifier = metadata.stage === 'classify'
  const registration = classifier ? REPLY_CLASSIFIER : REPLY_WRITER
  const stage = classifier ? REPLY_DRAFTING_V3.classifier : REPLY_DRAFTING_V3.writer
  const target = binding.concreteReplyLanguage
  if (!target || !draftingLanguage(target.tag))
    throw new GatewayPreparationError('language_not_supported')
  if (
    profile !== registration.profile ||
    provider.providerId !== 'openai' ||
    canonicalizeRfc8785(provider.requestProfile) !==
      canonicalizeRfc8785(providerRequestProfileOf(OPENAI_PROVIDER_ATTESTATION_V1)) ||
    canonicalizeRfc8785(provider.pricing) !==
      canonicalizeRfc8785(OPENAI_PRICE_CATALOGUE_V2) ||
    !matchesReplyProfiles(request)
  )
    throw new GatewayPreparationError('policy_unavailable')
  if (
    !replyStageFits(
      stage.operation,
      deps.now(),
      deadlineEpochMillis,
      request.observedContentExpiresAtEpochMillis,
      deadlineEpochMillis,
    ) ||
    deps.sourceBytes.byteLength > profile.sourceByteLimit
  )
    throw new GatewayPreparationError('invalid_request')
  const identities = [
    ...source.identities,
    source.businessName,
    request.internalSubjectId,
    request.actorId,
    request.propertyId,
    request.organizationId,
  ]
  // Use only the original. The output language may be a different approved language.
  if (!isNumberedReplyOriginal(source.text, source.sentences))
    throw new GatewayPreparationError('invalid_request')
  const guest = resolveConcreteReplyLanguage({
    text: source.text,
    evaluatedLanguage: deps.evaluated,
    detector: deps.replyLanguageDetector,
  })
  if (guest.status !== 'resolved' || !draftingLanguage(guest.language.tag))
    throw new GatewayPreparationError('language_not_supported')
  const languageCode = guest.language.tag
  const privacyMode = boundReplyPrivacy(request)
  if (privacyMode === null) throw new GatewayPreparationError('invalid_request')
  const redacted = redactReplyInput({
    text: source.text,
    sentences: source.sentences,
    countryCode: request.redactionCountry,
    languageCode,
    identities,
    ...replyInputNameFlags(privacyMode),
  })
  if (redacted.status !== 'redacted')
    throw new GatewayPreparationError('redaction_blocked')
  const payload = buildReplyScenarioPayload({
    languageCode,
    rating: source.rating,
    sentences: redacted.sentences,
  })
  return { stage, metadata, identities, source: payload, languageCode: target.tag }
}

function settledResult(result: ReplyStagePayload): AcceptedGatewayResult {
  return {
    buildResponse: (settlementReceipt) => ({
      route: 'reply-suggestion',
      status: 'success',
      result,
      settlementReceipt,
    }),
  }
}

/** Compare the complete, serialised request with the registered closed shape before seeking a permit.
 * The connector verifies these same bytes again immediately before sending. */
export function prepareReplyStage(
  request: ReplyStageRequest,
  deps: Dependencies,
): PreparedGatewayRouteExecution {
  const { stage, metadata, source, languageCode, identities } = checkStage(request, deps)
  const { profile, provider } = deps
  const writer = request.source.writer
  const pestControl = request.source.pestControl === true
  const pest = pestControl ? ({ pestControl: true } as const) : {}
  const writing = writer
    ? buildReplyWriterPayload({
        ...writer,
        ...pest,
        source,
        languageCode,
        ...(metadata.stage === 'repair' ? { faults: metadata.repairFaults } : {}),
      })
    : null
  const providerPayload = writing ?? buildReplyClassifierPayload(source)
  const developerPrompt = writing
    ? replyWriterDeveloperMessage(
        writing.decision.case,
        languageCode,
        writing.style,
        writing.variation,
        writing.privacy === true,
      )
    : profile.developerPrompt
  const outputSchema = writer ? replyDraftingV3OutputSchema : replyScenarioDecisionSchema
  const logical = {
    route: request.route,
    operationId: request.operationId,
    promptVersion: stage.prompt,
    developerPrompt,
    outputSchemaName: stage.schema,
    outputSchema,
    untrustedData: canonicalizeRfc8785(providerPayload),
    maxOutputTokens: profile.maxOutputTokens,
    reasoningEffort: profile.reasoningEffort,
    safetyIdentifier: derivePropertySafetyIdentifier({
      kind: 'interactive',
      organizationId: request.organizationId,
      propertyId: request.propertyId,
      actorId: request.actorId,
      key: deps.safetyIdentifierKey,
    }),
  }
  const expected = canonicalizeRfc8785(
    buildClosedOpenAiRequest({
      ...logical,
      developerMessage: developerPrompt,
      promptCacheShard: computePromptCacheShard(logical),
      format: {
        type: 'json_schema',
        name: stage.schema,
        strict: true,
        schema: profile.outputSchema,
      },
    }),
  )
  const invocation = provider.prepare({
    logical,
    sourceBytes: deps.sourceBytes,
    providerPayload,
    createDescriptor: deps.createDescriptor,
  })
  try {
    const serialized = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      invocation.canonicalProviderBytes,
    )
    if (expected !== serialized || !replyPayloadSafe(serialized, identities))
      throw new GatewayPreparationError('redaction_blocked')
  } catch {
    invocation.canonicalProviderBytes.fill(0)
    throw new GatewayPreparationError('redaction_blocked')
  }
  let issues: readonly ReplyRepairFault[] = []
  let styleOnly = false
  return {
    providerId: 'openai',
    invocation,
    outputSchema,
    repairIssues: () => issues,
    writerStyleFailure: () => styleOnly,
    acceptProviderResult(output) {
      issues = []
      styleOnly = false
      if (metadata.stage === 'classify') {
        const checked = checkedReplyDecision(source, output, undefined, pestControl)
        return checked
          ? settledResult({ stage: 'classify', decision: checked.decision })
          : null
      }
      if (!writer) return null
      const result = judgeReplyWriter({
        ...writer,
        ...pest,
        output,
        source,
        stage: metadata.stage,
        languageCode,
        identities,
        countryCode: request.redactionCountry,
        detector: deps.replyLanguageDetector,
      })
      if (result.status === 'style') {
        // Phase C: only the first writer may ask for its one repair.
        if (metadata.stage === 'write') issues = result.faults
        styleOnly = true
        return null
      }
      if (result.status !== 'accepted') return null
      return request.source.assembly
        ? acceptedWriter(request, source, result.body, deps)
        : settledResult({ stage: metadata.stage, body: result.body })
    },
  }
}
