import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  answered,
  createAdapter,
  listInput,
  refused,
} from '#/shared/testing/google-review-api-adapter.test-fixtures'

const spanLog = vi.hoisted(() => ({ error: vi.fn(), debug: vi.fn() }))
vi.mock('#/shared/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/shared/observability/logger')>()),
  getLogger: () => spanLog,
}))

async function settled(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise
  } catch (error) {
    return error as Record<string, unknown>
  }
  throw new Error('expected the call to throw')
}

// `trace` logs an ERRO line for anything its callback throws. Our own gate pacing a
// connection is an expected answer, not a failed span, so the adapter hands it
// back to `trace` as a value and throws the same error once the span has closed.
describe('GoogleReviewApiAdapter span logging on a rate limit', () => {
  beforeEach(() => {
    spanLog.error.mockClear()
    spanLog.debug.mockClear()
  })

  it('logs no span error when our own gate refuses the call, and throws the same failure', async () => {
    const { adapter } = createAdapter({
      execute: refused('admission_denied', {
        admissionCode: 'quota_exhausted',
        retryAfterMs: 1_200,
      }),
    })

    const error = await settled(adapter.listReviewsPage(listInput()))

    expect(error).toMatchObject({
      _tag: 'GbpApiError',
      operation: 'reviews.list',
      code: 'rate_limited',
      dispatch: 'not_sent',
      executionAdmissionCode: 'quota_exhausted',
    })
    expect(error.retryAfterMs).toBeGreaterThanOrEqual(5_000)
    expect(spanLog.error).not.toHaveBeenCalled()
    expect(spanLog.debug).toHaveBeenCalledWith(
      expect.objectContaining({ span: 'googleReviewApi.reviews.list' }),
      expect.stringContaining('googleReviewApi.reviews.list'),
    )
  })

  it('logs no span error for a Google 429, which the executor logs as its own warning', async () => {
    const { adapter } = createAdapter({ execute: answered(429, { retryAfter: '7' }) })

    const error = await settled(adapter.listReviewsPage(listInput()))

    expect(error).toMatchObject({
      code: 'rate_limited',
      dispatch: 'answered',
      providerStatus: 429,
      retryAfterMs: 7_000,
    })
    expect(spanLog.error).not.toHaveBeenCalled()
  })

  it.each([
    ['an upstream failure', answered(503)],
    ['a transport error', refused('transport_error')],
    [
      'a refusal that is not pacing',
      refused('admission_denied', { admissionCode: 'coordination_unavailable' }),
    ],
  ])('still logs the span error for %s', async (_label, execute) => {
    const { adapter } = createAdapter({ execute })

    await settled(adapter.listReviewsPage(listInput()))

    expect(spanLog.error).toHaveBeenCalledTimes(1)
    expect(spanLog.error).toHaveBeenCalledWith(
      expect.objectContaining({ span: 'googleReviewApi.reviews.list' }),
      expect.stringContaining('Span googleReviewApi.reviews.list failed'),
    )
  })
})
