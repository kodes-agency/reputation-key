import { replyDynamicDeveloperBytes } from '#/shared/reply/request'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import {
  aiExecutionControlHeads,
  aiOperations,
  aiOrganizationCostWindows,
} from '#/shared/db/schema'
import {
  AI_OPERATION_PROFILES,
  AI_PROVIDER_DEPLOYMENT_PROFILE,
  type AiOperationProfile,
} from '#/shared/ai-operation/ai-operation-profiles'
import { operationProviderPairing } from '#/shared/ai-operation/ai-operation-provider-pairings'
import { REPLY_DRAFTING_V3 } from '#/shared/domain/reply-drafting-v3'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import { openAiAttestationOf } from '#/shared/ai-provider-profile/ai-openai-provider-attestation'
import {
  providerRequestProfileOf,
  type AiOperationProviderPairing,
} from '#/shared/ai-provider-profile/ai-provider-attestations'
import {
  AI_PROVIDER_IDS,
  type AiProviderId,
} from '#/shared/ai-provider-profile/ai-provider-ids'
import {
  maximumCostMicrosWith,
  type AiProviderPriceCatalogue,
} from '#/shared/ai-provider-profile/ai-provider-pricing'
import { priceCatalogueOfProvider } from '#/shared/ai-provider-profile/ai-provider-pricing-registry'

export type AiBudgetTx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type AiBudgetAdmissionInput = Readonly<{
  organizationId: string
  propertyId: string
  operationKey: string
  routeKey: string
  /**
   * The operation profile the operation runs under. Absent means the first profile
   * of the route, which is the only one a route has until review-analysis v3 is
   * activated.
   */
  operationProfileVersion?: string
  providerPayloadBytes: number
}>

export type AiBudgetAdmissionResult =
  | Readonly<{ ok: true; operationId: string; reservedMicros: number }>
  | Readonly<{
      ok: false
      code:
        | 'kill_switch'
        | 'budget_exhausted'
        | 'capability_unavailable'
        | 'already_reserved'
    }>

export type AiBudgetControl = Readonly<{
  admitAiOperation(
    tx: AiBudgetTx,
    input: AiBudgetAdmissionInput,
  ): Promise<AiBudgetAdmissionResult>
  settleAiOperation(
    tx: AiBudgetTx,
    operationId: string,
    actualMicros: number,
  ): Promise<void>
  reapStaleReservations(tx: AiBudgetTx): Promise<number>
}>

/**
 * Budget control no longer rate-limits. Per-minute and in-flight capacity is
 * admitted once, atomically and per lane, by the AI context before an
 * operation's execution attempt is claimed (ADR 0058); by the time a request
 * reaches this gateway it has already been admitted. What remains here is the
 * provider kill switch and the organization's monthly cost reservation.
 */
type AiBudgetDependencies = Readonly<{
  idGen: () => string
  now: () => Date
}>

export const ORGANIZATION_MONTHLY_CAP_MICROS = 50_000_000
const RESERVATION_TTL_INTERVAL = '15 minutes'

function profileForRoute(
  routeKey: string,
  operationProfileVersion?: string,
): AiOperationProfile | undefined {
  return AI_OPERATION_PROFILES.find(
    (profile) =>
      profile.sourceRoute === routeKey &&
      profile.capability !== null &&
      (operationProfileVersion === undefined ||
        profile.profileVersion === operationProfileVersion),
  )
}

/**
 * What an operation may cost, priced by the provider it was claimed under and from
 * that provider's own static token figure. An operation that records no provider is
 * a v2 operation: OpenAI's price list and its profile's own figure, as before. A
 * provider with no price list or no pairing for the profile cannot be reserved.
 */
