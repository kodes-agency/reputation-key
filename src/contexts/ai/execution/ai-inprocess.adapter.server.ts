import type { ReplyDraftingProgressSink } from '#/shared/reply/reply-drafting-progress'
import type { BindPreparedCapacity } from '#/shared/ai-provider-control/contracts'
import { REPLY_DRAFTING_V2_ROUTE_MAX_BYTES } from '#/shared/reply/request'
// WP2.3 — the AI inference port, calling the egress gateway in this process.
//
// This replaces `ai-gateway.adapter.ts`, which spoke to a sidecar over mTLS.
// What that adapter did in 275 lines, more than half of it was re-establishing
// trust in a reply that had crossed a wire: status and media-type checks, a
// content-encoding refusal, a bounded-JSON parse and an Ed25519 settlement
// receipt verification binding the reply to the request. None of that has a
// subject when the callee is a function in this process, so it is gone.
//
// WHAT DELIBERATELY SURVIVES, because it is product rule rather than transport:
//   - the caller/route authorization. The served runtime catalogue declares
//     which process may invoke which route (reply drafting is web-callable,
//     review analysis is worker-only). That is a real constraint on what a
//     process may spend money on, and it outlives the wire.
//   - the per-route deadline ceiling, so a caller cannot ask for an unbounded
//     provider call.
//   - the per-route source byte bound. Review text originates from Google, not
//     from us, so it is untrusted input regardless of how it reaches the
//     gateway; the bound stays and is still measured before the source is used.
//   - the sensitive-source lease. Merchant content is zeroed after the gateway
//     reads it, exactly as it was when the bytes came off a socket.

