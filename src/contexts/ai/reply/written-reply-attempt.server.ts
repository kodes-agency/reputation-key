import {
  REPLY_DRAFTING_V3 as draft,
  replyStageFits,
  type ReplyDraftingV3Binding,
} from '#/shared/domain/reply-drafting-v3'
import {
  parseAiGatewayRequest,
  isReplyStageRequest,
  type ReplyStageRequest,
  type ReplyStageResult,
  type ReplyStageError,
} from '#/shared/ai-gateway/ai-gateway-transport-contract'
import type { AiRuntimePolicy } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import type { ReplyDraftingProgressSink } from '#/shared/reply/reply-drafting-progress'
import {
  aiTrialLatestDispatchEpochMillis,
  aiTrialInteractiveWaitMillis,
} from '../domain/admission-lanes'
import type { AiErrorCode } from '../domain/errors'
import type {
  AiOperationRecord,
  ReplyStageStorePort,
} from '../execution/ai-operation-store.port.server'
import type { ReplyStageInferencePort } from '../execution/ai-inprocess.port.server'
import type {
  AiAdmissionPort,
  AiAdmissionClaim,
} from '../execution/ai-lane-admission.port.server'
import {
  replyStageKeys,
  REPLY_STAGE_PROVIDER,
} from '../execution/reply-stage-claims.server'
import type {
  DraftStageControl,
  DraftStageEndReason,
  DraftStageLane,
} from './draft-stage-contract.server'
import type { WrittenReplyContext } from './written-reply-input.server'

export type WrittenAttemptPorts = Readonly<{
  policy: AiRuntimePolicy
  now: () => number
  wait: (ms: number, signal: AbortSignal) => Promise<void>
  operations: ReplyStageStorePort
  inference: ReplyStageInferencePort
  admission: AiAdmissionPort
  owner?: Pick<DraftStageControl<unknown, unknown>, 'admit' | 'dispatch' | 'settled'>
  stopped?: (reason: DraftStageEndReason) => void
  attemptedWriter?: (operationId: string) => void
}>
type Owner = Readonly<{
  source: WrittenReplyContext
  live: () => Promise<boolean>
  signal: AbortSignal
  progress?: ReplyDraftingProgressSink
}>
type Lane = Extract<AiAdmissionClaim, { ok: true }>
type Attempt = Readonly<{
  metadata: ReplyDraftingV3Binding
  writer: ReplyStageRequest['source']['writer']
  assembly?: ReplyStageRequest['source']['assembly']
}>
const manual = { status: 'manual' } as const
type ElectedResult = Readonly<{
  status: 'settled'
  operation: AiOperationRecord
  response: ReplyStageResult
}>

function gatewayRequest(
  owner: Owner,
  operation: AiOperationRecord,
  attempt: Attempt,
  policy: AiRuntimePolicy,
) {
  const { input, deadline, expiry, country, source } = owner.source
  const { providerId, model, requestProfileVersion, requestProfileDigest } =
    REPLY_STAGE_PROVIDER
  const request = parseAiGatewayRequest(
    {
      route: 'reply-suggestion',
      gatewayProfileVersion: draft.gateway,
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      actorId: input.actorUserId,
      internalSubjectId: input.reviewId,
      operationId: operation.id,
      permitId: operation.executionPermitId,
      attemptNumber: operation.executionAttempt,
      binding: operation.binding,
      observedContentExpiresAtEpochMillis: expiry,
      deadlineEpochMillis: deadline,
      redactionCountry: country,
      source: {
        ...source,
        writer: attempt.writer,
        ...(attempt.assembly ? { assembly: attempt.assembly } : {}),
      },
      provider: { id: providerId, model, requestProfileVersion, requestProfileDigest },
    },
    policy,
  )
  if (!isReplyStageRequest(request)) throw new Error('Invalid stage')
  return request
}

