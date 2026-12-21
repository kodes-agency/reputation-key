import {
  boundReplyStage,
  REPLY_DRAFTING_V3,
  type ReplyRepairFault,
} from '../domain/reply-drafting-v3'
import { replyBodyStyleSchema, draftingLanguage } from '../reply/reply-drafting-v3'
import {
  replyScenarioDecisionSchema,
  WRITTEN_SCENARIOS,
  type ReplyScenarioDecision,
} from '../reply/reply-scenario'
import { digestOf } from '../ai-operation/ai-digest'
import { REPLY_DRAFTING_V2_VERSIONS } from '#/shared/reply/schema'
import type { ReplyBodyIssueCode } from '../domain/reply-body-lint-policy'
import type { ReplyDraftingV2Output } from '#/shared/reply/schema'
import { replyDraftingV2FrameSchema } from '../reply/reply-drafting-v2-frame'
import { z } from 'zod/v4'
import {
  aiExecutionBindingSchema,
  aiInternalCanonicalUuidSchema,
  aiInternalSafeIdSchema,
  type AiExecutionBindingV1,
  type AiSettlementReceiptV1,
} from './ai-internal-transport-contract'
import { parseCanonicalReplyLanguageTag } from '../ai-review-language-catalogue'
import {
  runtimeBindingFor,
  isServedAiExecution,
  ACTIVE_AI_RUNTIME_POLICY,
  type AiRuntimePolicy,
} from '../merchant-ai-notice/ai-runtime-capability-contract'
import { AI_PROVIDER_IDS } from '../ai-provider-profile/ai-provider-ids'
import { MAX_AI_REVIEW_SENTENCES_V1 } from '../ai-review-source/ai-review-source-contract'
import {
  reviewSentencesAreNumberedFromOne,
  type ReviewAnalysisV3GatewayResult,
  reviewSentencesMatchText,
  isCatalogueReviewPropertyContext,
} from '../analysis/review-analysis-v3-request'
import { reviewPropertyContextSchema } from '../analysis/review-vocabulary-hints'

const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u

const canonicalUuid = aiInternalCanonicalUuidSchema
const nonnegativeSafeInteger = z.number().int().nonnegative().safe()
const positiveSafeInteger = z.number().int().positive().safe()
const internalSubjectId = aiInternalSafeIdSchema

function hasOnlyAllowedUnicodeScalars(value: string): boolean {
  if (!value.isWellFormed()) return false
  for (const scalar of value) {
    const codePoint = scalar.codePointAt(0)!
    if ((codePoint >= 0xfdd0 && codePoint <= 0xfdef) || (codePoint & 0xffff) >= 0xfffe) {
      return false
    }
  }
  return true
}

const actorIdSchema = aiInternalSafeIdSchema
const nullableLanguageCode = z.union([
  z
    .string()
    .refine(
      (value) =>
        hasOnlyAllowedUnicodeScalars(value) &&
        [...value].length <= 64 &&
        !CONTROL_OR_FORMAT.test(value),
    ),
  z.null(),
])
const reviewText = z.union([
  z
    .string()
    .refine((value) => hasOnlyAllowedUnicodeScalars(value) && !value.includes('\0')),
  z.null(),
])
const reviewRating = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
])

const reviewSourceSchema = z
  .object({
    kind: z.literal('review'),
    text: reviewText,
    rating: reviewRating,
    languageCode: nullableLanguageCode,
    reviewedAtEpochMillis: nonnegativeSafeInteger,
  })
  .strict()

// The numbered sentences of a review-analysis v3 request (contract section 6.1):
// the canonical text cut by `review-sentences-v1` over the raw text, so a number
// the provider cites is the sentence the live display resolves. A sentence may be
// empty (it held only control characters) but keeps its number.
const reviewSentenceSchema = z
  .object({
    number: z.number().int().min(1).max(MAX_AI_REVIEW_SENTENCES_V1),
    text: z
      .string()
      .refine((value) => hasOnlyAllowedUnicodeScalars(value) && !value.includes('\0')),
  })
  .strict()

