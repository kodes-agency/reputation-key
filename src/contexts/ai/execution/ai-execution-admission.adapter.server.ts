import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import type { Pool } from 'pg'
import { createDatabase, type Database } from '#/shared/db'
import { aiExecutionControlHeads, aiOperations } from '#/shared/db/schema'
import { AI_OPERATION_PROFILES } from '#/shared/ai-operation/ai-operation-profiles'
import { AI_REPLY_ADOPTION_WINDOW_MILLIS } from '#/shared/reply/ai-reply-provenance'
import { settledCostMicrosWith } from '#/shared/ai-provider-profile/ai-provider-pricing'
import { priceCatalogueOfProvider } from '#/shared/ai-provider-profile/ai-provider-pricing-registry'
import {
  aiSettlementRequestSchema,
  aiAdmissionDescriptorSchema,
  type AiAdmissionDescriptorV1,
  type AiSettlementRequestV1,
} from '#/shared/ai-gateway/ai-internal-transport-contract'
import {
  mintAiExecutionAdmission,
  type AiAdmissionDenialCode,
  type AiExecutionAdmissionAuthority,
  type AiSettlementDenialCode,
} from '#/shared/ai-provider-control/execution-admission'
import { mapOperation } from './ai-operation-row.server'
import {
  replyStageFits,
  type ReplyStageSettlement,
} from '#/shared/domain/reply-drafting-v3'
import {
  policyForExecution,
  type AiRuntimePolicySource,
  runtimeBindingFor,
  isServedAiExecution,
  type AiRuntimePolicy,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import {
  createAiBudgetControl,
  replyStageMoney,
  type AiBudgetControl,
} from '#/shared/db/ai/ai-budget'
import type { MerchantAiCapability } from '#/shared/domain/merchant-ai-capability'
import { isCurrentAuthorizedEffect } from './ai-authorized-effect.server'
import {
  readCurrentReviewSource,
  sourceHoldsOperation,
} from './ai-review-source-fence.server'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
class StageExpired extends Error {}
class DraftStopped extends Error {}
type PropertyDescriptor = Extract<AiAdmissionDescriptorV1, { subjectKind: 'property' }>

type PropertyDenial = Exclude<
  AiAdmissionDenialCode,
  'malformed_request' | 'canary_not_eligible'
>

type Dependencies = Readonly<{
  pool: Pool
  budgetControl?: AiBudgetControl
  runtimePolicy?: AiRuntimePolicySource
  /** Locks access, reply inputs and settings, then returns the in-process
   * recipient check for the remainder of this transaction. Missing is closed. */
  currentReplyStage?: (
    tx: Transaction,
    descriptor: Extract<PropertyDescriptor, { route: 'reply-suggestion' }>,
  ) => Promise<false | (() => boolean)>
  now?: () => Date
}>

/** The profile a descriptor names: its route and its operation profile version. */
function profileFor(route: string, operationProfileVersion: string) {
  return AI_OPERATION_PROFILES.find(
    (profile) =>
      profile.sourceRoute === route &&
      profile.profileVersion === operationProfileVersion &&
      profile.capability !== null,
  )
}

function budgetDenial(
  code:
    | 'kill_switch'
    | 'budget_exhausted'
    | 'capability_unavailable'
    | 'already_reserved',
): PropertyDenial {
  switch (code) {
    case 'kill_switch':
      return 'control_disabled'
    case 'budget_exhausted':
      return 'quota_exhausted'
    case 'capability_unavailable':
      return 'authorization_changed'
    case 'already_reserved':
      return 'already_consumed'
  }
}

function settlementState(
  disposition: AiSettlementRequestV1['disposition'],
): 'settled' | 'released' | 'ambiguous' {
  if (disposition === 'no_dispatch') return 'released'
  if (disposition === 'transport_ambiguous') return 'ambiguous'
  return 'settled'
}

/**
 * What a settlement charges. A withheld dispatch costs nothing. A dispatch whose
 * usage is unknown (a timeout, a lost connection) may have been billed in full,
 * so it costs the reservation. Known usage, a refusal by status included, is
 * priced from the provider's list.
 */
function settledCost(
  request: AiSettlementRequestV1,
  reservedMicros: number,
  pricing: ReturnType<typeof priceCatalogueOfProvider>,
): number {
  if (request.disposition === 'no_dispatch' || pricing === null) return 0
  if (!request.usageKnown) return reservedMicros
  return Number(settledCostMicrosWith(pricing, request))
}

/**
 * Where the operation's one reservation stands. The ledger decides: a process that admitted and then died leaves an open
 * reservation, and another process must not admit beside it. Only a reservation
 * settled at zero (dispatch withheld, or known zero usage) lets the next attempt
 * reserve afresh; a charged or open one would put a second provider call
 * against a single reservation.
 */
function reservationState(
  operation: Readonly<{
    costWindowId: string | null
    budgetSettledAt: Date | null
    actualMicros: number | null
  }>,
): 'none' | 'open' | 'charged' | 'released' {
  if (operation.costWindowId === null) return 'none'
  if (operation.budgetSettledAt === null) return 'open'
  return operation.actualMicros === 0 ? 'released' : 'charged'
}

/** Clears a released reservation so the next attempt reserves afresh. */
const RELEASED_RESERVATION_CLEARED = Object.freeze({
  costWindowId: null,
  reservedMicros: 0,
  budgetReservedAt: null,
  budgetSettledAt: null,
  actualMicros: null,
})

async function lockAdmissionOperation(tx: Transaction, descriptor: PropertyDescriptor) {
  const [operation] = await tx
    .select()
    .from(aiOperations)
    .where(
      and(
        eq(aiOperations.id, descriptor.operationId),
        eq(aiOperations.organizationId, descriptor.organizationId),
        eq(aiOperations.propertyId, descriptor.propertyId),
      ),
    )
    .limit(1)
    .for('update')
  return operation
}

type AdmissionOperation = NonNullable<Awaited<ReturnType<typeof lockAdmissionOperation>>>

function validReplyLimits(
  d: PropertyDescriptor,
  row: AdmissionOperation,
  profile: NonNullable<ReturnType<typeof profileFor>>,
) {
  const { limits } = d
  return (
    limits.sourceBytes === profile.sourceByteLimit &&
    limits.providerPayloadBytes === profile.providerPayloadByteLimit &&
    limits.preparedRequestBytes === profile.preparedRequestByteLimit &&
    limits.responseBytes === profile.responseByteLimit &&
    limits.outputTokens === profile.maxOutputTokens &&
    limits.costMicros ===
      replyStageMoney(profile, row, d.providerPayloadByteCount)?.reservedMicros
  )
}

function validReplyAttempt(
  row: AdmissionOperation,
  d: PropertyDescriptor,
  policy: AiRuntimePolicy,
) {
  if (!row.draftStage && !d.binding.replyDraftingV3) return true
  const profile = profileFor(d.route, d.binding.operationProfileVersion)
  if (
    d.route !== 'reply-suggestion' ||
    !profile ||
    !row.draftStage ||
    !d.binding.replyDraftingV3 ||
    !aiAdmissionDescriptorSchema.safeParse(d).success ||
    !isServedAiExecution(d.binding, policy) ||
    row.actorUserId !== d.actorId ||
    row.reviewId !== d.internalSubjectId ||
    row.operationProfileVersion !== profile.profileVersion ||
    row.routingPolicyVersion !== d.binding.routingPolicyVersion ||
    d.observedContentExpiresAtEpochMillis < d.callerDeadlineEpochMillis ||
    d.callerDeadlineEpochMillis > row.expiresAt.getTime() ||
    d.preparedByteCount < 1 ||
    d.providerPayloadByteCount < 1
  )
    return false
  return (
    validReplyLimits(d, row, profile) &&
    canonicalizeRfc8785(mapOperation(row).binding) === canonicalizeRfc8785(d.binding)
  )
}

function stageSettlement(request: AiSettlementRequestV1): ReplyStageSettlement {
  if (request.disposition === 'no_dispatch') return 'released'
  if (!request.usageKnown) return 'ambiguous'
  if (request.disposition === 'success') return 'known_success'
  return request.disposition === 'output_invalid' ? 'known_output_invalid' : 'known_other'
}

function isExecutingAttempt(
  operation: AdmissionOperation | undefined,
  descriptor: PropertyDescriptor,
): operation is AdmissionOperation {
  return (
    operation !== undefined &&
    operation.state === 'executing' &&
    operation.executionAttempt === descriptor.attemptNumber &&
    operation.executionPermitId === descriptor.permitId &&
    operation.sourceDigest === descriptor.sourceDigest &&
    operation.sourceByteCount === descriptor.sourceByteCount &&
    canonicalizeRfc8785(operation.replyDraftingV2) ===
      canonicalizeRfc8785(descriptor.binding.replyDraftingV2 ?? null)
  )
}

function capabilityFence(value: unknown): Readonly<Record<string, unknown>> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null
}

