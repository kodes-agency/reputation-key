import type { z } from 'zod/v4'
import type {
  AiAdmissionDescriptorV1,
  AiSettlementReceiptV1,
  AiSettlementOutcome,
} from '#/shared/ai-gateway/ai-internal-transport-contract'
import type { AiExecutionAdmission } from './execution-admission'
import type {
  AiGatewayRequest,
  AiGatewayResponse,
} from '#/shared/ai-gateway/ai-gateway-transport-contract'
import type { PreparedAiInvocation } from './prepared-invocation'
import type {
  AiProviderId,
  AiProviderOutcome,
  PreparedInvocationBase,
} from './provider-contracts'
export type { PreparedAiInvocation } from './prepared-invocation'
export type { ProductAiGatewayRoute } from './provider-contracts'
export {
  OPENAI_MODEL_SNAPSHOT,
  OPENAI_PROMPT_VERSIONS,
  type AiGatewayRoute,
  type ClosedJsonSchemaFormat,
  type ClosedOpenAiRequest,
} from '#/shared/ai-provider-profile/ai-openai-request-contract'

export const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses' as const
export const OPENAI_USER_AGENT = 'repkey-ai-egress-gateway/1.0' as const
export type GatewayPreparationErrorCode =
  | 'invalid_request'
  | 'text_unavailable'
  | 'language_not_supported'
  | 'redaction_blocked'
  | 'output_invalid'
  | 'policy_unavailable'
  /** The provider the operator chose cannot take a call now. Zero use; try again. */
  | 'provider_unavailable'
  /** The operation was claimed under another provider than the one in force. */
  | 'provider_profile_changed'

export class GatewayPreparationError extends Error {
  constructor(readonly code: GatewayPreparationErrorCode) {
    super(code)
    this.name = 'GatewayPreparationError'
  }
}

/** Per-call, in-process only. Never accepted from an RPC or a provider response. */
export type BindPreparedCapacity = (
  evidence: Readonly<{
    operationId: string
    permitId: string
    signal: AbortSignal
    organizationId: string
    propertyId: string
    operationProfileVersion: string
    providerDeploymentProfileVersion: string
    providerId: AiProviderId
    providerPayloadByteCount: number
  }>,
) => Promise<boolean>

export type AiAdmissionClient = Readonly<{
  authorize(
    descriptor: AiAdmissionDescriptorV1,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: 'authorized'; admission: AiExecutionAdmission }>
    | Readonly<{ status: 'denied'; code: string }>
  >
  settle(
    admission: AiExecutionAdmission,
    outcome: AiSettlementOutcome,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: 'settled'; receipt: AiSettlementReceiptV1 }>
    | Readonly<{ status: 'denied'; code: string }>
  >
}>

export type OpenAiConnector = Readonly<{
  invoke(
    invocation: PreparedAiInvocation,
    admission: AiExecutionAdmission,
    outputSchema: z.ZodTypeAny,
    signal: AbortSignal,
    observer?: Readonly<{ onText(text: string): void; onDispatch(): void }>,
  ): Promise<AiProviderOutcome<unknown>>
  readiness?(): boolean
  close?(): Promise<void> | void
  destroy?(): void
}>

export type AcceptedGatewayResult = Readonly<{
  buildResponse(
    receipt: AiSettlementReceiptV1,
    admission: AiExecutionAdmission,
  ): AiGatewayResponse
}>

export type PreparedGatewayRouteExecution = Readonly<{
  /**
   * The provider whose adapter prepared the invocation, and so the only one the
   * gateway may hand it to.
   */
  providerId: AiProviderId
  // Orchestration reads only the provider-neutral fields; the request itself is
  // the adapter's own (`sdkRequest` has one shape per provider).
  invocation: PreparedInvocationBase
  outputSchema: z.ZodTypeAny
  acceptProviderResult(result: unknown): AcceptedGatewayResult | null
  observeProviderText?(
    text: string,
    sink: import('#/shared/reply/reply-drafting-progress').ReplyDraftingProgressSink,
  ): void
  /** v2 rewrite issues, or a v3 first writer's repair faults. */
  repairIssues?(): readonly (ReplyBodyIssueCode | ReplyRepairFault)[]
  /**
   * Reply drafting v3 writer and repair only, in process and never serialised:
   * whether the last answer passed every safety, privacy, relevance and language
   * check and failed only on allowlisted repairable style faults.
   */
  writerStyleFailure?(): boolean
}>

export type AiGatewayRoutePreparer = Readonly<{
  prepare(request: AiGatewayRequest): PreparedGatewayRouteExecution
}>

export type GatewayExecutionResult<T> =
  | Readonly<{
      status: 'success'
      result: T
      settlementReceipt: AiSettlementReceiptV1
    }>
  | Readonly<{
      status: 'error'
      code: string
      retryAfterEpochMillis: number | null
    }>

import type { ReplyBodyIssueCode } from '#/shared/domain/reply-body-lint-policy'
import type { ReplyRepairFault } from '#/shared/domain/reply-drafting-v3'
