import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAiBudgetControl, reapStaleAiReservations } from '#/shared/db/ai/ai-budget'
import { aiOperations } from '#/shared/db/schema'
import { getPool } from '#/shared/db/pool'
import { createAiExecutionAdmissionAdapter } from './ai-execution-admission.adapter.server'
import { stageDatabaseFixture } from './reply-stage.test-fixtures'
import { createAiOperationStoreAdapter } from './ai-operation-store.adapter.server'
import type { AiSettlementOutcome } from '#/shared/ai-gateway/ai-internal-transport-contract'
import { replyStageKeys } from './reply-stage-claims.server'
import type { AiOperationRecord } from './ai-operation-store.port.server'

let env: Awaited<ReturnType<typeof stageDatabaseFixture>>
beforeAll(async () => {
  env = await stageDatabaseFixture('attempts')
})
afterAll(async () => {
  await env?.fixture.remove()
})

const success: AiSettlementOutcome = {
  disposition: 'success',
  reportedDisposition: 'success',
  providerRetryable: false,
  usageKnown: true,
  inputTokens: 110,
  cachedInputTokens: 10,
  outputTokens: 110,
  reasoningTokens: 11,
  retryAfterSeconds: null,
}
const repairable: AiSettlementOutcome = {
  ...success,
  disposition: 'output_invalid',
  replyRepairFaults: ['max_words'],
}

