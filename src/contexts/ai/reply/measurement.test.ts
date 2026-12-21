import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId, reviewId, userId } from '#/shared/domain/ids'
import { measureReplyDrafting, recordWriterMeasurement } from './measurement.server'
import type {
  GenerateReplySuggestionInput,
  GenerateReplySuggestionResult,
} from './reply-suggestion-contract.server'

const input: GenerateReplySuggestionInput = {
  organizationId: organizationId('tenant'),
  propertyId: propertyId('4f000000-0000-4000-8000-000000000001'),
  reviewId: reviewId('4f000000-0000-4000-8000-000000000010'),
  actorUserId: userId('manager'),
  idempotencyKey: '4f000000-0000-4000-8000-000000000020',
  tone: 'professional',
  targetLanguage: { kind: 'property_default' },
  expectedSourceEpoch: 1,
  expectedSourceRevision: 1,
  expectedBaseReplyStateRevision: 0,
}
const ready: GenerateReplySuggestionResult = {
  status: 'ready',
  profileVersion: 'reply-draft-v4',
  replyText: 'PRIVATE DRAFT',
  provenanceToken: 'PRIVATE TOKEN',
  expiresAtEpochMillis: 100,
  baseReplyStateRevision: 0,
  concreteLanguageTag: 'en-Latn-US',
}

describe('logical draft measurement boundary', () => {
  it('records only controlled metadata and returns an independent identity', async () => {
    const record = vi.fn(async () => input.idempotencyKey)
    const generate = measureReplyDrafting(
      { measurements: { record }, nowEpochMillis: () => 10 },
      async () => ready,
    )
    expect(await generate(input)).toMatchObject({
      measurementGenerationId: input.idempotencyKey,
      replyText: 'PRIVATE DRAFT',
    })
    expect(record).toHaveBeenCalledWith({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      reviewId: input.reviewId,
      actorUserId: input.actorUserId,
      requestKey: input.idempotencyKey,
      intent: 'explicit',
      trigger: 'draft',
      contract: 'v2',
      outcome: 'ready',
      refusalCode: null,
      case: null,
      latencyMs: 0,
    })
    expect(JSON.stringify(record.mock.calls)).not.toContain('PRIVATE')
  })
  it('keeps delivery behavior when advisory measurement storage fails', async () => {
    const warn = vi.fn()
    const generate = measureReplyDrafting(
      {
        logger: { warn },
        measurements: {
          record: async () => {
            throw new Error('PRIVATE query and params', {
              cause: Object.assign(new Error('PRIVATE database failure'), {
                code: '55P03',
              }),
            })
          },
        },
        nowEpochMillis: () => 10,
      },
      async () => ready,
    )
    expect(await generate(input)).toBe(ready)
    expect(warn).toHaveBeenCalledWith(
      { errorName: 'Error', errorCode: '55P03' },
      'Draft measurement failed',
    )
    expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE')
  })
  it('does not count local catalogue output as a provider generation', async () => {
    const record = vi.fn(async () => null)
    const fallback: GenerateReplySuggestionResult = {
      status: 'fallback',
      kind: 'local_safe_template',
      reason: 'no_review_text',
      languageSource: 'explicit',
      replyText: 'local text',
      concreteLanguageTag: 'en-Latn-US',
    }
    const generate = measureReplyDrafting(
      { measurements: { record }, nowEpochMillis: () => 10 },
      async () => fallback,
    )
    expect(await generate(input)).toBe(fallback)
    expect(record).not.toHaveBeenCalled()
  })
})

it('warns when storage skips a measurement without changing draft delivery', async () => {
  const warn = vi.fn()
  const generate = measureReplyDrafting(
    {
      measurements: { record: async () => null },
      logger: { warn },
      nowEpochMillis: () => 10,
    },
    async () => ready,
  )
  expect(await generate(input)).toBe(ready)
  expect(warn).toHaveBeenCalledWith(
    { errorCode: 'measurement_not_recorded' },
    'Draft measurement skipped',
  )
})

describe('v3 writer measurement', () => {
  const writer = {
    organizationId: input.organizationId,
    propertyId: input.propertyId,
    reviewId: input.reviewId,
    actorUserId: input.actorUserId,
    writerOperationId: '4f000000-0000-4000-8000-000000000030',
    action: { intent: 'explicit', trigger: 'draft' },
    outcome: 'ready',
    refusalCode: null,
    startedEpochMillis: 4,
  } as const

  it('records the writer with a clamped latency and returns its identity', async () => {
    const record = vi.fn(async () => 'generation')
    expect(
      await recordWriterMeasurement(
        { record, nowEpochMillis: () => 10.4 },
        { ...writer, outcome: 'refused', refusalCode: 'output_invalid' },
      ),
    ).toBe('generation')
    expect(record).toHaveBeenCalledWith({
      organizationId: input.organizationId,
      propertyId: input.propertyId,
      reviewId: input.reviewId,
      actorUserId: input.actorUserId,
      writerOperationId: writer.writerOperationId,
      action: { intent: 'explicit', trigger: 'draft' },
      outcome: 'refused',
      refusalCode: 'output_invalid',
      latencyMs: 6,
    })
  })

  it('never lets a negative clock reading through', async () => {
    const record = vi.fn(async () => 'generation')
    await recordWriterMeasurement({ record, nowEpochMillis: () => 1 }, writer)
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ latencyMs: 0 }))
  })

  it('is a no-op without a recorder', async () => {
    expect(await recordWriterMeasurement({ nowEpochMillis: () => 10 }, writer)).toBeNull()
  })

  it('answers null and logs only the error class when storage fails', async () => {
    const warn = vi.fn()
    const result = await recordWriterMeasurement(
      {
        logger: { warn },
        nowEpochMillis: () => 10,
        record: async () => {
          throw Object.assign(new Error('PRIVATE'), { code: '57014' })
        },
      },
      writer,
    )
    expect(result).toBeNull()
    expect(warn).toHaveBeenCalledWith(
      { errorName: 'Error', errorCode: '57014' },
      'Draft measurement failed',
    )
    expect(JSON.stringify(warn.mock.calls)).not.toContain('PRIVATE')
  })

  it('warns when storage skips the generation', async () => {
    const warn = vi.fn()
    expect(
      await recordWriterMeasurement(
        { logger: { warn }, nowEpochMillis: () => 10, record: async () => null },
        writer,
      ),
    ).toBeNull()
    expect(warn).toHaveBeenCalledWith(
      { errorCode: 'measurement_not_recorded' },
      'Draft measurement skipped',
    )
  })
})
