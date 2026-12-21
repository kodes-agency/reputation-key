import { bindPreparedRequest } from './prepared-invocation'
import { summarizeError } from '#/shared/observability/error-summary'
import {
  reportReplyProgress,
  type ReplyDraftingProgressSink,
} from '#/shared/reply/reply-drafting-progress'
import { timingSafeEqual } from 'node:crypto'
import type {
  AiSettlementReceiptV1,
  AiSettlementOutcome,
} from '#/shared/ai-gateway/ai-internal-transport-contract'
import type {
  AiGatewayErrorCode,
  AiGatewayRequest,
  AiGatewayResponse,
} from '#/shared/ai-gateway/ai-gateway-transport-contract'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import type { SensitiveSourceLease } from './source-lease'
import { GatewayPreparationError } from './contracts'
import type {
  AiAdmissionClient,
  AiGatewayRoutePreparer,
  BindPreparedCapacity,
} from './contracts'
import { createAiSettlementSignal } from './settlement-signal'
import { enforceOutboundFetchDisposition } from './dispositions'
import {
  aiAdmissionDescriptorDigest,
  isMintedAiExecutionAdmission,
  type AiExecutionAdmission,
} from './execution-admission'
import type { AiProviderAdapter, AiProviderOutcome } from './provider-contracts'
import { PROVIDER_ZERO_USAGE } from './connector-boundary'
import type { AiProviderRegistry } from './provider-selection'
import { writeGatewayEvent } from './connector-diagnostics'
import { replyRepairFaultsSchema } from '../reply/reply-drafting-v3'
import { replyStageProfile, replyStageFits } from '../domain/reply-drafting-v3'

export function isGatewayOuterDeadlineValid(
  deadlineEpochMillis: number,
  nowEpochMillis: number,
): boolean {
  const horizonMillis = 70_000
  return (
    Number.isSafeInteger(deadlineEpochMillis) &&
    Number.isSafeInteger(nowEpochMillis) &&
    deadlineEpochMillis > nowEpochMillis &&
    deadlineEpochMillis - nowEpochMillis <= horizonMillis
  )
}

function constantEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'utf8')
  const rightBytes = Buffer.from(right, 'utf8')
  const equal =
    leftBytes.byteLength === rightBytes.byteLength &&
    timingSafeEqual(leftBytes, rightBytes)
  leftBytes.fill(0)
  rightBytes.fill(0)
  return equal
}

function requestMatchesDescriptor(
  request: AiGatewayRequest,
  descriptor: ReturnType<AiGatewayRoutePreparer['prepare']>['invocation']['descriptor'],
): boolean {
  if (
    descriptor.subjectKind !== 'property' ||
    descriptor.route !== request.route ||
    descriptor.operationId !== request.operationId ||
    descriptor.permitId !== request.permitId ||
    descriptor.attemptNumber !== request.attemptNumber ||
    descriptor.organizationId !== request.organizationId ||
    descriptor.propertyId !== request.propertyId ||
    descriptor.internalSubjectId !== request.internalSubjectId ||
    descriptor.callerDeadlineEpochMillis !== request.deadlineEpochMillis ||
    !constantEqual(
      canonicalizeRfc8785(descriptor.binding),
      canonicalizeRfc8785(request.binding),
    )
  )
    return false
  return (
    descriptor.observedContentExpiresAtEpochMillis ===
      request.observedContentExpiresAtEpochMillis &&
    descriptor.redactionCountry === request.redactionCountry &&
    descriptor.actorId === request.actorId
  )
}

function validReplyExpiry(
  admission: AiExecutionAdmission,
  replyRoute: boolean,
  nowEpochMillis: number,
) {
  return replyRoute
    ? admission.replyTokenExpiresAtEpochMillis !== null &&
        admission.replyDraftExpiresAtEpochMillis !== null &&
        admission.replyTokenExpiresAtEpochMillis > nowEpochMillis &&
        admission.replyDraftExpiresAtEpochMillis > nowEpochMillis &&
        admission.replyTokenExpiresAtEpochMillis <=
          admission.replyDraftExpiresAtEpochMillis
    : admission.replyTokenExpiresAtEpochMillis === null &&
        admission.replyDraftExpiresAtEpochMillis === null
}