function reservationFor(
  profile: NonNullable<ReturnType<typeof profileForRoute>>,
  providerId: string | null,
  providerPayloadBytes: number,
): number | null {
  const pricing = priceCatalogueOfProvider(providerId)
  if (pricing === null) return null
  if (providerId === null) {
    return maximumCostMicrosWith(
      pricing,
      {
        ...profile,
        staticTokenBearingBytes:
          profile.staticTokenBearingBytes +
          replyDynamicDeveloperBytes(profile.profileVersion),
      },
      providerPayloadBytes,
    )
  }
  if (!(AI_PROVIDER_IDS as readonly string[]).includes(providerId)) return null
  const pairing = operationProviderPairing(
    profile.profileVersion,
    providerId as AiProviderId,
  )
  if (pairing === null) return null
  return maximumCostMicrosWith(
    pricing,
    {
      staticTokenBearingBytes:
        pairing.staticTokenBearing.bytes +
        replyDynamicDeveloperBytes(profile.profileVersion),
      maxOutputTokens: profile.maxOutputTokens,
    },
    providerPayloadBytes,
  )
}

/**
 * What a new reply stage operation records about the request it may make. Every
 * column is pre-existing; the operation store writes them at claim.
 */
export type ReplyStageLineage = Readonly<{
  operationProfileVersion: string | null
  capabilityRuntimeProfileVersion: string | null
  providerDeploymentProfileVersion: string | null
  providerId: string | null
  providerModel: string | null
  providerRequestProfileVersion: string | null
  providerRequestProfileDigest: string | null
}>

/** Money one reply stage reserves, and what else must fit beside it without being reserved. */
export type ReplyStageMoney = Readonly<{
  reservedMicros: number
  headroomMicros: number
}>

const REPLY_STAGE_OPERATIONS: ReadonlySet<string> = new Set([
  REPLY_DRAFTING_V3.classifier.operation,
  REPLY_DRAFTING_V3.writer.operation,
])

function isReplyStageOperation(profileVersion: string | null | undefined): boolean {
  return typeof profileVersion === 'string' && REPLY_STAGE_OPERATIONS.has(profileVersion)
}

/**
 * The deployed pairing and sealed price a reply stage runs under, from the
 * operation's own recorded lineage, or null. Nothing defaults: the profile,
 * runtime, deployment, provider, model, request profile and attestation digest
 * must each be recorded and match the one the served deployment names, and the
 * registry's price must be the price that attestation seals. The reply stages
 * are attested for OpenAI alone; any other provider has no attestation here.
 */
function deployedReplyStage(
  profile: AiOperationProfile,
  lineage: ReplyStageLineage,
): Readonly<{
  pricing: AiProviderPriceCatalogue
  pairing: AiOperationProviderPairing
}> | null {
  if (
    lineage.operationProfileVersion !== profile.profileVersion ||
    lineage.capabilityRuntimeProfileVersion !== profile.capabilityRuntimeProfileVersion ||
    lineage.providerDeploymentProfileVersion !==
      profile.providerDeploymentProfileVersion ||
    profile.providerDeploymentProfileVersion !==
      AI_PROVIDER_DEPLOYMENT_PROFILE.profileVersion ||
    lineage.providerId !== 'openai'
  ) {
    return null
  }
  const providerId: AiProviderId = lineage.providerId
  const attestation = openAiAttestationOf(profile)
  const pairing = operationProviderPairing(profile.profileVersion, providerId)
  const request = providerRequestProfileOf(attestation)
  const pricing = priceCatalogueOfProvider(providerId)
  if (
    pairing === null ||
    pairing.attestationDigest !== attestation.digest ||
    AI_PROVIDER_DEPLOYMENT_PROFILE.providers[providerId] !== attestation.digest ||
    lineage.providerModel !== request.model ||
    lineage.providerRequestProfileVersion !== request.version ||
    lineage.providerRequestProfileDigest !== request.digest ||
    pricing === null ||
    pricing.modelSnapshot !== attestation.model ||
    canonicalizeRfc8785(pricing) !== canonicalizeRfc8785(attestation.pricing)
  ) {
    return null
  }
  return { pricing, pairing }
}

function replyStageMaximum(
  profile: AiOperationProfile,
  deployed: NonNullable<ReturnType<typeof deployedReplyStage>>,
  providerPayloadBytes: number,
): number {
  return maximumCostMicrosWith(
    deployed.pricing,
    {
      staticTokenBearingBytes:
        deployed.pairing.staticTokenBearing.bytes +
        replyDynamicDeveloperBytes(profile.profileVersion),
      maxOutputTokens: profile.maxOutputTokens,
    },
    providerPayloadBytes,
  )
}