/**
 * Whether the three controls the operation was claimed under still accept work.
 * Read only to tell a stopped control from moved consent after the authorized
 * effect fence refused; that fence already holds them share-locked.
 */
async function controlsAccepting(
  tx: Transaction,
  operation: AdmissionOperation,
  capability: MerchantAiCapability,
): Promise<boolean> {
  const scopeKeys = [
    'global',
    `provider:${operation.providerDeploymentProfileVersion}`,
    `capability:${capability}`,
  ]
  const controls = await tx
    .select({
      executionState: aiExecutionControlHeads.executionState,
      admissionState: aiExecutionControlHeads.admissionState,
    })
    .from(aiExecutionControlHeads)
    .where(inArray(aiExecutionControlHeads.scopeKey, scopeKeys))
  return (
    controls.length === scopeKeys.length &&
    controls.every(
      (control) =>
        control.executionState === 'enabled' && control.admissionState === 'accepting',
    )
  )
}

/**
 * The final authority before a provider call: the consent, epochs, processing
 * profile and control generations the operation was claimed under, re-read in
 * the transaction that holds the operation row. Lock order matches the output
 * write: operation, enablement, profile, controls, then the review.
 */
async function authorizedEffectDenial(
  tx: Transaction,
  operation: AdmissionOperation,
  capability: MerchantAiCapability,
  runtimePolicy: AiRuntimePolicy,
  stageCountry: string,
): Promise<PropertyDenial | null> {
  const fence = capabilityFence(operation.capabilityFences)
  if (
    fence?.capability === capability &&
    (await isCurrentAuthorizedEffect(tx, {
      capability,
      operation,
      capabilityFence: fence,
      runtimePolicy,
      stageCountry,
    }))
  ) {
    return null
  }
  return (await controlsAccepting(tx, operation, capability))
    ? 'authorization_changed'
    : 'control_disabled'
}