function admissionMatchesInvocation(
  admission: AiExecutionAdmission,
  invocation: ReturnType<AiGatewayRoutePreparer['prepare']>['invocation'],
  nowEpochMillis: number,
): boolean {
  const descriptor = invocation.descriptor
  const replyRoute =
    descriptor.route === 'reply-suggestion' && !descriptor.binding.replyDraftingV3
  return (
    isMintedAiExecutionAdmission(admission) &&
    admission.subjectKind === descriptor.subjectKind &&
    admission.route === descriptor.route &&
    admission.operationId === descriptor.operationId &&
    admission.permitId === descriptor.permitId &&
    admission.attemptNumber === descriptor.attemptNumber &&
    constantEqual(
      canonicalizeRfc8785(admission.limits),
      canonicalizeRfc8785(descriptor.limits),
    ) &&
    admission.callerDeadlineEpochMillis === descriptor.callerDeadlineEpochMillis &&
    constantEqual(admission.descriptorDigest, aiAdmissionDescriptorDigest(descriptor)) &&
    admission.expiresAtEpochMillis === descriptor.callerDeadlineEpochMillis &&
    admission.issuedAtEpochMillis <= nowEpochMillis &&
    admission.issuedAtEpochMillis < admission.expiresAtEpochMillis &&
    // A verified, committed stage grant can expire on the way back from the DB.
    // Its identity is still valid for a zero-cost no-dispatch settlement below.
    (descriptor.binding?.replyDraftingV3 !== undefined ||
      admission.expiresAtEpochMillis > nowEpochMillis) &&
    validReplyExpiry(admission, replyRoute, nowEpochMillis)
  )
}

function denialCode(code: string): AiGatewayErrorCode {
  switch (code) {
    case 'subject_mismatch':
      return 'forbidden'
    case 'source_mismatch':
      return 'source_revision_changed'
    case 'authorization_changed':
      return 'capability_epoch_changed'
    case 'control_disabled':
    case 'circuit_open':
      return 'execution_suspended'
    // No admission denial maps to `provider_rate_limited`: that code is the
    // provider's own 429 (see dispositionCode). Our capacity is admitted per
    // lane before the call is claimed and answers `admission_busy` there.
    // `quota_exhausted` is shared: our budget refusing here, or the provider's
    // account out of credit (dispositionCode). Either way no attempt can run
    // until a person acts.
    case 'concurrency_exhausted':
    case 'quota_exhausted':
      return 'quota_exhausted'
    case 'already_consumed':
      return 'operation_ambiguous'
    case 'permit_expired':
      return 'provider_unavailable'
    default:
      return 'policy_unavailable'
  }
}
function dispositionCode(
  disposition: AiSettlementReceiptV1['disposition'],
): AiGatewayErrorCode {
  switch (disposition) {
    case 'provider_refused':
      return 'provider_refused'
    case 'output_invalid':
      return 'output_invalid'
    case 'output_truncated':
      // Without this arm the `default` below would silently degrade truncation
      // to `provider_unavailable`, which is both wrong and retryable-looking.
      return 'output_truncated'
    case 'rate_limited':
      return 'provider_rate_limited'
    case 'quota_exhausted':
      return 'quota_exhausted'
    case 'transport_ambiguous':
      return 'operation_ambiguous'
    case 'policy_denied':
      return 'execution_suspended'
    case 'source_stale':
      return 'source_revision_changed'
    default:
      return 'provider_unavailable'
  }
}

function errorResponse(
  route: AiGatewayRequest['route'],
  code: AiGatewayErrorCode,
  retryAfterEpochMillis: number | null = null,
): AiGatewayResponse {
  return { route, status: 'error', code, retryAfterEpochMillis }
}

function settlementOutcome(outcome: AiProviderOutcome<unknown>): AiSettlementOutcome {
  return {
    disposition: outcome.disposition,
    reportedDisposition: outcome.reportedDisposition,
    providerRetryable: outcome.providerRetryable,
    usageKnown: outcome.usageKnown,
    inputTokens: outcome.usage.inputTokens,
    cachedInputTokens: outcome.usage.cachedTokens,
    outputTokens: outcome.usage.outputTokens,
    reasoningTokens: outcome.usage.reasoningTokens,
    retryAfterSeconds: outcome.retryAfterSeconds,
  }
}