async function finish(
  ports: WrittenAttemptPorts,
  owner: Owner,
  operation: AiOperationRecord,
  response: ReplyStageResult,
): Promise<boolean> {
  if (response.status !== 'success') return false
  const { settlementReceipt: receipt, result } = response
  const stage = operation.binding.replyDraftingV3!
  if (
    receipt.operationId !== operation.id ||
    receipt.permitId !== operation.executionPermitId ||
    receipt.attemptNumber !== 1 ||
    receipt.disposition !== 'success' ||
    receipt.settlementState !== 'settled' ||
    !receipt.usageKnown ||
    result.stage !== stage.stage ||
    receipt.settledAtEpochMillis >= stage.deadlineEpochMillis ||
    !(await owner.live())
  )
    return false
  return ports.operations.finishReplyStage({
    operationId: operation.id,
    organizationId: owner.source.input.organizationId,
    permitId: receipt.permitId,
    nowEpochMillis: ports.now(),
  })
}

function actionableFailure(
  stage: ReplyDraftingV3Binding['stage'],
  response: ReplyStageError,
  owner: WrittenAttemptPorts['owner'],
) {
  return (
    (stage === 'write' &&
      response.code === 'output_invalid' &&
      !!response.rewriteIssues?.length) ||
    (stage !== 'classify' &&
      !!owner &&
      response.checkedTemplateEligible === true &&
      (response.code === 'output_invalid' || response.code === 'output_truncated'))
  )
}

/** Only the first claim owner reaches the lanes. Losing requests do not recover
 * in-memory evidence or supply new deadlines, even if the owner disappears. */