/**
 * The money a new reply stage reserves and the headroom its admission requires.
 * A writer or repair reserves its own maximum and needs nothing more. A
 * classifier reserves its own maximum and additionally requires room for the
 * full approved first writer maximum (the writer's pairing, its dynamic
 * instructions and its whole payload limit), priced under the classifier's own
 * recorded provider lineage, so a classification that could never be written is
 * refused before it spends. The writer is not reserved: it competes again at its
 * own admission. Null when either stage has no deployed, priced pairing.
 */
export function replyStageMoney(
  profile: AiOperationProfile,
  lineage: ReplyStageLineage,
  providerPayloadBytes: number,
): ReplyStageMoney | null {
  if (!isReplyStageOperation(profile.profileVersion)) return null
  const deployed = deployedReplyStage(profile, lineage)
  if (deployed === null) return null
  const reservedMicros = replyStageMaximum(profile, deployed, providerPayloadBytes)
  if (profile.profileVersion !== REPLY_DRAFTING_V3.classifier.operation) {
    return { reservedMicros, headroomMicros: 0 }
  }
  const writer = AI_OPERATION_PROFILES.find(
    (candidate) => candidate.profileVersion === REPLY_DRAFTING_V3.writer.operation,
  )
  if (writer === undefined || writer.sourceRoute !== profile.sourceRoute) return null
  const writerDeployed = deployedReplyStage(writer, {
    ...lineage,
    operationProfileVersion: writer.profileVersion,
  })
  if (writerDeployed === null) return null
  return {
    reservedMicros,
    headroomMicros: replyStageMaximum(
      writer,
      writerDeployed,
      writer.providerPayloadByteLimit,
    ),
  }
}

/**
 * What one admission reserves and what the window must hold beside it. A new
 * reply stage is priced only from its exact recorded lineage (the requested
 * version must be stated and match the row); anything else keeps the legacy
 * pricing unchanged.
 */
function admissionMoney(
  profile: AiOperationProfile,
  requestedProfileVersion: string | undefined,
  operation: ReplyStageLineage,
  providerPayloadBytes: number,
): ReplyStageMoney | null {
  if (
    isReplyStageOperation(profile.profileVersion) ||
    isReplyStageOperation(operation.operationProfileVersion)
  ) {
    return requestedProfileVersion === profile.profileVersion
      ? replyStageMoney(profile, operation, providerPayloadBytes)
      : null
  }
  const reservedMicros = reservationFor(
    profile,
    operation.providerId,
    providerPayloadBytes,
  )
  return reservedMicros === null ? null : { reservedMicros, headroomMicros: 0 }
}