/**
 * The review source the operation read, re-read under a share lock: the same
 * epoch, revision, digest and size, content unexpired now, and the contract's
 * own fence, the analysis sequence or the reply state.
 */
async function reviewSourceHolds(
  tx: Transaction,
  operation: AdmissionOperation,
  capability: MerchantAiCapability,
  at: Date,
  observedEnd: number,
): Promise<boolean> {
  if (
    operation.reviewId === null ||
    operation.sourceEpoch === null ||
    operation.sourceRevision === null
  ) {
    return false
  }
  const source = await readCurrentReviewSource(tx, {
    organizationId: operation.organizationId,
    propertyId: operation.propertyId,
    reviewId: operation.reviewId,
    lockContents: operation.draftStage != null,
  })
  if (
    source === undefined ||
    (operation.draftStage != null &&
      (!source.contentExpiresAt || source.contentExpiresAt.getTime() < observedEnd)) ||
    !sourceHoldsOperation(
      source,
      operation,
      { sourceEpoch: operation.sourceEpoch, sourceRevision: operation.sourceRevision },
      at,
    )
  ) {
    return false
  }
  if (capability === 'review_analysis') {
    return (
      operation.analysisSequence !== null &&
      source.analysisSequence === operation.analysisSequence
    )
  }
  if (capability === 'reply_drafting') {
    return (
      operation.baseReplyStateRevision !== null &&
      source.replyStateRevision === operation.baseReplyStateRevision
    )
  }
  return false
}

