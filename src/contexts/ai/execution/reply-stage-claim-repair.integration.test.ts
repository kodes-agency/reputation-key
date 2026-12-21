import { sql } from 'drizzle-orm'
import {
  REPLY_REPAIR_FAULTS,
  type ReplyRepairFault,
} from '#/shared/domain/reply-drafting-v3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AiSettlementOutcome } from '#/shared/ai-gateway/ai-internal-transport-contract'
import { stageDatabaseFixture } from './reply-stage.test-fixtures'
import type { AiOperationRecord } from './ai-operation-store.port.server'

let env: Awaited<ReturnType<typeof stageDatabaseFixture>>
beforeAll(async () => {
  env = await stageDatabaseFixture('claim-repair')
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
const FAULTS = ['max_words', 'claim_as_fact'] as const

async function settle(operation: AiOperationRecord, outcome: AiSettlementOutcome) {
  const admitted = await env.authority.authorize(env.descriptor(operation))
  expect(admitted.status, JSON.stringify(admitted)).toBe('admitted')
  const permit = {
    operationId: operation.id,
    permitId: operation.executionPermitId!,
    attemptNumber: 1,
  }
  expect((await env.authority.settle(permit, outcome)).status).toBe('settled')
}

async function failedWriter(faults: readonly ReplyRepairFault[] = FAULTS) {
  const claimed = await env.operations.claim(env.claim())
  const root = await env.execute(claimed.operation)
  await settle(root, success)
  await env.operations.finishReplyStage({
    operationId: root.id,
    organizationId: env.org,
    permitId: root.executionPermitId!,
    nowEpochMillis: env.now(),
  })
  const write = await env.operations.claim(env.claim('write', root))
  const writer = await env.execute(write.operation)
  await settle(writer, {
    ...success,
    disposition: 'output_invalid',
    replyRepairFaults: [...faults],
  })
  return writer
}

describe('A claim stated as fact reaches its one repair through the database', () => {
  it('stores claim_as_fact after the other faults and starts the repair with the same codes', async () => {
    const writer = await failedWriter()
    expect(await env.row(writer.id)).toMatchObject({
      draftSettlement: 'known_output_invalid',
      draftEligibleFaults: FAULTS,
    })
    expect(
      (
        await env.operations.claim(
          env.claim('repair', writer, { repairFaults: ['max_words'] }),
        )
      ).status,
    ).toBe('conflict')
    const repair = await env.operations.claim(
      env.claim('repair', writer, { repairFaults: FAULTS }),
    )
    expect(repair.status).toBe('created')
    expect((await env.row(repair.operation.id)).draftRepairFaults).toEqual(FAULTS)
  })

  it('reserves one repair for a short reply thanking the wrong person', async () => {
    const faults = ['min_words', 'misdirected_thanks', 'claim_as_fact'] as const
    const writer = await failedWriter(faults)
    expect((await env.row(writer.id)).draftEligibleFaults).toEqual(faults)
    const repair = await env.operations.claim(
      env.claim('repair', writer, { repairFaults: faults }),
    )
    expect(repair.status).toBe('created')
    expect((await env.row(repair.operation.id)).draftRepairFaults).toEqual(faults)
  })

  it('refuses out-of-order, duplicate or unrecognized codes in both columns', async () => {
    const { writer, repairId } = await storedRepair()
    for (const faults of [
      ['claim_as_fact', 'max_words'],
      ['min_words', 'max_words'],
      ['min_words', 'min_words'],
      ['claim_as_fact', 'misdirected_thanks'],
      ['misdirected_thanks', 'greeting'],
      [...REPLY_REPAIR_FAULTS, 'min_words'],
      ['max_words', 'claim_as_fact', 'greeting'],
      ['claim_as_fact', 'claim_as_fact'],
      ['max_words', 'max_words', 'claim_as_fact'],
      [...ALL_FIVE, 'private_data'],
      [...ALL_FIVE, 'claim_as_fact'],
    ]) {
      await expect(
        storeFaults(repairId, faults, 'repair'),
        faults.join(),
      ).rejects.toMatchObject(refusedBy(STAGE_CHECK))
      await expect(
        storeFaults(writer.id, faults, 'eligible'),
        faults.join(),
      ).rejects.toMatchObject(refusedBy(SETTLEMENT_CHECK))
    }
    await expect(storeFaults(writer.id, ALL_FIVE, 'eligible')).resolves.toBeDefined()
    await expect(storeFaults(repairId, ALL_FIVE, 'repair')).resolves.toBeDefined()
  })

  it('admits the current ordered set and all earlier fault lists', async () => {
    const { writer, repairId } = await storedRepair()
    for (const faults of [
      ['max_words'],
      ['singular_voice'],
      ['misdirected_thanks'],
      ['min_words'],
      ALL_FIVE,
      REPLY_REPAIR_FAULTS,
      ['greeting', 'sign_off'],
      ['max_words', 'greeting', 'sign_off', 'singular_voice'],
    ]) {
      await expect(
        storeFaults(repairId, faults, 'repair'),
        faults.join(),
      ).resolves.toBeDefined()
      await expect(
        storeFaults(writer.id, faults, 'eligible'),
        faults.join(),
      ).resolves.toBeDefined()
    }
  })
})

const ALL_FIVE = ['max_words', 'greeting', 'sign_off', 'singular_voice', 'claim_as_fact']
const STAGE_CHECK = 'ai_operations_draft_stage_valid'
const SETTLEMENT_CHECK = 'ai_operations_draft_settlement_valid'

function refusedBy(constraint: string) {
  return { cause: { code: '23514', constraint } }
}

async function storedRepair() {
  const writer = await failedWriter()
  const repair = await env.operations.claim(
    env.claim('repair', writer, { repairFaults: FAULTS }),
  )
  expect(repair.status).toBe('created')
  return { writer, repairId: repair.operation.id }
}

function storeFaults(
  id: string,
  faults: readonly string[],
  column: 'repair' | 'eligible',
) {
  const codes = sql.join(
    faults.map((code) => sql`${code}`),
    sql`,`,
  )
  return column === 'repair'
    ? env.db.execute(
        sql`UPDATE ai_operations SET draft_repair_faults=ARRAY[${codes}]::text[] WHERE id=${id}`,
      )
    : env.db.execute(
        sql`UPDATE ai_operations SET draft_eligible_faults=ARRAY[${codes}]::text[] WHERE id=${id}`,
      )
}
