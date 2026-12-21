import { z } from 'zod/v4'
import {
  type ReplyDraftingV3Binding,
  isReplyDraftingV3Binding,
  boundReplyStage,
  replyStageProfile,
  REPLY_REPAIR_FAULTS,
  orderedReplyRepairFaults,
} from '../domain/reply-drafting-v3'

export const AI_REVIEW_ROUTE_MAX_BYTES = 65_536 as const
export const AI_INTERNAL_RESPONSE_MAX_BYTES = 65_536 as const

const SAFE_ID = /^[A-Za-z0-9._:@/-]{1,255}$/
const KEY_ID = /^[a-z][a-z0-9_-]{0,31}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const SHA256 = /^[0-9a-f]{64}$/
const RELEASE_SHA = /^[0-9a-f]{40}$/

export const aiInternalCanonicalUuidSchema = z.string().regex(UUID)
export const aiInternalSafeIdSchema = z.string().regex(SAFE_ID)
const canonicalUuid = aiInternalCanonicalUuidSchema
const safeId = aiInternalSafeIdSchema
const digest = z.string().regex(SHA256)
const nullableDigest = z.union([digest, z.null()])
const nonnegative = z.number().int().nonnegative().safe()
const positive = z.number().int().positive().safe()
const keyId = z.string().regex(KEY_ID)
const limitsSchema = z
  .object({
    sourceBytes: positive,
    providerPayloadBytes: positive,
    preparedRequestBytes: positive,
    responseBytes: positive,
    outputTokens: positive,
    costMicros: positive,
  })
  .strict()

const normalStopFenceSchema = z
  .object({
    globalControlId: canonicalUuid,
    globalGeneration: positive,
    providerControlId: canonicalUuid,
    providerGeneration: positive,
    capabilityControlId: canonicalUuid,
    capabilityGeneration: positive,
  })
  .strict()

const capabilityFenceSchema = z.discriminatedUnion('capability', [
  z
    .object({
      capability: z.literal('review_analysis'),
      reviewAnalysisEpoch: positive,
    })
    .strict(),
  z
    .object({
      capability: z.literal('reply_drafting'),
      replyDraftingEpoch: positive,
      baseReplyStateRevision: nonnegative,
    })
    .strict(),
])

const concreteLanguageSchema = z.object({ tag: safeId, templateGroup: safeId }).strict()
export const aiExecutionBindingSchema = z
  .object({
    replyDraftingV2: replyDraftingV2BindingSchema.optional(),
    replyDraftingV3: z
      .custom<ReplyDraftingV3Binding>(isReplyDraftingV3Binding)
      .optional(),
    authorizationLineageId: canonicalUuid,
    noticeVersion: safeId,
    noticeDigest: digest,
    capabilityFence: capabilityFenceSchema,
    // 0-based source epoch (drizzle/0060): a never-edited property sits at 0.
    // propertyProfileVersion and routingPolicyVersion below stay 1-based.
    sourceEpoch: nonnegative,
    evaluatedLanguage: z.union([safeId, z.null()]),
    concreteReplyLanguage: z.union([concreteLanguageSchema, z.null()]),
    languageCatalogueDigest: nullableDigest,
    replyLanguageVerifierDigest: nullableDigest,
    languageScriptConsistencyDigest: nullableDigest,
    zhOrthographyVerifierDigest: nullableDigest,
    sourceRevision: z.union([nonnegative, z.null()]),
    reviewedAtEpochMillis: z.union([nonnegative, z.null()]),
    propertyProfileVersion: positive,
    // Optional only for decoding pre-grounding operation bindings. New Reply
    // Drafting admission requires both fields in the route refinement.
    replyBrandProfileVersion: z.union([positive, z.null()]).optional(),
    replyBrandDisplayNameDigest: nullableDigest.optional(),
    routingPolicyVersion: positive,
    sourcePolicyId: safeId,
    sourceCanonicalizerDigest: digest,
    redactionProfileVersion: safeId,
    outputLeakageProfileVersion: z.union([safeId, z.null()]),
    outputLeakageProfileDigest: nullableDigest,
    replyTemplateCatalogueVersion: z.union([safeId, z.null()]),
    replyTemplateCatalogueDigest: nullableDigest,
    providerDeploymentProfileVersion: safeId,
    operationProfileVersion: safeId,
    capabilityRuntimeProfileVersion: safeId,
    aiSubjectHmacKeyVersion: z.union([keyId, z.null()]),
    stopFence: normalStopFenceSchema,
  })
  .strict()

