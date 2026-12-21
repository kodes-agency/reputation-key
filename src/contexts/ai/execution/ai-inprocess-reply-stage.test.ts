import { describe, it, expect, vi } from 'vitest'
import {
  stageRequest,
  syntheticStagePolicy,
  moneyDecision,
  moneyOutput,
  REPLY_TRIAL_NOW as START,
} from '#/shared/ai-gateway/reply-stage.test-fixtures'
import { replyRequest } from '#/shared/ai-gateway/ai-gateway-transport-contract.test-fixtures'
import { trialService } from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import { ACTIVE_AI_RUNTIME_POLICY } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { createAiInProcessInference } from './ai-inprocess.adapter.server'

describe('The web process alone can ask for a stage under a compatible grant', () => {
  it('resolves every invocation independently within one web process', async () => {
    const trial = trialService({ answer: moneyDecision })
    const gateway = vi.fn(async () => trial.gateway)
    const stage = stageRequest()
    const port = createAiInProcessInference({
      gateway,
      caller: 'web',
      nowEpochMillis: () => START,
      runtimePolicy: ({ organizationId, propertyId }) =>
        organizationId === stage.organizationId && propertyId === stage.propertyId
          ? syntheticStagePolicy
          : ACTIVE_AI_RUNTIME_POLICY,
    })
    const signal = new AbortController().signal
    await expect(port.draftStage(stage, signal)).resolves.toMatchObject({
      status: 'success',
    })
    for (const override of [
      { organizationId: 'another-tenant' },
      { propertyId: '4bbe9bd3-82a6-42fd-838b-4d8ccee73ef2' },
    ]) {
      await expect(port.draftStage({ ...stage, ...override }, signal)).rejects.toThrow(
        'Invalid AI gateway request or runtime',
      )
    }
    await expect(
      port.generateReply(
        {
          ...replyRequest(),
          organizationId: stage.organizationId,
          propertyId: stage.propertyId,
        },
        signal,
      ),
    ).rejects.toThrow('Invalid AI gateway request or runtime')
    expect(gateway).toHaveBeenCalledTimes(1)
  })
  it('keeps new requests off the served runtime and refuses old ones after the trial switch', async () => {
    const gateway = vi.fn(async () => trialService({ answer: moneyDecision }).gateway)
    const port = (caller: 'web' | 'worker', trial = true) =>
      createAiInProcessInference({
        caller,
        gateway,
        nowEpochMillis: () => START,
        runtimePolicy: trial ? syntheticStagePolicy : undefined,
      })
    const signal = new AbortController().signal
    await expect(port('web', false).draftStage(stageRequest(), signal)).rejects.toThrow(
      'Invalid AI gateway request or runtime',
    )
    await expect(port('worker').draftStage(stageRequest(), signal)).rejects.toThrow(
      'caller is not authorized',
    )
    await expect(port('web').generateReply(replyRequest(), signal)).rejects.toThrow(
      'Invalid AI gateway request or runtime',
    )
    await expect(
      port('web').generateReply(stageRequest() as never, signal),
    ).rejects.toThrow('Invalid reply generation')
    expect(gateway).not.toHaveBeenCalled()
  })
  it.each(['classify', 'write', 'repair'] as const)(
    'checks the %s clock before loading a provider',
    async (stage) => {
      const trial = trialService({
        answer: stage === 'classify' ? moneyDecision : moneyOutput,
      })
      const gateway = vi.fn(async () => trial.gateway)
      const request = stageRequest(stage)
      const signal = new AbortController().signal
      const latest =
        request.deadlineEpochMillis - (stage === 'classify' ? 40_000 : 23_000)
      const call = (now: number) =>
        createAiInProcessInference({
          gateway,
          caller: 'web',
          runtimePolicy: syntheticStagePolicy,
          nowEpochMillis: () => now,
        }).draftStage(request, signal)
      await expect(call(latest + 1)).rejects.toThrow('Insufficient time')
      expect(gateway).not.toHaveBeenCalled()
      await expect(call(latest)).resolves.toMatchObject({
        status: 'success',
        result: { stage },
      })
      expect(trial.sent).toHaveLength(1)
      expect(request.source.text).toContain('charged twice')
    },
  )
})