function receiptMatches(
  receipt: AiSettlementReceiptV1,
  admission: AiExecutionAdmission,
  request: AiSettlementOutcome,
): boolean {
  const finalDispositionAccepted =
    receipt.disposition === request.disposition ||
    receipt.disposition === 'source_stale' ||
    receipt.disposition === 'policy_denied'
  const expectedState =
    receipt.disposition === 'no_dispatch'
      ? 'released'
      : receipt.disposition === 'transport_ambiguous'
        ? 'ambiguous'
        : 'settled'
  return (
    receipt.version === 'ai-settlement-receipt-v1' &&
    receipt.operationId === admission.operationId &&
    receipt.permitId === admission.permitId &&
    receipt.attemptNumber === admission.attemptNumber &&
    finalDispositionAccepted &&
    receipt.reportedDisposition === request.reportedDisposition &&
    receipt.providerRetryable ===
      (receipt.disposition === request.disposition ? request.providerRetryable : false) &&
    receipt.usageKnown === request.usageKnown &&
    receipt.inputTokens === request.inputTokens &&
    receipt.cachedInputTokens === request.cachedInputTokens &&
    receipt.outputTokens === request.outputTokens &&
    receipt.reasoningTokens === request.reasoningTokens &&
    Number.isSafeInteger(receipt.costMicros) &&
    receipt.costMicros >= 0 &&
    (receipt.disposition !== 'no_dispatch' || receipt.costMicros === 0) &&
    receipt.settlementState === expectedState
  )
}

function withDeadline(
  signal: AbortSignal,
  deadlineEpochMillis: number,
  now: () => number,
  timerReason: 'outer_deadline' | 'provider_deadline' = 'outer_deadline',
): Readonly<{ signal: AbortSignal; dispose(): void }> {
  const controller = new AbortController()
  const abortFromCaller = () => controller.abort('caller_aborted')
  signal.addEventListener('abort', abortFromCaller, { once: true })
  if (signal.aborted) abortFromCaller()
  const remaining = deadlineEpochMillis - now()
  const timer = setTimeout(() => controller.abort(timerReason), Math.max(0, remaining))
  return Object.freeze({
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abortFromCaller)
    },
  })
}

export type AiEgressGatewayService = Readonly<{
  execute(
    lease: SensitiveSourceLease<AiGatewayRequest>,
    signal: AbortSignal,
    progress?: ReplyDraftingProgressSink,
    bindPrepared?: BindPreparedCapacity,
  ): Promise<AiGatewayResponse>
}>