const canaryStopFenceEntrySchema = z
  .object({
    capability: z.enum(['review_analysis', 'reply_drafting']),
    capabilityControlId: canonicalUuid,
    capabilityGeneration: positive,
  })
  .strict()
const canaryBindingSchema = z
  .object({
    canaryAuthorizationId: canonicalUuid,
    canaryAuthorizationGeneration: z.number().int().min(1).max(3),
    releaseSha: z.string().regex(RELEASE_SHA),
    canaryProfileVersion: safeId,
    safetyIdentifierProfileVersion: z.literal('synthetic-canary-safety-v1'),
    providerDeploymentProfileVersion: safeId,
    operationProfileVersion: safeId,
    stopFence: z
      .object({
        globalControlId: canonicalUuid,
        globalGeneration: positive,
        providerControlId: canonicalUuid,
        providerGeneration: positive,
        allCapabilityStopFences: z
          .tuple([
            canaryStopFenceEntrySchema.extend({
              capability: z.literal('review_analysis'),
            }),
            canaryStopFenceEntrySchema.extend({
              capability: z.literal('reply_drafting'),
            }),
          ])
          .readonly(),
      })
      .strict(),
  })
  .strict()

const descriptorBaseShape = {
  version: z.literal('ai-admission-descriptor-v1'),
  operationId: canonicalUuid,
  permitId: canonicalUuid,
  attemptNumber: z.number().int().min(1).max(4),
  sourceDigest: digest,
  preparedDigest: digest,
  sourceByteCount: nonnegative,
  preparedByteCount: nonnegative,
  providerPayloadByteCount: nonnegative,
  promptCacheShard: z.number().int().min(0).max(15),
  limits: limitsSchema,
  callerDeadlineEpochMillis: positive,
} as const
const propertyDescriptorShape = {
  ...descriptorBaseShape,
  subjectKind: z.literal('property'),
  organizationId: safeId,
  propertyId: canonicalUuid,
  internalSubjectId: safeId,
  binding: aiExecutionBindingSchema,
  canaryBinding: z.null(),
  releaseSha: z.null(),
  canaryAuthorizationId: z.null(),
  redactionProfileVersion: safeId,
  outputLeakageProfileVersion: z.union([safeId, z.null()]),
  outputLeakageProfileDigest: nullableDigest,
  replyTemplateCatalogueVersion: z.union([safeId, z.null()]),
  replyTemplateCatalogueDigest: nullableDigest,
} as const

const reviewAnalysisDescriptorSchema = z
  .object({
    ...propertyDescriptorShape,
    route: z.literal('review-analysis'),
    actorId: z.null(),
    observedContentExpiresAtEpochMillis: positive,
    redactionCountry: z.string().regex(/^[A-Z]{2}$/),
  })
  .strict()
const replySuggestionDescriptorSchema = z
  .object({
    ...propertyDescriptorShape,
    route: z.literal('reply-suggestion'),
    actorId: safeId,
    observedContentExpiresAtEpochMillis: positive,
    redactionCountry: z.string().regex(/^[A-Z]{2}$/),
  })
  .strict()
const canaryDescriptorSchema = z
  .object({
    ...descriptorBaseShape,
    subjectKind: z.literal('synthetic_canary'),
    route: z.literal('synthetic-canary'),
    organizationId: z.null(),
    propertyId: z.null(),
    internalSubjectId: z.null(),
    actorId: z.null(),
    binding: z.null(),
    canaryBinding: canaryBindingSchema,
    releaseSha: z.string().regex(RELEASE_SHA),
    canaryAuthorizationId: canonicalUuid,
    observedContentExpiresAtEpochMillis: z.null(),
    redactionCountry: z.null(),
    redactionProfileVersion: z.null(),
    outputLeakageProfileVersion: z.null(),
    outputLeakageProfileDigest: z.null(),
    replyTemplateCatalogueVersion: z.null(),
    replyTemplateCatalogueDigest: z.null(),
  })
  .strict()

const admissionDescriptorSchema = z.discriminatedUnion('route', [
  reviewAnalysisDescriptorSchema,
  replySuggestionDescriptorSchema,
  canaryDescriptorSchema,
])

type PropertyDescriptor = Exclude<
  z.infer<typeof admissionDescriptorSchema>,
  { route: 'synthetic-canary' }
>

