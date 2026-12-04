// The drain's enrollment top-ups and its on-demand review: which Properties
// are advanced, by whom, and when the chain stops (drain-backlog.server.ts).
import { describe, expect, it } from 'vitest'
import { reviewId } from '#/shared/domain/ids'
import { AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM } from '../domain/admission-lanes'
import { AI_BACKLOG_CLAIM_WINDOW_MILLIS } from './contracts'
import { ENROLLMENT_TOP_UP_INTERVAL_MILLIS } from './drain-backlog.server'
import {
  BATCH,
  busy,
  COMPLETED,
  CONCURRENCY,
  deferred,
  entry,
  harness,
  manualAnswers,
  NOW,
  organization,
  ORGANIZATION_ID,
  property,
  PROPERTY_A,
  settle,
  spread,
} from './drain-backlog.test-fixtures'

describe('drainReviewAnalysisBacklog top-ups and on-demand reviews', () => {
  it('tops up a Property whose analyses settled, at most once per interval', async () => {
    const manual = manualAnswers()
    const test = harness(
      Array.from({ length: 4 }, (_, index) => entry(index + 1)),
      manual.answer,
    )

    const drained = test.drain()
    await settle()
    await manual.finish(1, COMPLETED)
    expect(test.advanceEnrollment).toHaveBeenCalledExactlyOnceWith({
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
    })
    test.time.now = NOW + ENROLLMENT_TOP_UP_INTERVAL_MILLIS - 1
    await manual.finish(1, COMPLETED)
    expect(test.advanceEnrollment).toHaveBeenCalledOnce()
    test.time.now = NOW + ENROLLMENT_TOP_UP_INTERVAL_MILLIS
    await manual.finish(1, COMPLETED)
    expect(test.advanceEnrollment).toHaveBeenCalledTimes(2)
    await manual.finish(1, COMPLETED)
    await drained
    expect(test.advanceEnrollment).toHaveBeenCalledTimes(2)
  })

  it('tops up a Property left within its interval on a later firing', async () => {
    const test = harness([entry(1), entry(2)], () => COMPLETED)

    await test.drain()
    expect(test.advanceEnrollment).toHaveBeenCalledOnce()

    test.time.now = NOW + ENROLLMENT_TOP_UP_INTERVAL_MILLIS
    await test.drain()
    expect(test.advanceEnrollment).toHaveBeenCalledTimes(2)
  })

  it('keeps refilling slots while a top-up is slow', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 2), manual.answer)
    const slow = deferred<unknown>()
    test.advanceEnrollment.mockImplementationOnce(() => slow.promise)

    const drained = test.drain()
    await settle()
    await manual.finish(BATCH, COMPLETED)

    expect(test.advanceEnrollment).toHaveBeenCalledOnce()
    expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)
    slow.resolve(undefined)
    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
  })

  it('keeps its settled work when a top-up fails, and records it', async () => {
    const test = harness([entry(1)], () => COMPLETED)
    const failure = new Error('enrollment store unavailable')
    test.advanceEnrollment.mockRejectedValueOnce(failure)

    await expect(test.drain()).resolves.toMatchObject({ completed: 1 })
    expect(test.logger.warn).toHaveBeenCalledWith(
      { err: failure, organizationId: ORGANIZATION_ID, propertyId: PROPERTY_A },
      'AI review analysis enrollment advance failed',
    )
  })

  it('waits at its end only for the top-up already running, and leaves the rest to the next pump', async () => {
    const manual = manualAnswers()
    const test = harness(
      [entry(1, { propertyId: property(1) }), entry(2, { propertyId: property(2) })],
      manual.answer,
    )
    const slow = deferred<unknown>()
    test.advanceEnrollment.mockImplementationOnce(() => slow.promise)

    const drained = test.drain()
    await settle()
    await manual.finish(2, COMPLETED)
    // Nothing is in flight and nothing is left: the pump is ending.
    slow.resolve(undefined)
    await drained
    expect(test.advanceEnrollment).toHaveBeenCalledExactlyOnceWith({
      organizationId: ORGANIZATION_ID,
      propertyId: property(1),
    })

    await test.drain()
    expect(test.advanceEnrollment).toHaveBeenLastCalledWith({
      organizationId: ORGANIZATION_ID,
      propertyId: property(2),
    })
  })

  it.each([
    ['the job is aborted', 'abort'],
    ['the worker begins shutting down', 'close'],
    ['the claim window has ended', 'window'],
  ] as const)('starts no further top-up once %s', async (_, stop) => {
    const manual = manualAnswers()
    const test = harness(
      [1, 2, 3].map((index) => entry(index, { propertyId: property(index) })),
      manual.answer,
    )
    const slow = deferred<unknown>()
    test.advanceEnrollment.mockImplementationOnce(() => slow.promise)
    const deadline = new AbortController()
    let closing = false

    const drained = test.drain({ signal: deadline.signal, isClosing: () => closing })
    await settle()
    await manual.finish(2, COMPLETED)
    expect(test.advanceEnrollment).toHaveBeenCalledOnce()

    if (stop === 'abort') deadline.abort()
    if (stop === 'close') closing = true
    if (stop === 'window') test.time.now = NOW + AI_BACKLOG_CLAIM_WINDOW_MILLIS
    slow.resolve(undefined)
    await settle()
    await manual.finish(1, COMPLETED)
    await drained

    expect(test.advanceEnrollment).toHaveBeenCalledOnce()
  })

  it('lets a top-up stop between pages when the worker begins closing mid-top-up', async () => {
    const PAGES_A_TOP_UP_WOULD_PIN = 5
    const test = harness([entry(1), entry(2)], () => COMPLETED)
    const deadline = new AbortController()
    let closing = false
    let pagesPinned = 0
    // A feed that pins a page, then looks at the stop it was handed before the
    // next one, as the real advance does. The worker begins closing after page one.
    test.advanceEnrollment.mockImplementation(async (_scope, stop) => {
      for (let page = 0; page < PAGES_A_TOP_UP_WOULD_PIN; page += 1) {
        if (stop?.signal?.aborted === true || stop?.isClosing?.() === true) break
        pagesPinned += 1
        closing = true
      }
      return { status: 'waiting_for_replay' }
    })

    await test.drain({ signal: deadline.signal, isClosing: () => closing })

    expect(test.advanceEnrollment).toHaveBeenCalled()
    expect(pagesPinned).toBe(1)
  })

  it("hands a top-up the drain's job signal", async () => {
    const test = harness([entry(1)], () => COMPLETED)
    const deadline = new AbortController()

    await test.drain({ signal: deadline.signal, isClosing: () => false })

    expect(test.advanceEnrollment).toHaveBeenCalledExactlyOnceWith(
      { organizationId: ORGANIZATION_ID, propertyId: PROPERTY_A },
      expect.objectContaining({ signal: deadline.signal }),
    )
  })

  it("advances only its own Property after an on-demand review, never the pump's due top-ups", async () => {
    const manual = manualAnswers()
    const requested = entry(9, { priority: 'interactive', propertyId: property(9) })
    const pumped = [1, 2].map((index) =>
      entry(index, { organizationId: organization(1), propertyId: property(index) }),
    )
    const test = harness([requested, ...pumped], (claimed, index) =>
      claimed === requested ? COMPLETED : manual.answer(claimed, index),
    )
    // The pump is handed the two history entries and nothing more.
    test.backlog.claimReady
      .mockImplementation(async () => [])
      .mockImplementationOnce(async () => pumped)
    const slow = deferred<unknown>()
    test.advanceEnrollment.mockImplementationOnce(() => slow.promise)

    // The pump settles two Properties: one top-up runs (slowly), one is due.
    const drained = test.drain()
    await settle()
    await manual.finish(2, COMPLETED)
    expect(test.advanceEnrollment).toHaveBeenCalledOnce()

    // The on-demand job neither waits for that top-up nor runs the due one.
    await expect(
      test.drainReview({
        organizationId: ORGANIZATION_ID,
        propertyId: property(9),
        reviewId: requested.reviewId,
      }),
    ).resolves.toEqual({ status: 'completed' })
    expect(test.advanceEnrollment.mock.calls.map(([scope]) => scope)).toEqual([
      { organizationId: organization(1), propertyId: property(1) },
      { organizationId: ORGANIZATION_ID, propertyId: property(9) },
    ])

    slow.resolve(undefined)
    await drained
  })

  it('records an on-demand enrollment advance that failed, and still reports completed', async () => {
    const requested = entry(1, { priority: 'interactive' })
    const test = harness([requested], () => COMPLETED)
    const failure = new Error('enrollment store unavailable')
    test.advanceEnrollment.mockRejectedValueOnce(failure)

    await expect(
      test.drainReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: requested.reviewId,
      }),
    ).resolves.toEqual({ status: 'completed' })
    expect(test.logger.warn).toHaveBeenCalledExactlyOnceWith(
      { err: failure, organizationId: ORGANIZATION_ID, propertyId: PROPERTY_A },
      'AI review analysis enrollment advance failed',
    )
  })

  it('leaves an on-demand review queued, untried, while an AI execution control is stopped', async () => {
    const requested = entry(1, { priority: 'interactive' })
    const test = harness([requested], () => ({ status: 'stopped' }))

    await expect(
      test.drainReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: requested.reviewId,
      }),
    ).resolves.toEqual({ status: 'waiting', retryAtEpochMillis: NOW + 60_000 })
    expect(test.backlog.release).toHaveBeenCalledExactlyOnceWith({
      eventEnvelopeId: requested.eventEnvelopeId,
      organizationId: ORGANIZATION_ID,
      nextAttemptAtEpochMillis: NOW + 60_000,
      nowEpochMillis: NOW,
    })
    expect(test.backlog.reschedule).not.toHaveBeenCalled()
    expect(test.backlog.complete).not.toHaveBeenCalled()
  })

  it('runs an on-demand review on the interactive lane with headroom for drafts', async () => {
    const requested = entry(1, { priority: 'interactive' })
    const test = harness([requested], () => COMPLETED)

    await expect(
      test.drainReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: requested.reviewId,
      }),
    ).resolves.toEqual({ status: 'completed' })
    expect(test.analyzeReviewEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        lane: 'interactive',
        admissionHeadroom: AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
      }),
    )
    expect(test.advanceEnrollment).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
    })
  })

  it('records an on-demand attempt that threw on the interactive lane', async () => {
    const requested = entry(1, { priority: 'interactive', attempts: 2 })
    const failure = new Error('operation store unavailable')
    const test = harness([requested], () => {
      throw failure
    })

    await expect(
      test.drainReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: requested.reviewId,
      }),
    ).resolves.toEqual({ status: 'failed' })
    expect(test.logger.warn).toHaveBeenCalledExactlyOnceWith(
      {
        err: failure,
        eventEnvelopeId: requested.eventEnvelopeId,
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: requested.reviewId,
        attempts: 2,
        lane: 'interactive',
      },
      'AI review analysis backlog entry failed',
    )
    expect(test.advanceEnrollment).not.toHaveBeenCalled()
  })

  it('reports an on-demand review that is not waiting', async () => {
    const test = harness([], () => COMPLETED)

    await expect(
      test.drainReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: reviewId('7c000000-0000-4000-8000-000000000999'),
      }),
    ).resolves.toEqual({ status: 'not_pending' })
    expect(test.analyzeReviewEvent).not.toHaveBeenCalled()
  })

  it('leaves a busy on-demand review queued for the next drain', async () => {
    const requested = entry(1, { priority: 'interactive' })
    const test = harness([requested], () => busy('property', NOW + 20_000))

    await expect(
      test.drainReview({
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_A,
        reviewId: requested.reviewId,
      }),
    ).resolves.toEqual({ status: 'waiting', retryAtEpochMillis: NOW + 20_000 })
    expect(test.backlog.reschedule).toHaveBeenCalledOnce()
  })
})
