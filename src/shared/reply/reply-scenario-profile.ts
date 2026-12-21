import {
  defineLogicalOperationProfile,
  operationProfileForCatalogue,
  REVIEW_SOURCE_ATTESTATION,
  PROPERTY_CALENDAR_ATTESTATION,
} from '../ai-operation/ai-operation-profile'
import { AI_ROUTE_OUTPUT_JSON_SCHEMAS } from '../ai-operation/ai-route-output-schemas'
import { openAiPairingOf } from '../ai-provider-profile/ai-openai-provider-attestation'
import {
  REPLY_DRAFTING_V3 as draft,
  type ReplyStageProfile,
} from '../domain/reply-drafting-v3'
import {
  REPLY_INPUT_REDACTION_VERSION,
  REPLY_INPUT_REDACTION_DIGEST,
} from '../ai-redaction/reply-input-redaction'
import { AI_REPLY_LANGUAGE_VERIFIER_PROFILE_DIGEST } from '../ai-reply-language-verifier'
import { AI_LANGUAGE_SCRIPT_CONSISTENCY_PROFILE_DIGEST } from '../ai-language-script-consistency'
import { AI_REPLY_OUTPUT_LEAKAGE_PROFILE_DIGEST } from './ai-reply-output-leakage'
import { AI_PERSONALIZED_REPLY_PROFILE_DIGEST } from './ai-personalized-reply-contract'
import {
  REPLY_BODY_V3_LINT_DIGEST,
  REPLY_BODY_V3_LINT_VERSION,
} from './reply-body-v3-lint'
import { REPLY_SCENARIO_PROMPT } from './reply-scenario-request'
import {
  REPLY_WRITER_PROMPT,
  REPLY_WRITER_EXAMPLES_VERSION,
  REPLY_WRITER_EXAMPLES_DIGEST,
  REPLY_WRITER_PRIVACY_PROMPT_DIGEST,
} from './reply-drafting-v3-request'

/** These are synthetic trial ceilings. Neither a profile nor a pairing grants permission to use it. */
function registerStage(stage: ReplyStageProfile) {
  const writer = stage.operation === draft.writer.operation
  const logical = defineLogicalOperationProfile({
    profileVersion: stage.operation,
    command: 'reply',
    capability: 'reply_drafting',
    purpose: 'ai.generate_reply',
    sourceRoute: 'reply-suggestion',
    gatewayPath: '/v1/reply-suggestion',
    callerRole: 'web',
    capabilityRuntimeProfileVersion: draft.runtime,
    providerDeploymentProfileVersion: draft.deployment,
    outputSchemaName: stage.schema,
    outputSchema: AI_ROUTE_OUTPUT_JSON_SCHEMAS[stage.operation],
    developerPrompt: writer ? REPLY_WRITER_PROMPT : REPLY_SCENARIO_PROMPT,
    logicalArtifacts: {
      source: REVIEW_SOURCE_ATTESTATION,
      calendar: PROPERTY_CALENDAR_ATTESTATION,
      gatewayVersion: draft.gateway,
      promptVersion: stage.prompt,
      sentenceProfile: 'review-sentences-v1',
      scenarioVerifier: 'reply-scenario-verifier-v1.6',
      replyInputRedaction: REPLY_INPUT_REDACTION_VERSION,
      replyInputRedactionDigest: REPLY_INPUT_REDACTION_DIGEST,
      languageVerifier: AI_REPLY_LANGUAGE_VERIFIER_PROFILE_DIGEST,
      scriptVerifier: AI_LANGUAGE_SCRIPT_CONSISTENCY_PROFILE_DIGEST,
      minimumRemainingMillis: stage.requiredMillis,
      settlementMillis: draft.settlementMillis,
      ...(writer
        ? {
            exampleBookVersion: REPLY_WRITER_EXAMPLES_VERSION,
            exampleBookDigest: REPLY_WRITER_EXAMPLES_DIGEST,
            privacyPromptDigest: REPLY_WRITER_PRIVACY_PROMPT_DIGEST,
            dynamicDeveloperBytes: draft.dynamicDeveloperBytes,
            lintVersion: REPLY_BODY_V3_LINT_VERSION,
            lintDigest: REPLY_BODY_V3_LINT_DIGEST,
            outputLeakage: AI_REPLY_OUTPUT_LEAKAGE_PROFILE_DIGEST,
            commitments: AI_PERSONALIZED_REPLY_PROFILE_DIGEST,
          }
        : { wordBoundsBytes: draft.classifier.indexBytes }),
    },
    limits: {
      sourceByteLimit: draft.sourceBytes,
      providerPayloadByteLimit: draft.payloadBytes,
      preparedRequestByteLimit: draft.preparedBytes,
      responseByteLimit: draft.responseBytes,
      maxOutputTokens: stage.outputTokens,
      reasoningEffort: writer ? 'medium' : 'low',
      providerDeadlineMs: stage.timeoutMillis,
      requestDeadlineMs: draft.requestMillis,
      executionLeaseMs: 120_000,
    },
  })
  const pairing = openAiPairingOf(logical)
  return Object.freeze({
    logical,
    pairing,
    profile: operationProfileForCatalogue(logical, pairing),
  })
}

export const REPLY_CLASSIFIER = registerStage(draft.classifier)
export const REPLY_WRITER = registerStage(draft.writer)