export function createAiBudgetControl(
  dependencies: AiBudgetDependencies,
): AiBudgetControl {
  return Object.freeze({
    async admitAiOperation(tx, input) {
      const profile = profileForRoute(input.routeKey, input.operationProfileVersion)
      if (!profile || !profile.capability)
        return { ok: false, code: 'capability_unavailable' }
      if (
        !Number.isSafeInteger(input.providerPayloadBytes) ||
        input.providerPayloadBytes < 0 ||
        input.providerPayloadBytes > profile.providerPayloadByteLimit
      ) {
        return { ok: false, code: 'capability_unavailable' }
      }

      const [operation] = await tx
        .select({
          id: aiOperations.id,
          command: aiOperations.command,
          capability: aiOperations.capability,
          providerId: aiOperations.providerId,
          reservedMicros: aiOperations.reservedMicros,
          costWindowId: aiOperations.costWindowId,
          operationProfileVersion: aiOperations.operationProfileVersion,
          capabilityRuntimeProfileVersion: aiOperations.capabilityRuntimeProfileVersion,
          providerDeploymentProfileVersion: aiOperations.providerDeploymentProfileVersion,
          providerModel: aiOperations.providerModel,
          providerRequestProfileVersion: aiOperations.providerRequestProfileVersion,
          providerRequestProfileDigest: aiOperations.providerRequestProfileDigest,
        })
        .from(aiOperations)
        .where(
          and(
            eq(aiOperations.id, input.operationKey),
            eq(aiOperations.organizationId, input.organizationId),
            eq(aiOperations.propertyId, input.propertyId),
          ),
        )
        .limit(1)
        .for('update')
      if (
        !operation ||
        operation.command !== profile.command ||
        operation.capability !== profile.capability
      ) {
        return { ok: false, code: 'capability_unavailable' }
      }
      // One reservation per operation. A released one is cleared by the
      // admission authority before the next attempt is reserved; anything else
      // still holds or has spent the operation's budget.
      if (operation.costWindowId !== null) return { ok: false, code: 'already_reserved' }

      const controlKeys = [
        'global',
        `provider:${profile.providerDeploymentProfileVersion}`,
        `capability:${profile.capability}`,
      ]
      const controls = await tx
        .select({
          scopeKey: aiExecutionControlHeads.scopeKey,
          executionState: aiExecutionControlHeads.executionState,
          admissionState: aiExecutionControlHeads.admissionState,
        })
        .from(aiExecutionControlHeads)
        .where(inArray(aiExecutionControlHeads.scopeKey, controlKeys))
      if (
        controls.length !== controlKeys.length ||
        controls.some(
          (control) =>
            control.executionState !== 'enabled' ||
            control.admissionState !== 'accepting',
        )
      ) {
        return { ok: false, code: 'kill_switch' }
      }

      const money = admissionMoney(
        profile,
        input.operationProfileVersion,
        operation,
        input.providerPayloadBytes,
      )
      if (money === null) return { ok: false, code: 'capability_unavailable' }
      const { reservedMicros } = money
      const requiredMicros = reservedMicros + money.headroomMicros
      if (!Number.isSafeInteger(requiredMicros)) {
        return { ok: false, code: 'capability_unavailable' }
      }
      const now = dependencies.now()
      const startsAt = sql<Date>`date_trunc('month', ${now}::timestamptz)`
      const windowId = dependencies.idGen()
      await tx
        .insert(aiOrganizationCostWindows)
        .values({
          id: windowId,
          organizationId: input.organizationId,
          windowStart: startsAt,
          capMicros: ORGANIZATION_MONTHLY_CAP_MICROS,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: [
            aiOrganizationCostWindows.organizationId,
            aiOrganizationCostWindows.windowStart,
          ],
        })

      const [window] = await tx
        .update(aiOrganizationCostWindows)
        .set({
          reservedMicros: sql`${aiOrganizationCostWindows.reservedMicros} + ${reservedMicros}`,
          updatedAt: now,
        })
        .where(
          and(
            eq(aiOrganizationCostWindows.organizationId, input.organizationId),
            eq(aiOrganizationCostWindows.windowStart, startsAt),
            // One statement under the window's row lock: the reservation and any
            // required headroom must fit together, but only the reservation is taken.
            sql`${aiOrganizationCostWindows.reservedMicros} + ${aiOrganizationCostWindows.settledMicros} + ${requiredMicros} <= ${aiOrganizationCostWindows.capMicros}`,
          ),
        )
        .returning({ id: aiOrganizationCostWindows.id })
      if (!window) return { ok: false, code: 'budget_exhausted' }

      await tx
        .update(aiOperations)
        .set({
          routeKey: input.routeKey,
          costWindowId: window.id,
          reservedMicros,
          budgetReservedAt: now,
          updatedAt: now,
        })
        .where(eq(aiOperations.id, operation.id))
      return { ok: true, operationId: operation.id, reservedMicros }
    },

    async settleAiOperation(tx, operationId, actualMicros) {
      if (!Number.isSafeInteger(actualMicros) || actualMicros < 0) {
        throw new RangeError('AI actual cost must be a nonnegative safe integer')
      }
      const [operation] = await tx
        .select({
          costWindowId: aiOperations.costWindowId,
          reservedMicros: aiOperations.reservedMicros,
          actualMicros: aiOperations.actualMicros,
          budgetSettledAt: aiOperations.budgetSettledAt,
        })
        .from(aiOperations)
        .where(eq(aiOperations.id, operationId))
        .limit(1)
        .for('update')
      if (!operation?.costWindowId || operation.reservedMicros <= 0) {
        throw new Error('AI operation has no active budget reservation')
      }
      if (operation.budgetSettledAt !== null) {
        if (operation.actualMicros !== actualMicros) {
          throw new Error('AI operation was settled with a different cost')
        }
        return
      }
      if (actualMicros > operation.reservedMicros) {
        throw new Error('AI actual cost exceeds the reserved maximum')
      }
      const now = dependencies.now()
      const [window] = await tx
        .update(aiOrganizationCostWindows)
        .set({
          reservedMicros: sql`${aiOrganizationCostWindows.reservedMicros} - ${operation.reservedMicros}`,
          settledMicros: sql`${aiOrganizationCostWindows.settledMicros} + ${actualMicros}`,
          updatedAt: now,
        })
        .where(
          and(
            eq(aiOrganizationCostWindows.id, operation.costWindowId),
            sql`${aiOrganizationCostWindows.reservedMicros} >= ${operation.reservedMicros}`,
            sql`${aiOrganizationCostWindows.settledMicros} + ${actualMicros} <= ${aiOrganizationCostWindows.capMicros}`,
          ),
        )
        .returning({ id: aiOrganizationCostWindows.id })
      if (!window) throw new Error('AI budget window could not settle reservation')
      await tx
        .update(aiOperations)
        .set({ actualMicros, budgetSettledAt: now, updatedAt: now })
        .where(
          and(eq(aiOperations.id, operationId), isNull(aiOperations.budgetSettledAt)),
        )
    },

    reapStaleReservations: reapStaleAiReservations,
  })
}

