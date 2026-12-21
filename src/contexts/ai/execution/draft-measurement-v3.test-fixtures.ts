// Synthetic v3 operations with real classifier, writer and repair links.
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { replies } from '#/shared/db/schema'
import { seedStageReview } from './reply-stage-source.test-fixtures'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import type {
  ReplyStage,
  ReplyDraftingV3Binding,
} from '#/shared/domain/reply-drafting-v3'
import {
  stageRequest,
  syntheticStagePolicy,
} from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { createAiOperationStoreAdapter } from '#/contexts/ai/execution/ai-operation-store.adapter.server'
import { replyStageKeys } from '#/contexts/ai/execution/reply-stage-claims.server'
import type { AiExecutionBinding } from '#/contexts/ai/domain/types'
import type {
  AiOperationRecord,
  AiOperationStorePort,
} from '#/contexts/ai/execution/ai-operation-store.port.server'
export type DraftRequest = Readonly<{
  requestKey: string
  classifier: AiOperationRecord
  writer: AiOperationRecord
  repair?: AiOperationRecord
}>

/** Settles a stage row as the authority would, without a second connection. */
export const SETTLED = sql`budget_settled_at = greatest(coalesce(budget_reserved_at, now()), now()), actual_micros = 0`

export async function measurementDatabase(db: Database, name: string) {
  const org = organizationId(`measure-${name}-${randomUUID().slice(0, 8)}`)
  const property = propertyId(randomUUID())
  const actor = userId(`${org}-actor`)
  const review = reviewId(randomUUID())
  const start = Date.now() - 1_000
  const { fixture, identity, providerLineage, expires, provenance, stopFence } =
    await seedStageReview(db, {
      org,
      property,
      actor,
      review,
      start,
      sourceLifetimeMillis: 600_000,
      baseReplyStateRevision: 6,
    })
  const version = randomUUID()
  const operations = createAiOperationStoreAdapter(db, randomUUID, syntheticStagePolicy)

  function claim(
    stage: ReplyStage,
    requestKey: string,
    parent?: AiOperationRecord,
  ): Parameters<AiOperationStorePort['claim']>[0] {
    const previous = parent?.binding.replyDraftingV3
    const input = stageRequest(stage)
    const v3: ReplyDraftingV3Binding = {
      ...input.binding.replyDraftingV3!,
      requestKey,
      replyInputVersion: version,
      decisionId: previous?.decisionId ?? randomUUID(),
      deadlineEpochMillis: previous?.deadlineEpochMillis ?? start + 70_000,
      classifierOperationId:
        stage === 'repair'
          ? (previous?.classifierOperationId ?? null)
          : (parent?.id ?? null),
      repairParentOperationId: stage === 'repair' ? parent!.id : null,
    }
    const binding = {
      ...input.binding,
      capabilityFence: {
        ...input.binding.capabilityFence,
        baseReplyStateRevision: identity.baseReplyStateRevision,
      },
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
      nowEpochMillis: start,
      expiresAtEpochMillis: expires,
      ...replyStageKeys(identity, binding),
    }
  }

  async function run(
    stage: ReplyStage,
    requestKey: string,
    parent?: AiOperationRecord,
  ): Promise<AiOperationRecord> {
    const { operation } = await operations.claim(claim(stage, requestKey, parent))
    const claimed = await operations.claimExecution({
      operationId: operation.id,
      organizationId: org,
      expectedAttempt: 1,
      nowEpochMillis: start,
      replyStage: {
        decisionId: operation.binding.replyDraftingV3!.decisionId,
        interactive: true,
      },
    })
    if (!claimed) throw new Error(`No ${stage} attempt`)
    return claimed
  }

  const complete = async (id: string) => {
    await db.execute(
      sql`UPDATE ai_operations SET state='succeeded',draft_settlement='known_success',${SETTLED} WHERE id=${id}::uuid`,
    )
  }

  /** One request: a settled classifier, then an executed writer and maybe a repair. */
  async function draftRequest(
    options: Readonly<{ repair?: boolean }> = {},
  ): Promise<DraftRequest> {
    const requestKey = randomUUID()
    const classifier = await run('classify', requestKey)
    await complete(classifier.id)
    const writer = await run('write', requestKey, classifier)
    if (!options.repair) {
      await complete(writer.id)
      return { requestKey, classifier, writer }
    }
    await db.execute(sql`UPDATE ai_operations SET state = 'failed', failure_code = 'output_invalid',
      draft_settlement = 'known_output_invalid', draft_eligible_faults = ARRAY['max_words'], ${SETTLED}
      WHERE id = ${writer.id}::uuid`)
    const failed = { ...writer, state: 'failed' } as AiOperationRecord
    const repair = await run('repair', requestKey, failed)
    await complete(repair.id)
    return { requestKey, classifier, writer, repair }
  }

  async function seedReply(
    source: 'internal' | 'google_sync' = 'internal',
  ): Promise<string> {
    const [reply] = await db
      .insert(replies)
      .values({
        organizationId: org,
        reviewId: review,
        status: source === 'internal' ? 'draft' : 'published',
        source,
        text: 'Saved words',
      })
      .returning({ id: replies.id })
    return reply!.id
  }

  /** The recorder's SET LOCAL outlives its savepoint; give the suite its clock back. */
  async function clearTimeouts() {
    await db.execute(sql`SET LOCAL statement_timeout = 0`)
    await db.execute(sql`SET LOCAL lock_timeout = 0`)
  }

  return {
    org,
    property,
    actor,
    review,
    scope: {
      organizationId: org as string,
      propertyId: property as string,
      reviewId: review as string,
      actorUserId: actor as string,
    },
    draftRequest,
    seedReply,
    clearTimeouts,
  }
}