async function settle(operation: AiOperationRecord, outcome: AiSettlementOutcome) {
  const descriptor = env.descriptor(operation)
  const result = await env.authority.authorize(descriptor)
  expect(result.status, JSON.stringify(result)).toBe('admitted')
  if (result.status !== 'admitted') throw new Error('test admission failed')
  expect(result.admission.replyTokenExpiresAtEpochMillis).toBeNull()
  await expect(env.authority.authorize(descriptor)).resolves.toMatchObject({
    status: 'denied',
    code: 'already_consumed',
  })
  const permit = {
    operationId: operation.id,
    permitId: operation.executionPermitId!,
    attemptNumber: 1,
  }
  await expect(
    env.authority.settle({ ...permit, attemptNumber: 2 }, outcome),
  ).resolves.toMatchObject({ status: 'denied' })
  const settlements = await Promise.all([
    env.authority.settle(permit, outcome),
    env.authority.settle(permit, outcome),
  ])
  expect(settlements.map((s) => s.status).sort()).toEqual(['denied', 'settled'])
  await expect(env.authority.authorize(descriptor)).resolves.toMatchObject({
    status: 'denied',
  })
  return env.row(operation.id)
}
async function classifier() {
  const claimed = await env.operations.claim(env.claim())
  const operation = await env.execute(claimed.operation)
  await settle(operation, success)
  expect(
    await env.operations.finishReplyStage({
      operationId: operation.id,
      organizationId: env.org,
      permitId: operation.executionPermitId!,
      nowEpochMillis: env.now(),
    }),
  ).toBe(true)
  return operation
}
describe.sequential('One owner, one charged attempt per stage', () => {
  it('serialises a first claim across competing owners and fixes the original scope', async () => {
    const requestKey = randomUUID()
    const claims = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        env.operations.claim(
          env.claim('classify', undefined, {
            requestKey,
            deadlineEpochMillis: env.start + 70_000 - i,
          }),
        ),
      ),
    )
    expect(claims.filter((c) => c.status === 'created')).toHaveLength(1)
    expect(claims.filter((c) => c.status === 'replayed')).toHaveLength(5)
    expect(new Set(claims.map((c) => c.operation.id)).size).toBe(1)
    const { operation } = claims[0]!
    const rows = await env.db
      .select()
      .from(aiOperations)
      .where(eq(aiOperations.draftRequestKey, requestKey))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.draftDecisionId).toBe(operation.binding.replyDraftingV3!.decisionId)
    expect(JSON.stringify(rows)).not.toMatch(
      /charged twice|avoidSpans|sentences|disputeRefs|parking|Example Hotel/,
    )
    for (const changed of [
      { replyInputVersion: randomUUID() },
      { intentDigest: '8'.repeat(64) },
    ]) {
      expect(
        (
          await env.operations.claim(
            env.claim('classify', undefined, { requestKey, ...changed }),
          )
        ).status,
      ).toBe('conflict')
    }
    for (const changes of [
      { propertyId: randomUUID() },
      { reviewId: randomUUID() },
      { tone: 'casual' as const },
    ]) {
      const root = env.claim('classify', undefined, { requestKey })
      const identity = { ...env.identity, ...changes }
      expect(
        (
          await env.operations.claim({
            ...root,
            identity,
            ...replyStageKeys(identity, root.binding),
          })
        ).status,
      ).toBe('conflict')
    }
    const attempts = await Promise.allSettled([
      env.execute(operation),
      env.execute(operation),
    ])
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1)
    expect((await env.operations.claim(env.claim('write', operation))).status).toBe(
      'conflict',
    )
  })
  it('keeps new issuance dark and refuses a mismatched stage, actor or consent without a debit', async () => {
    const initial = env.claim()
    const unserved = createAiOperationStoreAdapter(env.db, randomUUID)
    await expect(unserved.claim(initial)).rejects.toThrow('Reply stage unavailable')
    const op = await env.execute((await env.operations.claim(initial)).operation)
    const descriptor = env.descriptor(op)
    if (descriptor.route !== 'reply-suggestion') throw new Error()
    const active = createAiExecutionAdmissionAdapter({
      pool: getPool(),
      now: env.nowDate,
    })
    await expect(active.authorize(descriptor)).resolves.toMatchObject({
      status: 'denied',
    })
    for (const change of [
      { actorId: 'other' },
      { internalSubjectId: randomUUID() },
      { callerDeadlineEpochMillis: descriptor.callerDeadlineEpochMillis - 1 },
      { binding: { ...descriptor.binding, noticeDigest: '7'.repeat(64) } },
      {
        binding: {
          ...descriptor.binding,
          replyDraftingV3: {
            ...descriptor.binding.replyDraftingV3!,
            decisionId: randomUUID(),
          },
        },
      },
      { limits: { ...descriptor.limits, costMicros: 1 } },
      { limits: { ...descriptor.limits, outputTokens: 20 } },
    ]) {
      await expect(
        env.authority.authorize({ ...descriptor, ...change }),
      ).resolves.toMatchObject({ status: 'denied' })
    }
    expect((await env.row(op.id)).costWindowId).toBeNull()
  })
  it('keeps classifier identity, settings and original deadline fixed and permits one settled repair', async () => {
    const root = await classifier()
    const write = env.claim('write', root)
    for (const changed of [
      { decisionId: randomUUID() },
      { deadlineEpochMillis: env.start + 69_999 },
      { classifierOperationId: randomUUID() },
    ]) {
      expect((await env.operations.claim(env.claim('write', root, changed))).status).toBe(
        'conflict',
      )
    }
    const writer = await env.execute((await env.operations.claim(write)).operation)
    const repair = env.claim('repair', writer)
    expect((await env.operations.claim(repair)).status).toBe('conflict')
    const failed = await settle(writer, repairable)
    expect(failed).toMatchObject({
      state: 'failed',
      failureCode: 'output_invalid',
      draftSettlement: 'known_output_invalid',
      draftEligibleFaults: ['max_words'],
    })
    await expect(
      env.operations.claim(
        env.claim('repair', writer, { repairParentOperationId: root.id }),
      ),
    ).rejects.toThrow('Reply stage unavailable')
    for (const changed of [
      { styleDigest: '6'.repeat(64) },
      { repairParentOperationId: randomUUID() },
      { repairFaults: ['greeting'] as const },
    ]) {
      expect(
        (await env.operations.claim(env.claim('repair', writer, changed))).status,
      ).toBe('conflict')
    }
    const children = await Promise.all([
      env.operations.claim(repair),
      env.operations.claim(repair),
    ])
    expect(children.map((child) => child.status).sort()).toEqual(['created', 'replayed'])
    const child = await env.execute(children[0]!.operation)
    const descriptor = env.descriptor(child)
    expect((await env.authority.authorize(descriptor)).status).toBe('admitted')
    const permit = {
      operationId: child.id,
      permitId: child.executionPermitId!,
      attemptNumber: 1,
    }
    expect((await env.authority.settle(permit, repairable)).status).toBe('denied')
    expect(
      (await env.authority.settle(permit, { ...success, disposition: 'output_invalid' }))
        .status,
    ).toBe('settled')
    expect((await env.operations.claim(env.claim('repair', child))).status).toBe(
      'conflict',
    )
    expect((await env.row(root.id)).deliveredAt).toBeNull()
  })
  it('never retries a possible send or an unsafe paid failure', async () => {
    for (const outcome of [
      { ...success, disposition: 'output_invalid' as const },
      {
        ...success,
        disposition: 'transport_ambiguous' as const,
        reportedDisposition: 'transport_ambiguous' as const,
        usageKnown: false,
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
      {
        ...success,
        disposition: 'no_dispatch' as const,
        reportedDisposition: 'no_dispatch' as const,
        usageKnown: false,
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
    ]) {
      const root = await classifier()
      const writer = await env.execute(
        (await env.operations.claim(env.claim('write', root))).operation,
      )
      const row = await settle(writer, outcome)
      if (!outcome.usageKnown)
        expect(row.actualMicros).toBe(
          outcome.disposition === 'no_dispatch' ? 0 : row.reservedMicros,
        )
      const fail = {
        operationId: writer.id,
        organizationId: env.org,
        expectedAttempt: 1,
        failureCode: 'output_invalid' as const,
        failedAtEpochMillis: env.now(),
      }
      expect(
        await env.operations.recordFailure({
          ...fail,
          retryAtEpochMillis: env.now() + 1,
        }),
      ).toBe(false)
      expect(
        await env.operations.recordFailure({ ...fail, retryAtEpochMillis: null }),
      ).toBe(true)
      expect((await env.operations.claim(env.claim('repair', writer))).status).toBe(
        'conflict',
      )
    }
  })
  it('takes the live property and review fence before the operation row used by a withdrawal', async () => {
    const op = await env.execute((await env.operations.claim(env.claim())).operation)
    let checked = false
    const fenced = createAiExecutionAdmissionAdapter({
      pool: getPool(),
      now: env.nowDate,
      runtimePolicy: env.policy,
      currentReplyStage: async () => {
        // A competing transaction may still reach the operation here. Deliberately
        // refuse this request, without blocking either transaction or reserving.
        await env.db.transaction(async (other) => {
          await other
            .select({ id: aiOperations.id })
            .from(aiOperations)
            .where(eq(aiOperations.id, op.id))
            .for('update', { noWait: true })
        })
        checked = true
        return false
      },
    })
    await expect(fenced.authorize(env.descriptor(op))).resolves.toMatchObject({
      status: 'denied',
      code: 'authorization_changed',
    })
    expect(checked).toBe(true)
    expect((await env.row(op.id)).costWindowId).toBeNull()
  })
  it('checks remaining time again under locks, rolling back a reservation if it starts too late', async () => {
    const op = await env.execute((await env.operations.claim(env.claim())).operation)
    const descriptor = env.descriptor(op)
    const budget = createAiBudgetControl({ idGen: randomUUID, now: env.nowDate })
    const closed = createAiExecutionAdmissionAdapter({
      pool: getPool(),
      now: env.nowDate,
      runtimePolicy: env.policy,
    })
    await expect(closed.authorize(descriptor)).resolves.toMatchObject({
      status: 'denied',
    })
    const slow = createAiExecutionAdmissionAdapter({
      pool: getPool(),
      now: env.nowDate,
      runtimePolicy: env.policy,
      currentReplyStage: async () => () => true,
      budgetControl: {
        ...budget,
        admitAiOperation: async (tx, request) => {
          const result = await budget.admitAiOperation(tx, request)
          env.advance(1)
          return result
        },
      },
    })
    try {
      env.setTime(env.start + 30_000)
      await expect(slow.authorize(descriptor)).resolves.toMatchObject({
        status: 'denied',
        code: 'permit_expired',
      })
      expect((await env.row(op.id)).costWindowId).toBeNull()
      await expect(env.authority.authorize(descriptor)).resolves.toMatchObject({
        status: 'denied',
        code: 'permit_expired',
      })
      env.setTime(env.start + 30_000)
      await settle(op, success)
      env.setTime(env.start + 70_000)
      expect(
        await env.operations.finishReplyStage({
          operationId: op.id,
          organizationId: env.org,
          permitId: op.executionPermitId!,
          nowEpochMillis: env.now(),
        }),
      ).toBe(false)
      expect((await env.row(op.id)).draftSettlement).toBe('known_success')
    } finally {
      env.setTime(env.start)
    }
  })
  it('charges an abandoned attempt at its maximum exactly once without reviving it', async () => {
    const op = await env.execute((await env.operations.claim(env.claim())).operation)
    expect((await env.authority.authorize(env.descriptor(op))).status).toBe('admitted')
    await env.db
      .update(aiOperations)
      .set({ budgetReservedAt: new Date(env.start - 86_400_000) })
      .where(eq(aiOperations.id, op.id))
    await env.db.transaction((tx) => reapStaleAiReservations(tx))
    const charged = await env.row(op.id)
    expect(charged.actualMicros).toBe(charged.reservedMicros)
    expect(charged.draftSettlement).toBe('ambiguous')
    const permit = {
      operationId: op.id,
      permitId: op.executionPermitId!,
      attemptNumber: 1,
    }
    expect((await env.authority.settle(permit, success)).status).toBe('denied')
    expect((await env.row(op.id)).draftSettlement).toBe('ambiguous')
  })
  it('reaps abandoned pending work without reconstituting a decision', async () => {
    const { operation } = await env.operations.claim(env.claim())
    const scan = await env.operations.listExpiredExecutions({
      nowEpochMillis: env.start + 70_001,
      executionHorizonMillis: 120_000,
      limit: 100,
    })
    expect(scan.candidates.some((item) => item.operationId === operation.id)).toBe(true)
    env.setTime(env.start + 70_001)
    await expect(env.execute(operation)).rejects.toThrow('No attempt')
  })
})