import {
  parseAiGatewayRequest,
  isReplyStageRequest,
  type ReplyStageResult,
  type AiGatewayCaller,
  type AiGatewayRequest,
  type AiGatewayResponse,
  type AnalysisResult,
  type ReplySuggestionResult,
} from '#/shared/ai-gateway/ai-gateway-transport-contract'
import { AI_REVIEW_ROUTE_MAX_BYTES } from '#/shared/ai-gateway/ai-internal-transport-contract'
import { replyStageFits, REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import {
  runtimeBindingFor,
  type AiRuntimePolicySource,
  policyForExecution,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { AI_REVIEW_V3_ROUTE_MAX_BYTES } from '#/shared/analysis/review-analysis-v3-request'
import { createSensitiveSourceLease } from '#/shared/ai-provider-control/source-lease'
import type { AiEgressGatewayService } from '#/shared/ai-provider-control/service'
import type { AiInferencePort, ReplyStageInferencePort } from './ai-inprocess.port.server'

const OUTER_DEADLINE_MILLIS = Object.freeze({
  'review-analysis': 100_000,
  'reply-suggestion': 100_000,
} satisfies Readonly<Record<AiGatewayRequest['route'], number>>)

const REQUEST_MAX_BYTES = Object.freeze({
  'review-analysis': AI_REVIEW_ROUTE_MAX_BYTES,
  'reply-suggestion': AI_REVIEW_ROUTE_MAX_BYTES,
} satisfies Readonly<Record<AiGatewayRequest['route'], number>>)

// A review-analysis v3 request carries its sentences beside its text, so it has
// a bound of its own; a v2 request keeps the route's.
export function aiGatewayRequestMaxBytes(request: AiGatewayRequest): number {
  if (isReplyStageRequest(request)) return REPLY_DRAFTING_V3.preparedBytes
  if (
    request.route === 'reply-suggestion' &&
    request.binding.operationProfileVersion === 'reply-suggestion-v2'
  )
    return REPLY_DRAFTING_V2_ROUTE_MAX_BYTES
  return request.route === 'review-analysis'
    ? AI_REVIEW_V3_ROUTE_MAX_BYTES
    : REQUEST_MAX_BYTES[request.route]
}

export type CreateAiInProcessInferenceInput = Readonly<{
  /** Resolved lazily: the gateway loads a language model on first construction. */
  gateway: () => Promise<AiEgressGatewayService>
  caller: AiGatewayCaller
  nowEpochMillis?: () => number
  runtimePolicy?: AiRuntimePolicySource
}>

function verifyDeadline(
  route: AiGatewayRequest['route'],
  deadlineEpochMillis: number,
  nowEpochMillis: number,
): void {
  const remaining = deadlineEpochMillis - nowEpochMillis
  if (!Number.isFinite(remaining) || remaining <= 0) {
    throw new TypeError('AI gateway request deadline has passed')
  }
  if (remaining > OUTER_DEADLINE_MILLIS[route]) {
    throw new TypeError('AI gateway request deadline exceeds its route ceiling')
  }
}

/**
 * The lease zeroes the mutable fields of the root it is given once the gateway
 * has read it. Over the wire that root was freshly parsed from bytes the sidecar
 * owned, so scrubbing it could not surprise anyone. In this process the request
 * belongs to the caller, so the lease is handed a copy: the caller keeps its
 * object intact and the copy the gateway reads is destroyed. Skipping the copy
 * would silently null out fields on a request the caller may still be holding —
 * for a retry, a log line or an assertion.
 */
function leaseFor(request: AiGatewayRequest) {
  const lease = createSensitiveSourceLease<AiGatewayRequest>()
  const copy = structuredClone(request) as AiGatewayRequest
  lease.attachSource(copy, (value) => value.source)
  return lease
}

export const createAiInProcessInference = (
  input: CreateAiInProcessInferenceInput,
): AiInferencePort & ReplyStageInferencePort => {
  const nowEpochMillis = input.nowEpochMillis ?? Date.now

  const invoke = async (
    rawRequest: AiGatewayRequest,
    signal: AbortSignal,
    progress?: ReplyDraftingProgressSink,
    bindPrepared?: BindPreparedCapacity,
  ): Promise<AiGatewayResponse> => {
    if (signal.aborted) throw new Error('AI gateway request was aborted')
    const policy = policyForExecution(input.runtimePolicy, rawRequest)
    const request = parseAiGatewayRequest(rawRequest, policy)
    const runtimeEntry = runtimeBindingFor(
      request.binding.capabilityFence.capability,
      request.binding.replyDraftingV3?.stage,
      policy.runtimes,
    )
    if (
      !runtimeEntry ||
      runtimeEntry.sourceRoute !== request.route ||
      runtimeEntry.caller !== input.caller
    ) {
      throw new TypeError('AI gateway caller is not authorized for route')
    }
    const now = nowEpochMillis()
    verifyDeadline(request.route, request.deadlineEpochMillis, now)
    if (
      isReplyStageRequest(request) &&
      !replyStageFits(
        request.binding.operationProfileVersion,
        now,
        request.deadlineEpochMillis,
        request.observedContentExpiresAtEpochMillis,
        request.deadlineEpochMillis,
      )
    )
      throw new TypeError('Insufficient time for the reply stage')

    // Measured, then discarded. The encoding exists only to size the source
    // against its route bound; the gateway reads the object, not these bytes.
    const encoded = new TextEncoder().encode(JSON.stringify(request))
    try {
      if (encoded.byteLength > aiGatewayRequestMaxBytes(request)) {
        throw new TypeError('AI gateway request exceeded its route bound')
      }
    } finally {
      encoded.fill(0)
    }

    const gateway = await input.gateway()
    const lease = leaseFor(request)
    try {
      if (bindPrepared)
        return await gateway.execute(lease, signal, progress, bindPrepared)
      return await (progress
        ? gateway.execute(lease, signal, progress)
        : gateway.execute(lease, signal))
    } finally {
      // `execute` disposes the lease on every path it owns; this covers the
      // paths it does not reach, and disposal is idempotent.
      lease.dispose()
    }
  }

  return Object.freeze({
    analyzeReview: async (request, signal, bindPrepared): Promise<AnalysisResult> => {
      const result = await invoke(request, signal, undefined, bindPrepared)
      if (result.route !== 'review-analysis') {
        throw new TypeError('AI gateway response is invalid')
      }
      return result
    },
    generateReply: async (
      request,
      signal,
      progress,
      bindPrepared,
    ): Promise<ReplySuggestionResult> => {
      if (isReplyStageRequest(request)) throw new TypeError('Invalid reply generation')
      const result = await invoke(request, signal, progress, bindPrepared)
      if (
        result.route !== 'reply-suggestion' ||
        (result.status === 'success' && !('provenanceToken' in result.result))
      ) {
        throw new TypeError('AI gateway response is invalid')
      }
      return result as ReplySuggestionResult
    },
    draftStage: async (
      request,
      signal,
      progress,
      bindPrepared,
    ): Promise<ReplyStageResult> => {
      if (!isReplyStageRequest(request)) throw new TypeError('A reply stage is required')
      const result = await invoke(request, signal, progress, bindPrepared)
      if (
        result.route !== 'reply-suggestion' ||
        (result.status === 'success' &&
          (!('stage' in result.result) ||
            result.result.stage !== request.binding.replyDraftingV3?.stage))
      )
        throw new TypeError('AI gateway response is invalid')
      return result as ReplyStageResult
    },
  })
}
