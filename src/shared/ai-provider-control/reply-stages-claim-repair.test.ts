import { describe, expect, it } from 'vitest'
import {
  moneyOutput,
  stageRequest,
  syntheticStagePolicy,
} from '../ai-gateway/reply-stage.test-fixtures'
import {
  parseAiGatewayRequest,
  type AiGatewayRequest,
  type ReplyStageRequest,
} from '../ai-gateway/ai-gateway-transport-contract'
import type { ReplyRepairFault } from '../domain/reply-drafting-v3'
import { createSensitiveSourceLease } from './source-lease'
import { trialService } from './reply-stages.test-fixtures'

const CLAIM =
  "We're sorry about the double parking charge. We'd like to check the payment you mention."

async function exercise(request: ReplyStageRequest, replyText: string) {
  const trial = trialService({ answer: { ...moneyOutput, replyText } })
  const lease = createSensitiveSourceLease<AiGatewayRequest>()
  lease.attachSource(structuredClone(request), (r) => r.source)
  const result = await trial.gateway.execute(lease, new AbortController().signal)
  return { ...trial, result }
}

function repairOf(repairFaults: readonly ReplyRepairFault[]): ReplyStageRequest {
  const request = stageRequest('repair')
  request.binding.replyDraftingV3 = { ...request.binding.replyDraftingV3!, repairFaults }
  return request
}

const failed = {
  status: 'error',
  route: 'reply-suggestion',
  code: 'output_invalid',
  retryAfterEpochMillis: null,
} as const

describe('One repair for a claim stated as fact', () => {
  it('asks the first writer for one repair that carries only the code', async () => {
    const { result, settlements } = await exercise(stageRequest('write'), CLAIM)
    expect(result).toEqual({
      ...failed,
      rewriteIssues: ['claim_as_fact'],
      checkedTemplateEligible: true,
    })
    expect(settlements).toHaveLength(1)
    expect(settlements[0]).toMatchObject({
      disposition: 'output_invalid',
      replyRepairFaults: ['claim_as_fact'],
    })
  })

  it('never asks for a repair when the claim comes with a refund promise', async () => {
    const { result, settlements } = await exercise(
      stageRequest('write'),
      CLAIM + ' We will refund the charge.',
    )
    expect(result).toEqual(failed)
    expect(settlements[0]).not.toHaveProperty('replyRepairFaults')
  })

  it('sends the repair writer the code alone and accepts a body that keeps the account', async () => {
    const { result, sent } = await exercise(
      repairOf(['claim_as_fact']),
      moneyOutput.replyText,
    )
    expect(sent).toHaveLength(1)
    const payload = JSON.parse(JSON.parse(sent[0]!).input[1].content)
    expect(payload.faults).toEqual(['claim_as_fact'])
    expect(result).toMatchObject({
      status: 'success',
      result: { stage: 'repair', body: moneyOutput.replyText },
    })
  })

  it('refuses a repair that still states the claim and asks for no second one', async () => {
    const { result, settlements } = await exercise(repairOf(['claim_as_fact']), CLAIM)
    expect(result).toEqual({ ...failed, checkedTemplateEligible: true })
    expect(settlements).toHaveLength(1)
    expect(settlements[0]).not.toHaveProperty('replyRepairFaults')
  })

  it('binds claim_as_fact only after the other faults', () => {
    const ordered = repairOf(['max_words', 'claim_as_fact'])
    expect(parseAiGatewayRequest(ordered, syntheticStagePolicy)).toEqual(ordered)
    for (const faults of [
      ['claim_as_fact', 'max_words'],
      ['claim_as_fact', 'claim_as_fact'],
    ] as const)
      expect(() => parseAiGatewayRequest(repairOf(faults), syntheticStagePolicy)).toThrow(
        'Invalid AI gateway request or runtime',
      )
  })
})