function admissionCapability(descriptor: PropertyDescriptor, policy: AiRuntimePolicy) {
  const profile = profileFor(descriptor.route, descriptor.binding.operationProfileVersion)
  if (
    !profile?.capability ||
    runtimeBindingFor(
      profile.capability,
      descriptor.binding.replyDraftingV3?.stage,
      policy.runtimes,
    )?.operationProfileVersion !== profile.profileVersion ||
    descriptor.binding.providerDeploymentProfileVersion !==
      profile.providerDeploymentProfileVersion ||
    descriptor.binding.capabilityRuntimeProfileVersion !==
      profile.capabilityRuntimeProfileVersion
  ) {
    return null
  }
  return profile.capability
}

async function lockEligibleAttempt(
  tx: Transaction,
  descriptor: PropertyDescriptor,
  policy: AiRuntimePolicy,
  now: () => Date,
) {
  const operation = await lockAdmissionOperation(tx, descriptor)
  if (
    !isExecutingAttempt(operation, descriptor) ||
    !validReplyAttempt(operation, descriptor, policy)
  ) {
    return { status: 'denied' as const, code: 'subject_mismatch' as const }
  }
  const fits = () =>
    !operation.draftStage ||
    replyStageFits(
      operation.operationProfileVersion,
      now().getTime(),
      descriptor.callerDeadlineEpochMillis,
      descriptor.observedContentExpiresAtEpochMillis,
      operation.expiresAt.getTime(),
    )
  const issuedAt = now()
  const issuedAtEpochMillis = issuedAt.getTime()
  if (descriptor.callerDeadlineEpochMillis <= issuedAtEpochMillis || !fits()) {
    return { status: 'denied' as const, code: 'permit_expired' as const }
  }
  const reservation = reservationState(operation)
  if (
    reservation === 'open' ||
    reservation === 'charged' ||
    (operation.draftStage && reservation === 'released')
  ) {
    return { status: 'denied' as const, code: 'already_consumed' as const }
  }
  return {
    status: 'eligible' as const,
    operation,
    reservation,
    fits,
    issuedAt,
    issuedAtEpochMillis,
  }
}

async function reserveAttempt(
  tx: Transaction,
  descriptor: PropertyDescriptor,
  budget: AiBudgetControl,
  reservation: 'released' | 'none',
) {
  if (reservation === 'released') {
    await tx
      .update(aiOperations)
      .set(RELEASED_RESERVATION_CLEARED)
      .where(
        and(
          eq(aiOperations.id, descriptor.operationId),
          eq(aiOperations.organizationId, descriptor.organizationId),
        ),
      )
  }

  return budget.admitAiOperation(tx, {
    organizationId: descriptor.organizationId,
    propertyId: descriptor.propertyId,
    operationKey: descriptor.operationId,
    routeKey: descriptor.route,
    operationProfileVersion: descriptor.binding.operationProfileVersion,
    providerPayloadBytes: descriptor.providerPayloadByteCount,
  })
}

