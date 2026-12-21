import { describe, it, expect } from 'vitest'
import { parseAiGatewayRequest } from './ai-gateway-transport-contract'
import {
  replyRequest,
  analysisRequest,
} from './ai-gateway-transport-contract.test-fixtures'
import { stageRequest, syntheticStagePolicy as trial } from './reply-stage.test-fixtures'

describe('Only the server may select a registered reply stage', () => {
  it.each(['classify', 'write', 'repair'] as const)(
    'keeps %s dark until both stages have notice coverage',
    (stage) => {
      const request = stageRequest(stage)
      expect(() => parseAiGatewayRequest(request)).toThrow(
        'Invalid AI gateway request or runtime',
      )
      expect(() =>
        parseAiGatewayRequest(request, {
          ...trial,
          compatibility: trial.compatibility.slice(0, -1),
        }),
      ).toThrow('Invalid AI gateway request or runtime')
      expect(parseAiGatewayRequest(request, trial)).toEqual(request)
    },
  )
  it('refuses a retired request even with otherwise valid notice evidence', () => {
    expect(parseAiGatewayRequest(replyRequest())).toEqual(replyRequest())
    expect(() => parseAiGatewayRequest(replyRequest(), trial)).toThrow(
      'Invalid AI gateway request or runtime',
    )
    expect(parseAiGatewayRequest(analysisRequest(), trial)).toEqual(analysisRequest())
  })
  it('rejects attempts to smuggle a decision into classification, change style or renew a repair', () => {
    const parent = stageRequest()
    const writer = stageRequest('write')
    const repair = stageRequest('repair')
    for (const request of [
      { ...parent, source: writer.source },
      { ...writer, source: parent.source },
      {
        ...writer,
        source: { ...writer.source, writer: { ...writer.source.writer, variation: 2 } },
      },
      {
        ...writer,
        source: {
          ...writer.source,
          writer: { ...writer.source.writer, rejectedBody: 'not allowed' },
        },
      },
      { ...writer, source: { ...writer.source, text: null } },
      { ...writer, source: { ...writer.source, text: '  ' } },
      {
        ...writer,
        binding: {
          ...writer.binding,
          replyDraftingV2: replyRequest().binding.replyDraftingV2,
        },
      },
      { ...repair, deadlineEpochMillis: repair.deadlineEpochMillis + 1 },
      { ...repair, observedContentExpiresAtEpochMillis: repair.deadlineEpochMillis - 1 },
      { ...repair, attemptNumber: 2 },
      { ...repair, provider: { ...repair.provider, id: 'anthropic' } },
      { ...repair, operationId: repair.binding.replyDraftingV3!.repairParentOperationId },
    ])
      expect(() => parseAiGatewayRequest(request, trial)).toThrow(
        'Invalid AI gateway request or runtime',
      )
  })
})
