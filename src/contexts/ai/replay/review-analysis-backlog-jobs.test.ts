import { describe, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import { ZodError } from 'zod/v4'
import { createAnalyzeReviewNowJobHandler } from './analyze-review-now-job.server'
import {
  createDrainReviewAnalysisBacklogJobHandler,
  DRAIN_REVIEW_ANALYSIS_BACKLOG_JOB_NAME,
} from './drain-review-analysis-backlog-job.server'
import { AI_BACKLOG_CLAIM_WINDOW_MILLIS } from './contracts'
import { AI_OPERATION_PROFILES } from '#/shared/ai-operation/ai-operation-profiles'
import { catalogueJobSlowAfterMs, jobTimeoutMs } from '#/shared/jobs/job-policy'

const job = (data: unknown) => ({ data }) as Job

describe('review analysis backlog jobs', () => {
  it('is slow only past a full pump, which claims for its window and then waits out the longest analysis', () => {
    const longestDeadline = Math.max(
      ...AI_OPERATION_PROFILES.filter((profile) => profile.command === 'analysis').map(
        (profile) => profile.requestDeadlineMs,
      ),
    )
    const slowAfter = catalogueJobSlowAfterMs(DRAIN_REVIEW_ANALYSIS_BACKLOG_JOB_NAME)

    expect(slowAfter).toBeDefined()
    expect(slowAfter).toBeGreaterThan(AI_BACKLOG_CLAIM_WINDOW_MILLIS + longestDeadline)
    expect(slowAfter).toBeLessThan(jobTimeoutMs(DRAIN_REVIEW_ANALYSIS_BACKLOG_JOB_NAME))
  })

  it('drains under the scope authorizer and logs only when something was claimed', async () => {
    const info = vi.fn()
    const authorizeScope = vi.fn(async () => true)
    const drain = vi
      .fn()
      .mockResolvedValueOnce({
        claimed: 0,
        completed: 0,
        rescheduled: 0,
        waitingForLane: 0,
        failed: 0,
        denied: 0,
        stopped: 0,
      })
      .mockResolvedValueOnce({
        claimed: 3,
        completed: 1,
        rescheduled: 0,
        waitingForLane: 1,
        failed: 0,
        denied: 1,
        stopped: 1,
      })
    const handler = createDrainReviewAnalysisBacklogJobHandler({
      drain,
      authorizeScope,
      logger: { info },
    })

    await handler(job({}))
    await handler(job({}))

    // The drain decides its entries with the authorizer the worker gave the
    // job, never with one of its own.
    expect(drain.mock.calls).toEqual([[{ authorizeScope }], [{ authorizeScope }]])
    expect(info).toHaveBeenCalledOnce()
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ claimed: 3, waitingForLane: 1, denied: 1, stopped: 1 }),
      'AI Review Analysis backlog drain completed',
    )
  })

  it("hands the drain the job's deadline signal and the worker's closing check", async () => {
    const drain = vi.fn(async () => ({
      claimed: 0,
      completed: 0,
      rescheduled: 0,
      waitingForLane: 0,
      failed: 0,
      denied: 0,
      stopped: 0,
    }))
    const authorizeScope = vi.fn(async () => true)
    const isClosing = () => false
    const deadline = new AbortController()
    const handler = createDrainReviewAnalysisBacklogJobHandler({
      drain,
      authorizeScope,
      logger: { info: vi.fn() },
      isClosing,
    })

    await handler(job({}), deadline.signal)

    expect(drain).toHaveBeenCalledExactlyOnceWith({
      authorizeScope,
      signal: deadline.signal,
      isClosing,
    })
  })

  it('analyses exactly the requested review', async () => {
    const drainReview = vi.fn(async () => ({ status: 'completed' as const }))
    const handler = createAnalyzeReviewNowJobHandler({ drainReview })

    await handler(
      job({
        organizationId: 'org-1',
        propertyId: '7f000000-0000-4000-8000-000000000001',
        reviewId: '7f000000-0000-4000-8000-000000000002',
      }),
    )

    expect(drainReview).toHaveBeenCalledWith({
      organizationId: 'org-1',
      propertyId: '7f000000-0000-4000-8000-000000000001',
      reviewId: '7f000000-0000-4000-8000-000000000002',
    })
  })

  it('refuses a payload that carries anything but identifiers', async () => {
    const drainReview = vi.fn()
    const handler = createAnalyzeReviewNowJobHandler({ drainReview })

    await expect(
      handler(
        job({
          organizationId: 'org-1',
          propertyId: '7f000000-0000-4000-8000-000000000001',
          reviewId: '7f000000-0000-4000-8000-000000000002',
          text: 'review text',
        }),
      ),
    ).rejects.toThrow(ZodError)
    expect(drainReview).not.toHaveBeenCalled()
  })
})