function validateReplyDescriptorProfiles(
  value: PropertyDescriptor,
  context: z.RefinementCtx,
): void {
  if (value.route === 'reply-suggestion') {
    if (
      value.binding.concreteReplyLanguage === null ||
      value.binding.replyBrandProfileVersion == null ||
      value.binding.replyBrandDisplayNameDigest == null ||
      value.outputLeakageProfileVersion === null ||
      value.outputLeakageProfileDigest === null ||
      value.replyTemplateCatalogueVersion === null ||
      value.replyTemplateCatalogueDigest === null
    ) {
      context.addIssue({
        code: 'custom',
        message: 'reply descriptor requires output profiles',
      })
    }
  } else if (
    value.binding.concreteReplyLanguage !== null ||
    value.binding.replyBrandProfileVersion != null ||
    value.binding.replyBrandDisplayNameDigest != null ||
    value.outputLeakageProfileVersion !== null ||
    value.outputLeakageProfileDigest !== null ||
    value.replyTemplateCatalogueVersion !== null ||
    value.replyTemplateCatalogueDigest !== null
  ) {
    context.addIssue({
      code: 'custom',
      message: 'non-reply descriptor forbids reply output profiles',
    })
  }
}

function validatePropertyDescriptor(
  value: PropertyDescriptor,
  context: z.RefinementCtx,
): void {
  if (
    value.binding.replyDraftingV3 ||
    replyStageProfile(value.binding.operationProfileVersion)
  ) {
    if (
      value.route !== 'reply-suggestion' ||
      !boundReplyStage(value.binding) ||
      value.callerDeadlineEpochMillis !==
        value.binding.replyDraftingV3.deadlineEpochMillis ||
      value.callerDeadlineEpochMillis > value.observedContentExpiresAtEpochMillis
    ) {
      context.addIssue({ code: 'custom', message: 'invalid stage or deadline' })
    }
  }
  const profileFields = [
    'redactionProfileVersion',
    'outputLeakageProfileVersion',
    'outputLeakageProfileDigest',
    'replyTemplateCatalogueVersion',
    'replyTemplateCatalogueDigest',
  ] as const
  if (profileFields.some((field) => value[field] !== value.binding[field])) {
    context.addIssue({
      code: 'custom',
      message: 'property descriptor profile binding is inconsistent',
    })
  }
  const capabilities = {
    'review-analysis': 'review_analysis',
    'reply-suggestion': 'reply_drafting',
  } as const
  if (capabilities[value.route] !== value.binding.capabilityFence.capability) {
    context.addIssue({
      code: 'custom',
      message: 'descriptor route and capability are inconsistent',
    })
  }
  validateReplyDescriptorProfiles(value, context)
}

export const aiAdmissionDescriptorSchema = admissionDescriptorSchema.superRefine(
  (value, context) => {
    if (
      value.sourceByteCount > value.limits.sourceBytes ||
      value.providerPayloadByteCount > value.limits.providerPayloadBytes ||
      value.preparedByteCount > value.limits.preparedRequestBytes
    ) {
      context.addIssue({
        code: 'custom',
        message: 'descriptor byte count exceeds its limit',
      })
    }
    if (value.route === 'synthetic-canary') {
      if (
        value.releaseSha !== value.canaryBinding.releaseSha ||
        value.canaryAuthorizationId !== value.canaryBinding.canaryAuthorizationId ||
        value.promptCacheShard !== 0
      ) {
        context.addIssue({
          code: 'custom',
          message: 'canary descriptor binding is inconsistent',
        })
      }
    } else {
      validatePropertyDescriptor(value, context)
    }
  },
)

export type AiExecutionBindingV1 = z.infer<typeof aiExecutionBindingSchema>
export type AiCanaryExecutionBindingV1 = z.infer<typeof canaryBindingSchema>
export type AiAdmissionLimitsV1 = z.infer<typeof limitsSchema>
export type AiAdmissionDescriptorV1 = z.infer<typeof aiAdmissionDescriptorSchema>

const AI_GATEWAY_REPORTED_DISPOSITIONS = [
  'success',
  'no_dispatch',
  'provider_refused',
  'output_invalid',
  // A truncated answer is a successful, fully-billed provider call that
  // returned nothing usable. Folding it into `output_invalid` made it
  // indistinguishable from a malformed answer, and that is what hid a global
  // reasoning-effort fault: every route spent its whole output budget on
  // reasoning and returned an empty body, while the operator saw four words.
  'output_truncated',
  'rate_limited',
  // The provider's 429 for an account out of credit, which no retry in seconds
  // can help; read as `rate_limited`, it went unnamed for 40 hours (2026-10-24).
  'quota_exhausted',
  'provider_unavailable',
  'caller_aborted',
  'deadline_exceeded',
  'transport_ambiguous',
] as const
/** What the gateway reports, plus the two outcomes only admission decides. */
type AiProviderDisposition =
  | (typeof AI_GATEWAY_REPORTED_DISPOSITIONS)[number]
  | 'source_stale'
  | 'policy_denied'