export function createAiEgressGatewayService(
  dependencies: Readonly<{
    admission: AiAdmissionClient
    preparer: AiGatewayRoutePreparer
    /**
     * The registry of provider adapters (contract section 7.1). Its selection is
     * the operator's choice and nothing here consults it: the preparer has chosen
     * already, and a call goes to the adapter of the provider that prepared it or
     * to none.
     */
    providers: AiProviderRegistry<AiProviderAdapter>
    now?: () => number
  }>,
): AiEgressGatewayService {
  const now = dependencies.now ?? Date.now
  const registry = dependencies.providers
  return Object.freeze({
    execute: async (lease, signal, progress, bindPrepared) => {
      let attemptedRoute: string = 'review-analysis'
      let preparedEnvelope: Readonly<{
        request: AiGatewayRequest
        prepared: ReturnType<AiGatewayRoutePreparer['prepare']>
        descriptorMatches: boolean
      }>
      try {
        preparedEnvelope = lease.read((request) => {
          attemptedRoute = request.route
          const prepared = dependencies.preparer.prepare(request)
          return {
            request,
            prepared,
            descriptorMatches: requestMatchesDescriptor(
              request,
              prepared.invocation.descriptor,
            ),
          }
        })
      } catch (error) {
        lease.dispose()
        const failedRoute: AiGatewayRequest['route'] =
          attemptedRoute === 'reply-suggestion' ? attemptedRoute : 'review-analysis'
        return errorResponse(
          failedRoute,
          error instanceof GatewayPreparationError ? error.code : 'invalid_request',
        )
      } finally {
        lease.dispose()
      }
      const { request, prepared, descriptorMatches } = preparedEnvelope
      const route = request.route
      const outerDeadlineEpochMillis = request.deadlineEpochMillis
      if (!descriptorMatches) {
        prepared.invocation.canonicalProviderBytes.fill(0)
        return errorResponse(route, 'policy_unavailable')
      }
      // The call goes to the adapter of the provider that prepared it. A provider
      // this process holds no adapter for is a refusal before anything is reserved,
      // never a call to another provider's adapter.
      const adapter = registry.adapters.get(prepared.providerId)
      if (adapter === undefined) {
        prepared.invocation.canonicalProviderBytes.fill(0)
        return errorResponse(route, 'policy_unavailable')
      }
      const gatewayNow = now()
      const stage =
        request.route === 'reply-suggestion'
          ? replyStageProfile(request.binding.operationProfileVersion)
          : null
      const stageFits = (at: number) =>
        !stage ||
        replyStageFits(
          stage.operation,
          at,
          outerDeadlineEpochMillis,
          request.observedContentExpiresAtEpochMillis,
          outerDeadlineEpochMillis,
        )
      if (
        !isGatewayOuterDeadlineValid(outerDeadlineEpochMillis, gatewayNow) ||
        !stageFits(gatewayNow)
      ) {
        prepared.invocation.canonicalProviderBytes.fill(0)
        return errorResponse(route, 'invalid_request')
      }
      const deadline = withDeadline(signal, outerDeadlineEpochMillis, now)
      let authorizationInvoked = false
      let successSettled = false
      try {
        if (bindPrepared) {
          const bound = await bindPreparedRequest(
            prepared.invocation,
            deadline.signal,
            bindPrepared,
          )
          const at = now()
          if (
            bound !== true ||
            deadline.signal.aborted ||
            at >= outerDeadlineEpochMillis ||
            !stageFits(at)
          ) {
            prepared.invocation.canonicalProviderBytes.fill(0)
            return errorResponse(route, 'provider_unavailable')
          }
        }
        authorizationInvoked = true
        let authorization: Awaited<ReturnType<AiAdmissionClient['authorize']>>
        try {
          authorization = await dependencies.admission.authorize(
            prepared.invocation.descriptor,
            deadline.signal,
          )
        } catch (error) {
          // The authority could not answer (its database timed out under a
          // burst). No admission reached this process and the connector was never
          // invoked, so nothing can have been charged: this is a transient
          // outage to retry, not an ambiguous provider outcome. Reporting it as
          // ambiguous spent the caller's provider attempts on retries that
          // never reached the provider.
          writeGatewayEvent({
            event: 'gateway_admission_unavailable',
            route,
            operationId: prepared.invocation.descriptor.operationId,
            permitId: prepared.invocation.descriptor.permitId,
            attempt: prepared.invocation.descriptor.attemptNumber,
            error: summarizeError(error),
          })
          prepared.invocation.canonicalProviderBytes.fill(0)
          return errorResponse(route, 'provider_unavailable')
        }
        if (authorization.status === 'denied') {
          prepared.invocation.canonicalProviderBytes.fill(0)
          return errorResponse(route, denialCode(authorization.code))
        }
        const admission = authorization.admission
        if (!admissionMatchesInvocation(admission, prepared.invocation, now())) {
          prepared.invocation.canonicalProviderBytes.fill(0)
          return errorResponse(route, 'operation_ambiguous')
        }
        const providerDeadlineMillis = stage?.timeoutMillis ?? 60_000
        const providerAndSettlementMillis =
          stage?.requiredMillis ?? providerDeadlineMillis + 5_000
        let outcome: AiProviderOutcome<unknown>
        // This branch skips the connector entirely, so the connector's own
        // `gateway_no_dispatch` diagnostic never fires for it. Both conditions were
        // silent, which made a real closed-beta failure undiagnosable: the caller
        // sees only `operation_ambiguous`. Report the numbers behind the decision.
        const admissionTtlMillis = admission.expiresAtEpochMillis - now()
        const deadlineAborted = deadline.signal.aborted
        if (admissionTtlMillis < providerAndSettlementMillis || deadlineAborted) {
          writeGatewayEvent({
            event: 'gateway_no_dispatch',
            stage: 'pre_connector',
            route,
            operationId: prepared.invocation.descriptor.operationId,
            permitId: prepared.invocation.descriptor.permitId,
            attempt: prepared.invocation.descriptor.attemptNumber,
            admissionTtlMillis,
            requiredTtlMillis: providerAndSettlementMillis,
            deadlineAborted,
            reason: deadlineAborted
              ? 'caller_deadline_aborted'
              : 'admission_ttl_too_short',
          })
          prepared.invocation.canonicalProviderBytes.fill(0)
          outcome = {
            disposition: 'no_dispatch',
            reportedDisposition: 'no_dispatch',
            result: null,
            usageKnown: false,
            providerRetryable: false,
            usage: PROVIDER_ZERO_USAGE,
            retryAfterSeconds: null,
            outboundFetchUsed: false,
          }
        } else {
          const providerDeadline = withDeadline(
            deadline.signal,
            now() + providerDeadlineMillis,
            now,
            'provider_deadline',
          )
          try {
            outcome = await invokeProviderWithProgress(
              adapter,
              prepared.invocation,
              admission,
              prepared.outputSchema,
              providerDeadline.signal,
              replyProviderObserver(prepared, progress),
            )
          } catch {
            outcome = {
              disposition: 'transport_ambiguous',
              reportedDisposition: 'transport_ambiguous',
              result: null,
              usageKnown: false,
              providerRetryable: false,
              usage: PROVIDER_ZERO_USAGE,
              retryAfterSeconds: null,
              outboundFetchUsed: true,
            }
          } finally {
            providerDeadline.dispose()
          }
        }
        outcome = enforceOutboundFetchDisposition(outcome)
        reportReplyChecking(prepared, outcome, progress)
        let accepted = null
        if (outcome.disposition === 'success' && outcome.result !== null) {
          try {
            accepted = prepared.acceptProviderResult(outcome.result)
          } catch {
            accepted = null
          }
          if (accepted === null) {
            outcome = { ...outcome, disposition: 'output_invalid', result: null }
          }
        }
        const settleRequest = settlementOutcome(outcome)
        const descriptor = prepared.invocation.descriptor
        if (
          descriptor.route === 'reply-suggestion' &&
          descriptor.binding.replyDraftingV3?.stage === 'write' &&
          settleRequest.disposition === 'output_invalid' &&
          settleRequest.reportedDisposition === 'success' &&
          settleRequest.usageKnown &&
          !settleRequest.providerRetryable
        ) {
          const issues = replyRepairFaultsSchema.safeParse(prepared.repairIssues?.())
          if (issues.success) settleRequest.replyRepairFaults = issues.data
        }
        const settlementDeadline = createAiSettlementSignal(
          stage ? undefined : Math.max(0, outerDeadlineEpochMillis - now()),
        )
        let settlement: Awaited<ReturnType<AiAdmissionClient['settle']>>
        try {
          settlement = await dependencies.admission.settle(
            admission,
            settleRequest,
            settlementDeadline.signal,
          )
        } finally {
          settlementDeadline.dispose()
        }
        const receiptBound =
          settlement.status === 'settled' &&
          receiptMatches(settlement.receipt, admission, settleRequest)
        if (settlement.status !== 'settled' || !receiptBound) {
          // Two independent causes behind one exit: admission did not return a
          // settled receipt, or it returned one that does not bind to this
          // admission and request. The provider may already have run and been
          // charged, so `operation_ambiguous` is the honest code — but which
          // half failed decides whether to look at admission or at binding,
          // and this exit reported neither.
          writeGatewayEvent({
            event: 'gateway_settlement_rejected',
            route,
            settlementStatus: settlement.status,
            receiptBound,
            disposition:
              settlement.status === 'settled' ? settlement.receipt.disposition : null,
          })
          return errorResponse(route, 'operation_ambiguous')
        }
        if (!settleRequest.usageKnown && settleRequest.disposition !== 'no_dispatch') {
          // Charged at the reservation, since it may have been billed. Whatever the
          // connector called it, it is neither a refusal to retry nor a billed
          // answer to settle on: the outcome is ambiguous.
          writeGatewayEvent({
            event: 'gateway_usage_unknown',
            route,
            disposition: settleRequest.disposition,
          })
          return errorResponse(route, 'operation_ambiguous')
        }
        const releaseNow = now()
        successSettled = settlement.receipt.disposition === 'success' && accepted !== null
        if (
          signal.aborted ||
          releaseNow >= outerDeadlineEpochMillis ||
          settlement.receipt.settledAtEpochMillis >= admission.expiresAtEpochMillis ||
          (route === 'reply-suggestion' &&
            !stage &&
            (admission.replyTokenExpiresAtEpochMillis === null ||
              admission.replyTokenExpiresAtEpochMillis <= releaseNow))
        ) {
          // Four independent expiry conditions collapsed into one exit. The
          // provider has already answered and been charged at this point, so
          // knowing WHICH clock ran out is the difference between a caller
          // deadline, an admission TTL and a reply-token TTL.
          writeGatewayEvent({
            event: 'gateway_post_settlement_expiry',
            route,
            successSettled,
            aborted: signal.aborted,
            pastOuterDeadline: releaseNow >= outerDeadlineEpochMillis,
            settledAfterAdmissionExpiry:
              settlement.receipt.settledAtEpochMillis >= admission.expiresAtEpochMillis,
            replyTokenExpired:
              route === 'reply-suggestion' &&
              !stage &&
              (admission.replyTokenExpiresAtEpochMillis === null ||
                admission.replyTokenExpiresAtEpochMillis <= releaseNow),
            replyTokenTtlMillis:
              admission.replyTokenExpiresAtEpochMillis === null
                ? null
                : admission.replyTokenExpiresAtEpochMillis - releaseNow,
          })
          return errorResponse(
            route,
            successSettled ? 'completed_without_delivery' : 'operation_ambiguous',
          )
        }
        if (settlement.receipt.disposition !== 'success' || accepted === null) {
          const retryAfter =
            settlement.receipt.providerRetryable &&
            outcome.retryAfterSeconds !== null &&
            settlement.receipt.disposition === outcome.disposition
              ? Math.min(
                  Number.MAX_SAFE_INTEGER,
                  settlement.receipt.settledAtEpochMillis +
                    outcome.retryAfterSeconds * 1_000,
                )
              : null
          const failure = errorResponse(
            route,
            dispositionCode(settlement.receipt.disposition),
            retryAfter,
          )
          return withCheckedTemplateEligibility(
            withReplyRewriteIssues(failure, settlement.receipt, prepared),
            settlement.receipt,
            outcome,
            prepared,
          )
        }
        const response = accepted.buildResponse(settlement.receipt, admission)
        if (
          response.route !== route ||
          response.status !== 'success' ||
          response.settlementReceipt.disposition !== 'success' ||
          response.settlementReceipt.settlementState !== 'settled' ||
          !constantEqual(
            canonicalizeRfc8785(response.settlementReceipt),
            canonicalizeRfc8785(settlement.receipt),
          )
        ) {
          return errorResponse(route, 'completed_without_delivery')
        }
        return response
      } catch (error) {
        prepared.invocation.canonicalProviderBytes.fill(0)
        // The last bare catch on the execute path. Everything above it can have
        // already called and been charged for the provider, so swallowing the
        // class of failure here is what made a settled-but-undelivered reply
        // indistinguishable from a policy refusal.
        writeGatewayEvent({
          event: 'gateway_execute_threw',
          route,
          successSettled,
          authorizationInvoked,
          error: summarizeError(error),
        })
        return errorResponse(
          route,
          successSettled
            ? 'completed_without_delivery'
            : authorizationInvoked
              ? 'operation_ambiguous'
              : 'policy_unavailable',
        )
      } finally {
        deadline.dispose()
      }
    },
  })
}

