import { and, eq, sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { aiOperations } from '#/shared/db/schema'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import {
  boundReplyStage,
  REPLY_DRAFTING_V3,
  replyStageFits,
  type ReplyDraftingV3Binding,
} from '#/shared/domain/reply-drafting-v3'
import { digestOf } from '#/shared/ai-operation/ai-digest'
import { OPENAI_PROVIDER_ATTESTATION_V1 } from '#/shared/ai-provider-profile/ai-openai-provider-attestation'
import { providerRequestProfileOf } from '#/shared/ai-provider-profile/ai-provider-attestations'
import {
  isServedAiExecution,
  type AiRuntimePolicy,
} from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import type { AiOperationIdentity, AiExecutionBinding } from '../domain/types'
import { parseAiExecutionBinding } from '../domain/rules'
import { mapOperation, sameLineage } from './ai-operation-row.server'
import type {
  AiOperationStorePort,
  AiOperationClaim,
} from './ai-operation-store.port.server'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
type Claim = Parameters<AiOperationStorePort['claim']>[0]
type Row = typeof aiOperations.$inferSelect
const profile = providerRequestProfileOf(OPENAI_PROVIDER_ATTESTATION_V1)

export const REPLY_STAGE_PROVIDER = Object.freeze({
  providerId: 'openai' as const,
  model: profile.model,
  requestProfileVersion: profile.version,
  requestProfileDigest: profile.digest,
})

/** The choice of stage, time and random decision belong to the elected owner.
 * They cannot split one action into multiple chargeable roots. */
function requestScope(identity: AiOperationIdentity, binding: AiExecutionBinding) {
  const { replyDraftingV3, operationProfileVersion: _operation, ...common } = binding
  if (identity.command !== 'reply' || !replyDraftingV3)
    throw new TypeError('Expected reply stage identity')
  const { requestKey, replyInputVersion, intentDigest } = replyDraftingV3
  return { identity, common, requestKey, replyInputVersion, intentDigest }
}

export function replyStageKeys(
  identity: AiOperationIdentity,
  binding: AiExecutionBinding,
) {
  const scope = requestScope(identity, binding)
  return {
    idempotencyKey: binding.replyDraftingV3!.stage + ':' + scope.requestKey,
    requestFingerprint: digestOf('repkey-reply-request-v3\0', scope),
  }
}

export function replyRequestActorScope(identity: AiOperationIdentity) {
  return digestOf('repkey-reply-actor-v3\0', [identity.organizationId, identity.actorId])
}

export function replyStageInsertionValues(stage: ReplyDraftingV3Binding | undefined) {
  if (!stage) return {}
  return {
    draftRequestKey: stage.requestKey,
    draftStage: stage.stage,
    draftIsFirst: stage.stage === 'classify',
    draftDecisionId: stage.decisionId,
    draftIntentDigest: stage.intentDigest,
    replyInputVersion: stage.replyInputVersion,
    draftDeadlineEpochMillis: stage.deadlineEpochMillis,
    draftClassifierOperationId: stage.classifierOperationId,
    repairParentOperationId: stage.repairParentOperationId,
    draftStyleDigest: stage.styleDigest,
    draftRepairFaults: stage.stage === 'repair' ? stage.repairFaults : null,
  }
}

function sameRequest(row: Row, input: Claim): boolean {
  const operation = mapOperation(row)
  return (
    operation.requestFingerprint === input.requestFingerprint &&
    canonicalizeRfc8785(requestScope(operation.identity, operation.binding)) ===
      canonicalizeRfc8785(requestScope(input.identity, input.binding)) &&
    row.sourceDigest === input.sourceProvenance?.digest &&
    row.sourceByteCount === input.sourceProvenance.byteCount &&
    sameLineage(operation.providerLineage, input.providerLineage)
  )
}

function verifiedParent(
  writer: Row | undefined,
  metadata: ReplyDraftingV3Binding,
  input: Claim,
): boolean {
  return (
    !!writer &&
    writer.id === metadata.repairParentOperationId &&
    writer.draftStage === 'write' &&
    writer.state === 'failed' &&
    writer.failureCode === 'output_invalid' &&
    writer.draftSettlement === 'known_output_invalid' &&
    writer.budgetSettledAt !== null &&
    writer.actualMicros !== null &&
    writer.executionAttempt === 1 &&
    writer.draftClassifierOperationId === metadata.classifierOperationId &&
    writer.draftDecisionId === metadata.decisionId &&
    writer.draftStyleDigest === metadata.styleDigest &&
    writer.draftDeadlineEpochMillis === metadata.deadlineEpochMillis &&
    canonicalizeRfc8785(writer.draftEligibleFaults) ===
      canonicalizeRfc8785(metadata.repairFaults) &&
    sameRequest(writer, input)
  )
}

function validPredecessors(root: Row, writer: Row | undefined, input: Claim) {
  const metadata = input.binding.replyDraftingV3!
  return (
    root.draftStage === 'classify' &&
    root.draftIsFirst &&
    root.id === metadata.classifierOperationId &&
    root.draftDecisionId === metadata.decisionId &&
    root.draftDeadlineEpochMillis === metadata.deadlineEpochMillis &&
    root.expiresAt.getTime() === input.expiresAtEpochMillis &&
    root.state === 'succeeded' &&
    root.executionAttempt === 1 &&
    root.draftSettlement === 'known_success' &&
    root.budgetSettledAt !== null &&
    root.actualMicros !== null &&
    (metadata.stage !== 'repair' || verifiedParent(writer, metadata, input))
  )
}

/** The lock serialises the tuple, never the chosen property, source or decision route.
 * Compare the exact scope after locking. A hash collision can only make another request wait. */
export async function claimReplyStage(
  tx: Tx,
  input: Claim,
  policy: AiRuntimePolicy,
  insert: () => Promise<Row | undefined>,
): Promise<AiOperationClaim> {
  const { identity, binding } = input
  if (
    identity.command !== 'reply' ||
    !boundReplyStage(binding) ||
    !isServedAiExecution(binding, policy) ||
    parseAiExecutionBinding(binding).isErr() ||
    input.normalization ||
    input.vocabularyHints ||
    !sameLineage(input.providerLineage, REPLY_STAGE_PROVIDER) ||
    !input.sourceProvenance ||
    input.sourceProvenance.byteCount > REPLY_DRAFTING_V3.sourceBytes
  )
    throw new TypeError('Reply stage unavailable')
  const metadata = binding.replyDraftingV3
  const keys = replyStageKeys(identity, binding)
  if (
    keys.idempotencyKey !== input.idempotencyKey ||
    keys.requestFingerprint !== input.requestFingerprint
  )
    throw new TypeError('Invalid reply stage key')
  const tuple = canonicalizeRfc8785([
    'repkey-reply-v3',
    identity.organizationId,
    identity.actorId,
    metadata.requestKey,
  ])
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${tuple},0))`)
  const read = () =>
    tx
      .select()
      .from(aiOperations)
      .where(
        and(
          eq(aiOperations.idempotencyScope, replyRequestActorScope(identity)),
          eq(aiOperations.organizationId, identity.organizationId),
          eq(aiOperations.actorUserId, identity.actorId),
          eq(aiOperations.draftRequestKey, metadata.requestKey),
        ),
      )
      .orderBy(
        sql`CASE ${aiOperations.draftStage} WHEN 'classify' THEN 0 WHEN 'write' THEN 1 ELSE 2 END`,
      )
      .for('update')
  const decide = (rows: Row[]): AiOperationClaim | null => {
    const [root] = rows
    if (!root) {
      if (metadata.stage !== 'classify') throw new Error('No classifier for this request')
      return null
    }
    const conflict = { status: 'conflict' as const, operation: mapOperation(root) }
    if (!sameRequest(root, input) || !root.draftIsFirst || rows.length > 3)
      return conflict
    if (metadata.stage === 'classify')
      return { status: 'replayed', operation: conflict.operation }
    const writer = rows.find((row) => row.draftStage === 'write')
    if (!validPredecessors(root, writer, input)) return conflict
    const existing = rows.find((row) => row.draftStage === metadata.stage)
    if (!existing) return null
    const operation = mapOperation(existing)
    return sameRequest(existing, input) &&
      canonicalizeRfc8785(operation.binding) === canonicalizeRfc8785(binding)
      ? { status: 'replayed', operation }
      : conflict
  }
  const elected = decide(await read())
  if (elected) return elected
  if (
    !replyStageFits(
      binding.operationProfileVersion,
      input.nowEpochMillis,
      metadata.deadlineEpochMillis,
      input.expiresAtEpochMillis,
      metadata.deadlineEpochMillis,
    )
  )
    throw new Error('Reply deadline elapsed')
  const row = await insert()
  if (row) return { status: 'created', operation: mapOperation(row) }
  const winner = decide(await read())
  if (!winner) throw new Error('Reply stage conflict has no matching owner')
  return winner
}