type SettlementUsage = Pick<
  AiSettlementRequestV1,
  | 'disposition'
  | 'reportedDisposition'
  | 'usageKnown'
  | 'providerRetryable'
  | 'inputTokens'
  | 'cachedInputTokens'
  | 'outputTokens'
  | 'reasoningTokens'
>

function hasUsageTokens(value: SettlementUsage): boolean {
  return [
    value.inputTokens,
    value.cachedInputTokens,
    value.outputTokens,
    value.reasoningTokens,
  ].some((count) => count !== 0)
}

function hasInconsistentRetryability(value: SettlementUsage): boolean {
  const retryableDisposition =
    value.reportedDisposition === 'rate_limited' ||
    value.reportedDisposition === 'provider_unavailable'
  if (value.providerRetryable) {
    return value.disposition !== value.reportedDisposition || !retryableDisposition
  }
  return (
    value.reportedDisposition === 'rate_limited' &&
    value.disposition === value.reportedDisposition
  )
}

function hasInconsistentSettlementUsage(value: SettlementUsage): boolean {
  return (
    value.cachedInputTokens > value.inputTokens ||
    value.reasoningTokens > value.outputTokens ||
    (!value.usageKnown && hasUsageTokens(value)) ||
    (value.disposition === 'success' && !value.usageKnown) ||
    hasInconsistentRetryability(value)
  )
}

/**
 * What the settlement authority recorded for one admitted attempt. It is built
 * in this process from a settlement request the authority validated, so it is a
 * type, not a wire schema.
 */
export type AiSettlementReceiptV1 = Readonly<{
  version: 'ai-settlement-receipt-v1'
  operationId: string
  permitId: string
  attemptNumber: number
  disposition: AiProviderDisposition
  reportedDisposition: (typeof AI_GATEWAY_REPORTED_DISPOSITIONS)[number]
  providerRetryable: boolean
  usageKnown: boolean
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  reasoningTokens: number
  costMicros: number
  settledAtEpochMillis: number
  settlementState: 'settled' | 'released' | 'ambiguous'
}>

export const aiSettlementRequestSchema = z
  .object({
    operationId: canonicalUuid,
    permitId: canonicalUuid,
    attemptNumber: z.number().int().min(1).max(4),
    disposition: z.enum(AI_GATEWAY_REPORTED_DISPOSITIONS),
    reportedDisposition: z.enum(AI_GATEWAY_REPORTED_DISPOSITIONS),
    providerRetryable: z.boolean(),
    usageKnown: z.boolean(),
    inputTokens: nonnegative,
    cachedInputTokens: nonnegative,
    outputTokens: nonnegative,
    reasoningTokens: nonnegative,
    retryAfterSeconds: z.union([z.number().int().min(1).max(300), z.null()]),
    replyRepairFaults: z
      .array(z.enum(REPLY_REPAIR_FAULTS))
      .min(1)
      .max(REPLY_REPAIR_FAULTS.length)
      .refine(orderedReplyRepairFaults)
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      hasInconsistentSettlementUsage(value) ||
      (value.replyRepairFaults !== undefined &&
        (value.disposition !== 'output_invalid' ||
          value.reportedDisposition !== 'success' ||
          !value.usageKnown ||
          value.providerRetryable)) ||
      (value.disposition === 'no_dispatch' &&
        (value.usageKnown ||
          hasUsageTokens(value) ||
          value.retryAfterSeconds !== null)) ||
      (value.retryAfterSeconds !== null && !value.providerRetryable)
    ) {
      context.addIssue({ code: 'custom', message: 'settlement usage is inconsistent' })
    }
  })
export type AiSettlementRequestV1 = z.infer<typeof aiSettlementRequestSchema>

export type AiSettlementPermit = Pick<
  AiSettlementRequestV1,
  'operationId' | 'permitId' | 'attemptNumber'
>
export type AiSettlementOutcome = Omit<
  AiSettlementRequestV1,
  'operationId' | 'permitId' | 'attemptNumber'
>

import { replyDraftingV2BindingSchema } from '../reply/reply-drafting-v2-binding'
