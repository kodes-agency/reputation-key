import type {
  AiExecutionBindingV1,
  AnalysisResult,
  ReplySuggestionGatewayRequestV1,
  ReplySuggestionResult,
  ReplyStageRequest,
  ReplyStageResult,
  ReviewAnalysisGatewayRequestV1,
} from '#/shared/ai-gateway/ai-gateway-transport-contract'
import type { BindPreparedCapacity } from '#/shared/ai-provider-control/contracts'

export type CommonAiSourceRequest = Readonly<{
  operationId: ReviewAnalysisGatewayRequestV1['operationId']
  permitId: ReviewAnalysisGatewayRequestV1['permitId']
  attemptNumber: ReviewAnalysisGatewayRequestV1['attemptNumber']
  organizationId: ReviewAnalysisGatewayRequestV1['organizationId']
  propertyId: ReviewAnalysisGatewayRequestV1['propertyId']
  internalSubjectId: ReviewAnalysisGatewayRequestV1['internalSubjectId']
  binding: AiExecutionBindingV1
  deadlineEpochMillis: number
}>

export type ReviewAnalysisSourceInput = ReviewAnalysisGatewayRequestV1
export type ReplySuggestionSourceInput = ReplySuggestionGatewayRequestV1

export type ReplyStageInferencePort = Readonly<{
  draftStage(
    input: ReplyStageRequest,
    signal: AbortSignal,
    progress?: import('#/shared/reply/reply-drafting-progress').ReplyDraftingProgressSink,
    bindPrepared?: BindPreparedCapacity,
  ): Promise<ReplyStageResult>
}>

export type AiInferencePort = Readonly<{
  analyzeReview(
    input: ReviewAnalysisSourceInput,
    signal: AbortSignal,
    bindPrepared?: BindPreparedCapacity,
  ): Promise<AnalysisResult>
  generateReply(
    input: ReplySuggestionSourceInput,
    signal: AbortSignal,
    progress?: import('#/shared/reply/reply-drafting-progress').ReplyDraftingProgressSink,
    bindPrepared?: BindPreparedCapacity,
  ): Promise<ReplySuggestionResult>
}>