function withReplyRewriteIssues(
  failure: AiGatewayResponse,
  receipt: AiSettlementReceiptV1,
  prepared: ReturnType<AiGatewayRoutePreparer['prepare']>,
): AiGatewayResponse {
  const rewriteIssues = prepared.repairIssues?.() ?? []
  return failure.status === 'error' &&
    failure.route === 'reply-suggestion' &&
    receipt.disposition === 'output_invalid' &&
    receipt.settlementState === 'settled' &&
    receipt.usageKnown &&
    rewriteIssues.length > 0
    ? { ...failure, rewriteIssues: [...rewriteIssues] }
    : failure
}

/**
 * A v3 write or repair that a checked local template may follow: its own verified,
 * settled, usage-known receipt (no stale or policy override, no provider refusal
 * or retryable fault) records either nothing but repairable style faults, or a
 * truncation explicitly attributed to the output token limit that spent the
 * whole admitted output budget. Cancellation, a late or unsettled outcome and
 * unknown usage never reach this point.
 */
function checkedTemplateEligible(
  receipt: AiSettlementReceiptV1,
  outcome: AiProviderOutcome<unknown>,
  prepared: ReturnType<AiGatewayRoutePreparer['prepare']>,
): boolean {
  const descriptor = prepared.invocation.descriptor
  const stage =
    descriptor.route === 'reply-suggestion'
      ? descriptor.binding.replyDraftingV3?.stage
      : undefined
  if (
    (stage !== 'write' && stage !== 'repair') ||
    receipt.settlementState !== 'settled' ||
    !receipt.usageKnown ||
    !outcome.usageKnown ||
    receipt.disposition !== outcome.disposition ||
    receipt.reportedDisposition !== 'success' ||
    receipt.providerRetryable
  )
    return false
  if (receipt.disposition === 'output_truncated')
    return (
      outcome.outputTokenLimitReached === true &&
      receipt.outputTokens === outcome.usage.outputTokens &&
      receipt.outputTokens === descriptor.limits.outputTokens
    )
  return (
    receipt.disposition === 'output_invalid' && prepared.writerStyleFailure?.() === true
  )
}