export function createAiExecutionAdmissionAdapter(
  input: Dependencies,
): AiExecutionAdmissionAuthority {
  const db = createDatabase(input.pool)
  const now = input.now ?? (() => new Date())
  const budget = input.budgetControl ?? createAiBudgetControl({ idGen: randomUUID, now })

  async function issueAdmission(
    tx: Transaction,
    descriptor: PropertyDescriptor,
    attempt: Extract<
      Awaited<ReturnType<typeof lockEligibleAttempt>>,
      { status: 'eligible' }
    >,
    staged: boolean,
    canSend: (() => boolean) | false | undefined,
  ) {
    const { operation, fits, issuedAt, issuedAtEpochMillis } = attempt
    // A budget lock may have consumed the remaining slack. Roll the transaction
    // back so that no window is debited and no permit escapes.
    if (canSend && !canSend()) throw new DraftStopped()
    if (!fits()) throw new StageExpired()
    // The adoption window outlives the provider request deadline on
    // purpose: it is the operator's reading time, not the call's. It can
    // never outlive the operation row, whose `expires_at` the accepting
    // transaction also checks.
    const adoptionWindowEnd =
      descriptor.route === 'reply-suggestion' && !operation.draftStage
        ? Math.min(
            issuedAtEpochMillis + AI_REPLY_ADOPTION_WINDOW_MILLIS,
            operation.expiresAt.getTime(),
          )
        : null
    await tx
      .update(aiOperations)
      .set({ updatedAt: issuedAt })
      .where(
        and(
          eq(aiOperations.id, descriptor.operationId),
          eq(aiOperations.organizationId, descriptor.organizationId),
        ),
      )
    // A time-limited manager grant can lapse while the budget lock waits
    // even though all its rows are locked. Re-read it at the last database
    // boundary. A denial rolls back the reservation with this transaction.
    if (staged && descriptor.route === 'reply-suggestion') {
      const stillCurrent = await input.currentReplyStage?.(tx, descriptor)
      if (!stillCurrent || !stillCurrent()) throw new DraftStopped()
    }
    if (!fits()) throw new StageExpired()
    return {
      status: 'admitted' as const,
      admission: mintAiExecutionAdmission(descriptor, {
        issuedAtEpochMillis,
        replyTokenExpiresAtEpochMillis: adoptionWindowEnd,
        replyDraftExpiresAtEpochMillis: adoptionWindowEnd,
      }),
    }
  }

  const authorizeProperty = (descriptor: PropertyDescriptor) =>
    db.transaction(async (tx) => {
      const policy = policyForExecution(input.runtimePolicy, descriptor)
      const capability = admissionCapability(descriptor, policy)
      if (!capability) {
        return { status: 'denied' as const, code: 'authorization_changed' as const }
      }
      // Take the live property and review fence before the operation, in the
      // same order as adoption, withdrawal and changes to the saved reply.
      const stage = descriptor.binding.replyDraftingV3
      const canSend =
        stage && descriptor.route === 'reply-suggestion'
          ? await input.currentReplyStage?.(tx, descriptor)
          : undefined
      if (stage && (!canSend || !canSend())) {
        return { status: 'denied' as const, code: 'authorization_changed' as const }
      }
      const attempt = await lockEligibleAttempt(tx, descriptor, policy, now)
      if (attempt.status === 'denied') return attempt
      const { operation, reservation, fits, issuedAt } = attempt
      const authorizationDenial = await authorizedEffectDenial(
        tx,
        operation,
        capability,
        policy,
        descriptor.redactionCountry,
      )
      if (authorizationDenial !== null) {
        return { status: 'denied' as const, code: authorizationDenial }
      }
      if (
        !(await reviewSourceHolds(
          tx,
          operation,
          capability,
          issuedAt,
          descriptor.observedContentExpiresAtEpochMillis,
        ))
      ) {
        return { status: 'denied' as const, code: 'source_mismatch' as const }
      }
      if (operation.draftStage && (!canSend || !canSend())) {
        return { status: 'denied' as const, code: 'authorization_changed' as const }
      }
      if (!fits()) return { status: 'denied' as const, code: 'permit_expired' as const }
      const admitted = await reserveAttempt(tx, descriptor, budget, reservation)
      if (!admitted.ok) {
        return { status: 'denied' as const, code: budgetDenial(admitted.code) }
      }
      return issueAdmission(tx, descriptor, attempt, !!stage, canSend)
    })

  return Object.freeze({
    authorize: async (descriptor) =>
      // The synthetic canary has no operation row to admit against.
      descriptor.subjectKind === 'property'
        ? authorizeProperty(descriptor).catch((error: unknown) => {
            if (error instanceof DraftStopped)
              return { status: 'denied' as const, code: 'authorization_changed' as const }
            if (error instanceof StageExpired)
              return { status: 'denied' as const, code: 'permit_expired' as const }
            throw error
          })
        : { status: 'denied' as const, code: 'canary_not_eligible' as const },

    settle: async (permit, outcome) => {
      if (
        !aiSettlementRequestSchema.shape.operationId.safeParse(permit.operationId).success
      ) {
        return { status: 'denied', code: 'settlement_conflict' }
      }
      return db.transaction(async (tx) => {
        const [operation] = await tx
          .select({
            id: aiOperations.id,
            state: aiOperations.state,
            executionAttempt: aiOperations.executionAttempt,
            executionPermitId: aiOperations.executionPermitId,
            providerId: aiOperations.providerId,
            draftStage: aiOperations.draftStage,
            draftDeadlineEpochMillis: aiOperations.draftDeadlineEpochMillis,
            costWindowId: aiOperations.costWindowId,
            reservedMicros: aiOperations.reservedMicros,
            actualMicros: aiOperations.actualMicros,
            budgetSettledAt: aiOperations.budgetSettledAt,
          })
          .from(aiOperations)
          .where(eq(aiOperations.id, permit.operationId))
          .limit(1)
          .for('update')
        if (!operation) {
          return {
            status: 'denied' as const,
            code: 'permit_unknown' as AiSettlementDenialCode,
          }
        }
        if (
          operation.executionPermitId !== permit.permitId ||
          operation.executionAttempt !== permit.attemptNumber
        ) {
          return { status: 'denied' as const, code: 'permit_mismatch' as const }
        }
        // One admission holds one open reservation, and settling closes it. A
        // reservation never opened has nothing to settle; one already closed
        // (settled here, or charged by the reaper) is not settled twice.
        const reservation = reservationState(operation)
        if (reservation === 'none') {
          return { status: 'denied' as const, code: 'permit_not_consumed' as const }
        }
        if (reservation !== 'open') {
          return { status: 'denied' as const, code: 'settlement_conflict' as const }
        }
        const parsed = aiSettlementRequestSchema.safeParse({
          ...outcome,
          operationId: permit.operationId,
          permitId: permit.permitId,
          attemptNumber: permit.attemptNumber,
        })
        if (!parsed.success) {
          return { status: 'denied' as const, code: 'settlement_conflict' as const }
        }
        const request = parsed.data
        if (
          (request.replyRepairFaults && operation.draftStage !== 'write') ||
          (operation.draftStage &&
            (request.disposition === 'success' ||
              request.disposition === 'no_dispatch') &&
            request.reportedDisposition !== request.disposition)
        ) {
          return { status: 'denied' as const, code: 'settlement_conflict' as const }
        }
        // Price from the stored provider, never a caller-supplied catalogue.
        // A provider with no price list settles nothing.
        const pricing = priceCatalogueOfProvider(operation.providerId)
        if (pricing === null && request.disposition !== 'no_dispatch') {
          return { status: 'denied' as const, code: 'settlement_conflict' as const }
        }
        const cost = settledCost(request, operation.reservedMicros, pricing)
        if (!Number.isSafeInteger(cost) || cost > operation.reservedMicros) {
          return { status: 'denied' as const, code: 'settlement_conflict' as const }
        }
        await budget.settleAiOperation(tx, request.operationId, cost)
        const settledAtEpochMillis = now().getTime()
        if (operation.draftStage) {
          const eligible =
            operation.state === 'executing' &&
            operation.draftDeadlineEpochMillis !== null &&
            settledAtEpochMillis < operation.draftDeadlineEpochMillis &&
            request.replyRepairFaults
          await tx
            .update(aiOperations)
            .set({
              draftSettlement: stageSettlement(request),
              ...(eligible
                ? {
                    state: 'failed' as const,
                    failureCode: 'output_invalid' as const,
                    draftEligibleFaults: eligible,
                    updatedAt: new Date(settledAtEpochMillis),
                  }
                : {}),
            })
            .where(eq(aiOperations.id, operation.id))
        }
        return {
          status: 'settled' as const,
          receipt: {
            version: 'ai-settlement-receipt-v1' as const,
            operationId: request.operationId,
            permitId: request.permitId,
            attemptNumber: request.attemptNumber,
            disposition: request.disposition,
            reportedDisposition: request.reportedDisposition,
            usageKnown: request.usageKnown,
            providerRetryable: request.providerRetryable,
            inputTokens: request.inputTokens,
            cachedInputTokens: request.cachedInputTokens,
            outputTokens: request.outputTokens,
            reasoningTokens: request.reasoningTokens,
            costMicros: cost,
            settledAtEpochMillis,
            settlementState: settlementState(request.disposition),
          },
        }
      })
    },
  })
}