// The provider an operation was claimed under (contract section 7.1): the identity
// its row records, so the gateway can refuse an operation when the provider in
// force is another. Review-analysis v3 only.
const providerSelectionSchema = z
  .object({
    id: z.enum(AI_PROVIDER_IDS),
    model: z.string().min(1).max(100),
    requestProfileVersion: z.string().min(1).max(100),
    requestProfileDigest: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict()

const reviewAnalysisSourceSchema = reviewSourceSchema.extend({
  sentences: z.array(reviewSentenceSchema).max(MAX_AI_REVIEW_SENTENCES_V1),
})

const replyBrandProfileSchema = z
  .object({
    displayName: z
      .string()
      .min(1)
      .max(120)
      .refine(
        (value) =>
          value === value.trim() &&
          value.normalize('NFKC') === value &&
          !CONTROL_OR_FORMAT.test(value),
      ),
  })
  .strict()

const commonShape = {
  operationId: canonicalUuid,
  permitId: canonicalUuid,
  attemptNumber: z.number().int().min(1).max(4),
  organizationId: aiInternalSafeIdSchema,
  propertyId: canonicalUuid,
  internalSubjectId,
  binding: aiExecutionBindingSchema,
  deadlineEpochMillis: positiveSafeInteger,
} as const

const reviewAnalysisGatewayRequestSchema = z
  .object({
    ...commonShape,
    route: z.literal('review-analysis'),
    actorId: z.null(),
    redactionCountry: z.string().regex(/^[A-Z]{2}$/),
    observedContentExpiresAtEpochMillis: positiveSafeInteger,
    source: reviewAnalysisSourceSchema,
    // Review-analysis v3 only: the hints the provider is steered with, and the
    // provider the operation was claimed under.
    propertyContext: reviewPropertyContextSchema,
    provider: providerSelectionSchema,
  })
  .strict()

const replySuggestionGatewayRequestSchema = z
  .object({
    ...commonShape,
    route: z.literal('reply-suggestion'),
    actorId: actorIdSchema,
    redactionCountry: z.string().regex(/^[A-Z]{2}$/),
    observedContentExpiresAtEpochMillis: positiveSafeInteger,
    replyProfileVersion: z.literal(REPLY_DRAFTING_V2_VERSIONS.profile),
    brandProfile: replyBrandProfileSchema,
    replyV2Frame: replyDraftingV2FrameSchema,
    tone: z.enum(['professional', 'friendly', 'casual']),
    source: reviewAnalysisSourceSchema,
  })
  .strict()

/**
 * A review-analysis request carries numbered sentences, a property context and the
 * provider it was claimed under, and the sentences must describe the text it carries.
 */
function reviewEvidenceIssue(
  request: Readonly<{
    source: z.infer<typeof reviewAnalysisSourceSchema>
    propertyContext: z.infer<typeof reviewPropertyContextSchema>
  }>,
): string | null {
  const { sentences, text } = request.source
  if (text === null) return 'analysis v3 route requires the review text'
  if (
    !reviewSentencesAreNumberedFromOne(sentences) ||
    !reviewSentencesMatchText(text, sentences)
  ) {
    return 'analysis v3 sentences are not the review text, numbered from one'
  }
  return isCatalogueReviewPropertyContext(request.propertyContext)
    ? null
    : 'analysis v3 property context is not the catalogue hint set for its category'
}

type GatewayRouteValue =
  | z.infer<typeof reviewAnalysisGatewayRequestSchema>
  | z.infer<typeof replySuggestionGatewayRequestSchema>

/** A review-analysis request must carry the evidence its operation profile asks for. */
function addReviewEvidenceIssue(
  value: GatewayRouteValue,
  context: z.RefinementCtx,
): void {
  if (value.route !== 'review-analysis') return
  const evidenceIssue = reviewEvidenceIssue(value)
  if (evidenceIssue !== null) context.addIssue({ code: 'custom', message: evidenceIssue })
}

function addReplyV2Issue(
  value: z.infer<typeof replySuggestionGatewayRequestSchema>,
  context: z.RefinementCtx,
): void {
  if (!value.binding.replyDraftingV2) {
    context.addIssue({
      code: 'custom',
      message: 'V2 requires numbered source, options and frame',
    })
    return
  }
  if (
    value.replyV2Frame.voiceDigest !== value.binding.replyDraftingV2.voiceDigest ||
    !reviewSentencesAreNumberedFromOne(value.source.sentences) ||
    !reviewSentencesMatchText(value.source.text ?? '', value.source.sentences)
  )
    context.addIssue({ code: 'custom', message: 'V2 request binding mismatch' })
}

const aiGatewayRouteRequestSchema = z
  .discriminatedUnion('route', [
    reviewAnalysisGatewayRequestSchema,
    replySuggestionGatewayRequestSchema,
  ])
  // fallow-ignore-next-line complexity -- complexity unchanged from main; the finding moved with earlier code (ADR 0074 refactor)
  .superRefine((value, context) => {
    const capability = value.binding.capabilityFence.capability
    const entry = runtimeBindingFor(capability)
    if (
      !entry ||
      value.binding.replyDraftingV3 !== undefined ||
      entry.sourceRoute !== value.route ||
      capability !== entry.capability ||
      value.binding.capabilityRuntimeProfileVersion !== entry.runtimeProfileVersion ||
      value.binding.operationProfileVersion !== entry.operationProfileVersion ||
      value.binding.providerDeploymentProfileVersion !==
        entry.providerDeploymentProfileVersion ||
      !isServedAiExecution(value.binding)
    ) {
      context.addIssue({ code: 'custom', message: 'route binding is cross-wired' })
    }
    if (
      value.binding.sourceRevision === null ||
      value.binding.reviewedAtEpochMillis === null ||
      value.binding.reviewedAtEpochMillis !== value.source.reviewedAtEpochMillis
    ) {
      context.addIssue({
        code: 'custom',
        message: 'review route source binding is inconsistent',
      })
    }
    addReviewEvidenceIssue(value, context)
    if (value.route === 'reply-suggestion') {
      addReplyV2Issue(value, context)
      const language = value.binding.concreteReplyLanguage
      if (
        language === null ||
        value.binding.replyBrandProfileVersion === null ||
        value.binding.replyBrandProfileVersion === undefined ||
        value.binding.replyBrandDisplayNameDigest === null ||
        value.binding.replyBrandDisplayNameDigest === undefined ||
        value.binding.outputLeakageProfileVersion === null ||
        value.binding.outputLeakageProfileDigest === null ||
        value.binding.replyTemplateCatalogueVersion === null ||
        value.binding.replyTemplateCatalogueDigest === null
      ) {
        context.addIssue({
          code: 'custom',
          message: 'reply route output binding is incomplete',
        })
      } else {
        const mapped = parseCanonicalReplyLanguageTag(language.tag)
        if (mapped === null || mapped.templateGroup !== language.templateGroup) {
          context.addIssue({
            code: 'custom',
            message: 'reply language tag and template group are cross-wired',
          })
        }
      }
    } else if (
      value.binding.concreteReplyLanguage !== null ||
      value.binding.replyBrandProfileVersion != null ||
      value.binding.replyBrandDisplayNameDigest != null ||
      value.binding.outputLeakageProfileVersion !== null ||
      value.binding.outputLeakageProfileDigest !== null ||
      value.binding.replyTemplateCatalogueVersion !== null ||
      value.binding.replyTemplateCatalogueDigest !== null
    ) {
      context.addIssue({
        code: 'custom',
        message: 'analysis route forbids reply output binding',
      })
    }
  })

// All transient writer inputs live inside the sensitive lease's scrubbed root.
const writerInstructions = z.strictObject({
  decision: replyScenarioDecisionSchema,
  override: z.enum(WRITTEN_SCENARIOS).optional(),
  style: replyBodyStyleSchema,
  variation: z.int().min(0).max(2),
  privacy: z.literal(true).optional(),
})
type WriterInstructions = z.infer<typeof writerInstructions>

/** Commit the resolved property setting before classification. The ledger
 * stores the combined digest and the gateway can check it without editor options. */
export function replyIntentDigest(
  intentOptionsDigest: string,
  privacyMode: boolean,
): string {
  return digestOf('repkey-reply-intent-privacy-v3\0', {
    intentOptionsDigest,
    privacyMode,
  })
}

/** Fixed choices only. Never hash guest evidence, source offsets or a rejected answer into identity. */
export function replyStyleDigest({
  style,
  variation,
  override,
  privacy,
}: Omit<WriterInstructions, 'decision'>): string {
  return digestOf('repkey-reply-style-v3\0', {
    style,
    variation,
    override: override ?? null,
    // Only a privacy-mode request adds the key, so other digests stay unchanged.
    ...(privacy ? { privacy } : {}),
  })
}

import { replyWriterAssemblySchema } from '../reply/reply-drafting-v3-binding'

const replyStageSchema = z.strictObject({
  ...commonShape,
  attemptNumber: z.literal(1),
  route: z.literal('reply-suggestion'),
  actorId: actorIdSchema,
  gatewayProfileVersion: z.literal(REPLY_DRAFTING_V3.gateway),
  observedContentExpiresAtEpochMillis: positiveSafeInteger,
  redactionCountry: z.string().regex(/^[A-Z]{2}$/),
  provider: providerSelectionSchema.extend({ id: z.literal('openai') }),
  source: reviewSourceSchema.extend({
    text: z
      .string()
      .refine(
        (value) =>
          hasOnlyAllowedUnicodeScalars(value) &&
          !value.includes('\0') &&
          value.trim().length > 0,
      ),
    sentences: z.array(reviewSentenceSchema).min(1).max(MAX_AI_REVIEW_SENTENCES_V1),
    businessName: replyBrandProfileSchema.shape.displayName,
    identities: z
      .array(z.string().max(2048).refine(hasOnlyAllowedUnicodeScalars))
      .max(512),
    writer: writerInstructions.nullable(),
    assembly: replyWriterAssemblySchema.optional(),
    /** The business removes pests. Present only when true, read by the checks only. */
    pestControl: z.literal(true).optional(),
    /** Local only. Verify the name rule against the claimed intent at every stage. */
    intentOptionsDigest: z.string().regex(/^[0-9a-f]{64}$/),
    /** Outside privacy mode, keep names introduced by a staff job title or thanks. */
    keepStaffNames: z.literal(true).optional(),
    /** Privacy mode: the reply-input redaction masks common given names wherever they stand. */
    maskGivenNames: z.literal(true).optional(),
  }),
})
export type ReplyStageRequest = z.infer<typeof replyStageSchema>

/**
 * The producer binds the property's resolved setting into the intent recorded
 * with the operation. Here we can check consistency, even before a writer exists.
 */
export function boundReplyPrivacy({
  binding,
  source,
}: ReplyStageRequest): boolean | null {
  const privacyMode = source.maskGivenNames === true
  if (
    privacyMode === (source.keepStaffNames === true) ||
    (source.writer && (source.writer.privacy === true) !== privacyMode) ||
    (source.assembly && source.assembly.privacyMode !== privacyMode) ||
    binding.replyDraftingV3?.intentDigest !==
      replyIntentDigest(source.intentOptionsDigest, privacyMode)
  )
    return null
  return privacyMode
}

export function isReplyStageRequest(
  request: AiGatewayRequest,
): request is ReplyStageRequest {
  return 'gatewayProfileVersion' in request
}

function validReplySource({ binding, source }: ReplyStageRequest) {
  const language = binding.concreteReplyLanguage
  return (
    reviewSentencesAreNumberedFromOne(source.sentences) &&
    reviewSentencesMatchText(source.text, source.sentences) &&
    binding.sourceRevision !== null &&
    source.reviewedAtEpochMillis === binding.reviewedAtEpochMillis &&
    binding.replyBrandProfileVersion != null &&
    binding.replyBrandDisplayNameDigest != null &&
    !!language &&
    draftingLanguage(language.tag) === language.templateGroup &&
    !!binding.outputLeakageProfileVersion &&
    !!binding.outputLeakageProfileDigest &&
    !!binding.replyTemplateCatalogueVersion &&
    !!binding.replyTemplateCatalogueDigest
  )
}

function validReplyStage(request: ReplyStageRequest, policy: AiRuntimePolicy): boolean {
  const { binding, source, deadlineEpochMillis, operationId } = request
  if (
    !boundReplyStage(binding) ||
    boundReplyPrivacy(request) === null ||
    binding.capabilityFence.capability !== 'reply_drafting' ||
    !isServedAiExecution(binding, policy) ||
    !validReplySource(request) ||
    deadlineEpochMillis > request.observedContentExpiresAtEpochMillis
  )
    return false
  const stage = binding.replyDraftingV3
  return (
    stage.deadlineEpochMillis === deadlineEpochMillis &&
    operationId !== stage.classifierOperationId &&
    operationId !== stage.repairParentOperationId &&
    (source.writer === null
      ? stage.stage === 'classify' && !source.assembly
      : stage.stage !== 'classify' &&
        (!source.assembly ||
          (source.assembly.frame.indices.opening === source.writer.variation &&
            source.assembly.frame.override === (source.writer.override ?? null))) &&
        stage.styleDigest === replyStyleDigest(source.writer))
  )
}

/** The policy is a trusted dependency. It is not a request field. Avoid exposing a Zod error with source data. */
export function parseAiGatewayRequest(
  value: unknown,
  policy: AiRuntimePolicy = ACTIVE_AI_RUNTIME_POLICY,
): AiGatewayRequest {
  if (value && typeof value === 'object' && 'gatewayProfileVersion' in value) {
    const stage = replyStageSchema.safeParse(value)
    if (stage.success && validReplyStage(stage.data, policy)) return stage.data
  } else {
    const legacy = aiGatewayRouteRequestSchema.safeParse(value)
    if (legacy.success && isServedAiExecution(legacy.data.binding, policy))
      return legacy.data
  }
  throw new TypeError('Invalid AI gateway request or runtime')
}

export type AiGatewayRequest = AiGatewayRouteRequestV1 | ReplyStageRequest
export type AiGatewayRouteRequestV1 = z.infer<typeof aiGatewayRouteRequestSchema>
export type ReviewAnalysisGatewayRequestV1 = z.infer<
  typeof reviewAnalysisGatewayRequestSchema
>
export type ReplySuggestionGatewayRequestV1 = z.infer<
  typeof replySuggestionGatewayRequestSchema
>
export type ReviewAiSourcePayload = z.infer<typeof reviewSourceSchema>
export type ReviewAnalysisSourcePayload = z.infer<typeof reviewAnalysisSourceSchema>

export type AiGatewayErrorCode =
  | 'forbidden'
  | 'not_found'
  | 'source_too_large'
  | 'invalid_request'
  | 'text_unavailable'
  | 'language_not_supported'
  | 'idempotency_conflict'
  | 'operation_in_progress'
  | 'operation_ambiguous'
  | 'operation_abandoned'
  | 'completed_without_delivery'
  | 'merchant_opt_in_required'
  | 'capability_not_opted_in'
  | 'execution_suspended'
  | 'source_expired'
  | 'source_epoch_changed'
  | 'source_revision_changed'
  | 'analysis_sequence_changed'
  | 'reply_state_changed'
  | 'draft_invalidated'
  | 'property_profile_changed'
  | 'routing_policy_changed'
  | 'provider_profile_changed'
  | 'capability_epoch_changed'
  | 'redaction_blocked'
  | 'quota_exhausted'
  | 'provider_rate_limited'
  | 'provider_unavailable'
  | 'provider_refused'
  | 'output_invalid'
  | 'output_truncated'
  | 'policy_unavailable'

// The gateway builds every response in this process, from an answer its route
// already accepted and a receipt the settlement authority issued, so a response
// is a type rather than a schema parsed a second time.

type AnalysisPayload = ReviewAnalysisV3GatewayResult

type ReplyV2Payload = Readonly<{
  profileVersion: typeof REPLY_DRAFTING_V2_VERSIONS.profile
  concreteLanguageTag: string
  templateGroup: 'en-Latn' | 'es-Latn' | 'bg-Cyrl'
  replyText: string
  case: ReplyDraftingV2Output['case']
  mainPoint: readonly number[]
  provenanceToken: string
  expiresAtEpochMillis: number
  baseReplyStateRevision: number
}>

type GatewaySuccess<Route extends string, Payload> = Readonly<{
  route: Route
  status: 'success'
  result: Payload
  settlementReceipt: AiSettlementReceiptV1
}>
type GatewayError<Route extends string> = Readonly<{
  route: Route
  status: 'error'
  code: AiGatewayErrorCode
  retryAfterEpochMillis: number | null
}>

type ReplyGatewayError = GatewayError<'reply-suggestion'> &
  Readonly<{ rewriteIssues?: readonly ReplyBodyIssueCode[] }>

export type AnalysisResult =
  | GatewaySuccess<'review-analysis', AnalysisPayload>
  | GatewayError<'review-analysis'>
export type ReplySuggestionResult =
  | GatewaySuccess<'reply-suggestion', ReplyV2Payload>
  | ReplyGatewayError
export type AiGatewayRouteResponseV1 = AnalysisResult | ReplySuggestionResult
export type ReplyStagePayload =
  | Readonly<{ stage: 'classify'; decision: ReplyScenarioDecision }>
  | Readonly<{ stage: 'write' | 'repair'; body: string; innerProof?: string }>
/**
 * `checkedTemplateEligible` is set only by the in-process gateway, for a v3 write or
 * repair whose verified, settled, usage-known receipt records a definitive
 * non-policy failure: style faults alone, or an exhausted output budget.
 */
export type ReplyStageError = Omit<ReplyGatewayError, 'rewriteIssues'> &
  Readonly<{
    /** Only a v3 first writer's repair faults; the gateway's union type allows v2 codes. */
    rewriteIssues?: readonly (ReplyBodyIssueCode | ReplyRepairFault)[]
    checkedTemplateEligible?: true
  }>
export type ReplyStageResult =
  | GatewaySuccess<'reply-suggestion', ReplyStagePayload>
  | ReplyStageError
export type AiGatewayResponse = AiGatewayRouteResponseV1 | ReplyStageResult
export type AiGatewayFailure = GatewayError<'review-analysis'> | ReplyGatewayError

/**
 * Which process may invoke which route.
 *
 * This used to be derived from a map of SPIFFE peer identities, because the
 * caller arrived as an mTLS client certificate and `assertAiGatewayPeerRoute`
 * turned that certificate into a caller before authorizing the route. WP2.3
 * collapsed the gateway into the calling process, so there is no peer to
 * identify and no certificate to map — the caller is simply which process this
 * is. The route authorization itself did not go with it: it still runs, against
 * the served runtime catalogue, in `ai-inprocess.adapter.server.ts`.
 *
 * `AI_GATEWAY_PATHS_V1` went at the same time. It mapped each route to the URL
 * path the sidecar served it on, and nothing serves URLs any more.
 */
export type AiGatewayCaller = 'web' | 'worker'

export function parseAiGatewayRouteRequest(value: unknown): AiGatewayRouteRequestV1 {
  return aiGatewayRouteRequestSchema.parse(value)
}

export type { AiExecutionBindingV1, AiSettlementReceiptV1 }
