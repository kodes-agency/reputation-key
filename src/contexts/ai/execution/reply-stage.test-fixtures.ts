import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { createDatabase, getDb } from '#/shared/db'
import { getPool } from '#/shared/db/pool'
import { aiOperations } from '#/shared/db/schema'
import { seedStageReview } from './reply-stage-source.test-fixtures'
import { organizationId, propertyId, userId, reviewId } from '#/shared/domain/ids'
import {
  type ReplyStage,
  type ReplyDraftingV3Binding,
} from '#/shared/domain/reply-drafting-v3'
import {
  syntheticStagePolicy,
  stageRequest,
} from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { trialPreparer } from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { createAiOperationStoreAdapter } from './ai-operation-store.adapter.server'
import { createAiExecutionAdmissionAdapter } from './ai-execution-admission.adapter.server'
import { replyStageKeys } from './reply-stage-claims.server'
import type { AiExecutionBinding } from '../domain/types'
import type {
  AiOperationRecord,
  AiOperationStorePort,
} from './ai-operation-store.port.server'
import type { ReplyStageRequest } from '#/shared/ai-gateway/ai-gateway-transport-contract'

export async function stageDatabaseFixture(
  name: string,
  sourceLifetimeMillis = 600_000,
  sample?: { text?: string; rating?: number; languageCode?: string },
  pool?: ReturnType<typeof getPool>,
) {
  const db = pool ? createDatabase(pool) : getDb()
  const org = organizationId('stage-' + name),
    property = propertyId(randomUUID()),
    actor = userId('stage-' + name + '-actor'),
    review = reviewId(randomUUID())
  const start = Date.now() - 1_000
  let time = start
  const now = () => time
  const nowDate = () => new Date(time)
  const { fixture, identity, providerLineage, source, expires, provenance, stopFence } =
    await seedStageReview(db, {
      org,
      property,
      actor,
      review,
      start,
      sourceLifetimeMillis,
      baseReplyStateRevision: 0,
      sample,
    })
  const version = randomUUID()
  const policy = syntheticStagePolicy
  const operations = createAiOperationStoreAdapter(db, randomUUID, policy)
  function claim(
    stage: ReplyStage = 'classify',
    parent?: AiOperationRecord,
    changes: Partial<ReplyDraftingV3Binding> = {},
  ): Parameters<AiOperationStorePort['claim']>[0] {
    const previous = parent?.binding.replyDraftingV3
    const input = stageRequest(stage)
    const v3: ReplyDraftingV3Binding = {
      ...input.binding.replyDraftingV3!,
      requestKey: previous?.requestKey ?? randomUUID(),
      replyInputVersion: version,
      decisionId: previous?.decisionId ?? randomUUID(),
      deadlineEpochMillis: previous?.deadlineEpochMillis ?? start + 70_000,
      classifierOperationId:
        stage === 'repair'
          ? (previous?.classifierOperationId ?? null)
          : (parent?.id ?? null),
      repairParentOperationId: stage === 'repair' ? parent!.id : null,
      ...changes,
    }
    const binding = {
      ...input.binding,
      reviewedAtEpochMillis: start,
      stopFence,
      authorizationLineageId: fixture.authorizationLineageId,
      replyDraftingV3: v3,
    } as AiExecutionBinding
    return {
      identity,
      binding,
      sourceProvenance: provenance,
      providerLineage,
      nowEpochMillis: time,
      expiresAtEpochMillis: expires,
      ...replyStageKeys(identity, binding),
    }
  }
  const execute = async (operation: AiOperationRecord) => {
    const claimed = await operations.claimExecution({
      operationId: operation.id,
      organizationId: org,
      expectedAttempt: 1,
      nowEpochMillis: time,
      replyStage: {
        decisionId: operation.binding.replyDraftingV3!.decisionId,
        interactive: true,
      },
    })
    if (!claimed) throw new Error('No attempt')
    return claimed
  }
  function request(operation: AiOperationRecord): ReplyStageRequest {
    const v3 = operation.binding.replyDraftingV3!
    const input = stageRequest(v3.stage)
    return {
      ...input,
      organizationId: org,
      propertyId: property,
      actorId: actor,
      internalSubjectId: review,
      operationId: operation.id,
      permitId: operation.executionPermitId!,
      source: { ...input.source, reviewedAtEpochMillis: start },
      binding: operation.binding as ReplyStageRequest['binding'],
      deadlineEpochMillis: v3.deadlineEpochMillis,
      observedContentExpiresAtEpochMillis: expires,
    }
  }
  const descriptor = (operation: AiOperationRecord) =>
    trialPreparer('en', now).prepare(request(operation)).invocation.descriptor
  const row = async (id: string) =>
    (await db.select().from(aiOperations).where(eq(aiOperations.id, id)))[0]!
  const authorityForVersion = (expectedInput: string) =>
    createAiExecutionAdmissionAdapter({
      pool: pool ?? getPool(),
      now: nowDate,
      runtimePolicy: policy,
      currentReplyStage: async (_tx, d) => () =>
        d.binding.replyDraftingV3?.replyInputVersion === expectedInput &&
        d.actorId === actor,
    })
  return {
    db,
    org,
    property,
    actor,
    review,
    identity,
    operations,
    authority: authorityForVersion(version),
    authorityForVersion,
    claim,
    execute,
    request,
    descriptor,
    row,
    now,
    nowDate,
    start,
    expires,
    source,
    version,
    fixture,
    policy,
    advance: (ms: number) => {
      time += ms
    },
    setTime: (ms: number) => {
      time = ms
    },
  }
}
