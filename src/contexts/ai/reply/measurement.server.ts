import type { DraftWriterMeasurement } from '#/shared/domain/draft-measurement'
import type {
  GenerateReplySuggestionDependencies,
  GenerateReplySuggestionInput,
  GenerateReplySuggestionResult,
} from './reply-suggestion-contract.server'

/** Only error classification is safe to log, including wrapped database failures. */
function measurementFailure(error: unknown) {
  const failure =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  return {
    errorName: failure instanceof Error ? failure.name : 'UnknownError',
    errorCode:
      failure !== null &&
      typeof failure === 'object' &&
      'code' in failure &&
      typeof failure.code === 'string'
        ? failure.code
        : undefined,
  }
}

const MAX_LATENCY_MS = 2147483647
const latencySince = (started: number, now: number) =>
  Math.min(MAX_LATENCY_MS, Math.max(0, Math.round(now - started)))

/** The rewrite is a provider attempt of its parent's logical generation. */
export function measureReplyDrafting(
  deps: Pick<
    GenerateReplySuggestionDependencies,
    'measurements' | 'nowEpochMillis' | 'logger'
  >,
  execute: (
    input: GenerateReplySuggestionInput,
  ) => Promise<GenerateReplySuggestionResult>,
): typeof execute {
  if (!deps.measurements) return execute
  return async (input) => {
    const started = deps.nowEpochMillis()
    const result = await execute(input)
    if (!deps.measurements || input.templateOnly || result.status === 'fallback')
      return result
    try {
      const generationId = await deps.measurements.record({
        organizationId: input.organizationId,
        propertyId: input.propertyId,
        reviewId: input.reviewId,
        actorUserId: input.actorUserId,
        requestKey: input.idempotencyKey,
        intent: input.intent ?? 'explicit',
        trigger: input.trigger ?? (input.length === 'short' ? 'shorter' : 'draft'),
        contract: 'v2',
        outcome: result.status === 'ready' ? 'ready' : 'refused',
        refusalCode: result.status === 'unavailable' ? result.code : null,
        case: result.status === 'ready' ? (result.case ?? null) : null,
        latencyMs: latencySince(started, deps.nowEpochMillis()),
      })
      if (!generationId)
        deps.logger?.warn(
          { errorCode: 'measurement_not_recorded' },
          'Draft measurement skipped',
        )
      return result.status === 'ready' && generationId
        ? { ...result, measurementGenerationId: generationId }
        : result
    } catch (error) {
      // Never log the error object, message, request identity or generated content.
      deps.logger?.warn(measurementFailure(error), 'Draft measurement failed')
      return result
    }
  }
}

/** Only the root request is a generation; automatic rewrites keep their parent. */
export function measureReplyDraftingAttempt(
  deps: Pick<
    GenerateReplySuggestionDependencies,
    'measurements' | 'nowEpochMillis' | 'logger'
  >,
  attempt: import('./workflow.server').ReplyDraftingV2Attempt,
  execute: (
    input: GenerateReplySuggestionInput,
  ) => Promise<GenerateReplySuggestionResult>,
): typeof execute {
  return attempt?.rewriteOrdinal === 1 ? execute : measureReplyDrafting(deps, execute)
}

export type DraftWriterRecorder = (
  measurement: DraftWriterMeasurement,
) => Promise<string | null>

/**
 * v3: one provider generation per writer request, recorded once the writer
 * (and any repair) has settled. Advisory: answers the generation ID, or null
 * when nothing was recorded, and never fails the request.
 */
export async function recordWriterMeasurement(
  deps: Readonly<{
    record?: DraftWriterRecorder
    nowEpochMillis: () => number
    logger?: GenerateReplySuggestionDependencies['logger']
  }>,
  writer: Omit<DraftWriterMeasurement, 'latencyMs'> &
    Readonly<{ startedEpochMillis: number }>,
): Promise<string | null> {
  if (!deps.record) return null
  const { startedEpochMillis, ...measurement } = writer
  try {
    const generationId = await deps.record({
      ...measurement,
      latencyMs: latencySince(startedEpochMillis, deps.nowEpochMillis()),
    })
    if (!generationId)
      deps.logger?.warn(
        { errorCode: 'measurement_not_recorded' },
        'Draft measurement skipped',
      )
    return generationId
  } catch (error) {
    deps.logger?.warn(measurementFailure(error), 'Draft measurement failed')
    return null
  }
}