function withCheckedTemplateEligibility(
  failure: AiGatewayResponse,
  receipt: AiSettlementReceiptV1,
  outcome: AiProviderOutcome<unknown>,
  prepared: ReturnType<AiGatewayRoutePreparer['prepare']>,
): AiGatewayResponse {
  return failure.status === 'error' &&
    failure.route === 'reply-suggestion' &&
    checkedTemplateEligible(receipt, outcome, prepared)
    ? { ...failure, checkedTemplateEligible: true }
    : failure
}

function replyProviderObserver(
  prepared: ReturnType<AiGatewayRoutePreparer['prepare']>,
  sink?: ReplyDraftingProgressSink,
) {
  const stage = prepared.invocation.descriptor.binding?.replyDraftingV3?.stage
  if (stage)
    return {
      onText: () => undefined,
      onDispatch: () =>
        reportReplyProgress(
          sink,
          stage === 'classify'
            ? { step: 'reading' }
            : stage === 'repair'
              ? { step: 'rewording', ordinal: 1 }
              : { step: 'writing' },
        ),
    }
  if (!prepared.observeProviderText) return undefined
  return {
    onText: (text: string) =>
      prepared.observeProviderText?.(text, (event) => reportReplyProgress(sink, event)),
    onDispatch: () => reportReplyProgress(sink, { step: 'thinking' }),
  }
}
function invokeProviderWithProgress(
  adapter: AiProviderAdapter,
  ...args: Parameters<AiProviderAdapter['invoke']>
) {
  const [invocation, admission, schema, signal, observer] = args
  return observer
    ? adapter.invoke(invocation, admission, schema, signal, observer)
    : adapter.invoke(invocation, admission, schema, signal)
}

function reportReplyChecking(
  prepared: ReturnType<AiGatewayRoutePreparer['prepare']>,
  outcome: AiProviderOutcome<unknown>,
  sink?: ReplyDraftingProgressSink,
): void {
  if (
    (prepared.observeProviderText ||
      prepared.invocation.descriptor.binding?.replyDraftingV3) &&
    outcome.usageKnown &&
    (outcome.disposition === 'success' || outcome.disposition === 'output_invalid')
  )
    reportReplyProgress(sink, { step: 'checking' })
}