/**
 * Settle reservations whose operation never settled within the TTL. Every
 * reservation is taken by the admission that may dispatch on it, so its usage is
 * unknown and it costs its reserved maximum. Reads the database clock so the
 * recovery fence, which ages rows with `clock_timestamp()` before calling this,
 * and the reaper job agree on what "stale" means.
 */
export async function reapStaleAiReservations(tx: AiBudgetTx): Promise<number> {
  const operations = await tx
    .select({
      id: aiOperations.id,
      costWindowId: aiOperations.costWindowId,
      reservedMicros: aiOperations.reservedMicros,
    })
    .from(aiOperations)
    .where(
      and(
        isNull(aiOperations.budgetSettledAt),
        sql`${aiOperations.budgetReservedAt} <= clock_timestamp() - ${RESERVATION_TTL_INTERVAL}::interval`,
        sql`${aiOperations.reservedMicros} > 0`,
      ),
    )
    .for('update', { skipLocked: true })

  for (const operation of operations) {
    if (!operation.costWindowId) continue
    const actualMicros = operation.reservedMicros
    const [released] = await tx
      .update(aiOrganizationCostWindows)
      .set({
        reservedMicros: sql`${aiOrganizationCostWindows.reservedMicros} - ${operation.reservedMicros}`,
        settledMicros: sql`${aiOrganizationCostWindows.settledMicros} + ${actualMicros}`,
        updatedAt: sql`clock_timestamp()`,
      })
      .where(
        and(
          eq(aiOrganizationCostWindows.id, operation.costWindowId),
          sql`${aiOrganizationCostWindows.reservedMicros} >= ${operation.reservedMicros}`,
        ),
      )
      .returning({ id: aiOrganizationCostWindows.id })
    if (!released) throw new Error('AI stale reservation window is inconsistent')
    await tx
      .update(aiOperations)
      .set({
        actualMicros,
        budgetSettledAt: sql`clock_timestamp()`,
        draftSettlement: sql`CASE WHEN ${aiOperations.draftStage} IS NOT NULL THEN 'ambiguous' END`,
        updatedAt: sql`clock_timestamp()`,
      })
      .where(and(eq(aiOperations.id, operation.id), isNull(aiOperations.budgetSettledAt)))
  }
  return operations.length
}