export function writtenAttempts(ports: WrittenAttemptPorts, owner: Owner) {
  const { source, signal } = owner
  const { input, deadline, expiry, identity, provenance, actionKey } = source
  const { organizationId, propertyId } = input
  let waitLeft: number = draft.waitMillis
  let actionAdmitted = false

  async function acquire(metadata: ReplyDraftingV3Binding, lane: DraftStageLane) {
    const interactive = lane === 'interactive'
    const classify = metadata.stage === 'classify'
    const profile = classify ? draft.classifier : draft.writer
    const latest = aiTrialLatestDispatchEpochMillis({
      deadlineEpochMillis: deadline,
      stage: classify ? 'classifier' : 'writer',
    })
    const ask = () =>
      ports.admission.acquire({
        organizationId,
        propertyId,
        actionKey,
        actionAlreadyAdmitted: actionAdmitted,
        lane: interactive ? 'interactive' : 'background',
        nowEpochMillis: ports.now(),
        ...(!interactive ? { backgroundDraftActorUserId: input.actorUserId } : {}),
        operationProfileVersion: profile.operation,
        providerDeploymentProfileVersion: draft.deployment,
        latestDispatchEpochMillis: latest,
      })
    if (!(await owner.live()) || ports.now() > latest) return null
    const claim = await ask()
    if (claim.ok) return claim
    if (!interactive || claim.code !== 'admission_busy' || waitLeft <= 0) return null
    const before = ports.now()
    const ms = Math.max(1, claim.retryAfterEpochMillis - before)
    if (
      !Number.isSafeInteger(ms) ||
      ms >
        Math.min(
          waitLeft,
          aiTrialInteractiveWaitMillis({
            nowEpochMillis: before,
            latestDispatchEpochMillis: latest,
          }),
        )
    )
      return null
    await ports.wait(ms, signal)
    waitLeft -= Math.max(ms, ports.now() - before)
    if (!(await owner.live()) || ports.now() > latest) return null
    const retry = await ask()
    return retry.ok ? retry : null
  }

  // The lease must cover even the earliest stage's entire request. Never pass
  // a shorter, independent clock to the connector.
  function coversDeadline(lane: Lane | null): lane is Lane {
    return (
      !!lane &&
      Number.isSafeInteger(lane.expiresAtEpochMillis) &&
      lane.expiresAtEpochMillis >= deadline
    )
  }

  async function admit(metadata: ReplyDraftingV3Binding) {
    if (!ports.owner) {
      return {
        lane: await acquire(metadata, input.admission),
        interactive: input.admission === 'interactive',
      }
    }
    const admitted = await ports.owner.admit({
      acquire: (chosen) => acquire(metadata, chosen),
      release: (held) =>
        ports.admission.release({
          admissionId: held.admissionId,
          dispatch: 'not_sent',
        }),
    })
    if (admitted.status === 'stopped') {
      ports.stopped?.(admitted.reason)
      return null
    }
    return { lane: admitted.claim, interactive: admitted.lane === 'interactive' }
  }

  async function settle({
    operationId,
    operation,
    lane,
    dispatched,
    possiblySent,
    confirmedAt,
    completed,
    failureCode,
  }: {
    operationId: AiOperationRecord['id']
    operation: AiOperationRecord | null
    lane: Lane | null
    dispatched: boolean
    possiblySent: boolean
    confirmedAt: number | undefined
    completed: boolean
    failureCode: AiErrorCode
  }) {
    try {
      if (!completed) {
        await ports.operations.recordFailure({
          operationId,
          organizationId,
          failedAtEpochMillis: ports.now(),
          failureCode,
          retryAtEpochMillis: null,
          ...(operation
            ? { expectedAttempt: 1 }
            : {
                expectedAttempt: 0,
                expectedState: 'pending' as const,
                expectedFailureCode: null,
              }),
        })
        if (possiblySent && operation?.executionPermitId)
          possiblySent = !(await ports.operations.replyStageUnsent({
            operationId,
            organizationId,
            permitId: operation.executionPermitId,
          }))
      }
    } finally {
      if (dispatched) ports.owner?.settled()
      if (lane)
        await ports.admission.release({
          admissionId: lane.admissionId,
          ...(confirmedAt !== undefined
            ? { dispatch: { sentAtEpochMillis: confirmedAt } }
            : !possiblySent
              ? { dispatch: 'not_sent' as const }
              : {}),
        })
    }
  }

  return async function run(
    attempt: Attempt,
  ): Promise<typeof manual | { status: 'existing' } | ElectedResult> {
    const { metadata } = attempt
    const profile = metadata.stage === 'classify' ? draft.classifier : draft.writer
    const binding = {
      ...source.binding,
      operationProfileVersion: profile.operation,
      replyDraftingV3: metadata,
    }
    const fits = () =>
      !signal.aborted &&
      replyStageFits(profile.operation, ports.now(), deadline, expiry, deadline)
    if (!fits()) return manual
    const claim = await ports.operations.claim({
      identity,
      binding,
      sourceProvenance: provenance,
      providerLineage: REPLY_STAGE_PROVIDER,
      ...replyStageKeys(identity, binding),
      nowEpochMillis: ports.now(),
      expiresAtEpochMillis: source.operationExpiresAt,
    })
    if (claim.status === 'conflict') return manual
    if (claim.status === 'replayed') return { status: 'existing' }
    const operationId = claim.operation.id
    let lane: Lane | null = null
    let operation: AiOperationRecord | null = null
    let dispatched = false
    let possiblySent = false
    let confirmedAt: number | undefined
    let completed = false
    let failureCode: AiErrorCode = 'operation_abandoned'
    try {
      const admission = await admit(metadata)
      if (!admission) return manual
      lane = admission.lane
      const { interactive } = admission
      if (!coversDeadline(lane) || !fits()) return manual
      if (interactive) actionAdmitted = true
      operation = await ports.operations.claimExecution({
        operationId,
        organizationId,
        expectedAttempt: 1,
        nowEpochMillis: ports.now(),
        replyStage: { decisionId: metadata.decisionId, interactive },
      })
      if (!operation) return manual
      if (metadata.stage === 'write') ports.attemptedWriter?.(operation.id)
      if (!(await owner.live()) || !fits()) return manual
      const request = gatewayRequest(owner, operation, attempt, ports.policy)
      if (ports.owner && !ports.owner.dispatch()) return manual
      dispatched = true
      possiblySent = true
      failureCode = 'operation_ambiguous'
      const response = await ports.inference.draftStage(
        request,
        signal,
        owner.progress,
        lane.bindExecution?.(request.operationId, request.permitId),
      )
      if (response.status === 'error') {
        failureCode = response.code
        // The store verifies the exact repair codes and the parent's terminal
        // state again under lock before authorising another attempt.
        return actionableFailure(metadata.stage, response, ports.owner)
          ? { status: 'settled', operation, response }
          : manual
      }
      if (lane.bindExecution) confirmedAt = ports.now()
      completed = await finish(ports, owner, operation, response)
      return completed ? { status: 'settled', operation, response } : manual
    } finally {
      await settle({
        operationId,
        operation,
        lane,
        dispatched,
        possiblySent,
        confirmedAt,
        completed,
        failureCode,
      })
    }
  }
}
