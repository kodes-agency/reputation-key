import { describe, expect, it, vi } from 'vitest'
import { organizationId, propertyId, reviewId } from '#/shared/domain/ids'
import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import {
  AI_ADMISSION_IN_FLIGHT,
  AI_ON_DEMAND_ANALYSIS_INTERACTIVE_HEADROOM,
  type AiAdmissionScope,
} from '../domain/admission-lanes'
import type {
  AiReviewAnalysisBacklogEntry,
  AiReviewAnalysisBacklogPort,
} from './contracts'
import {
  AI_BACKFILL_OPERATION_HORIZON_MILLIS,
  type AnalyzeReviewEventResult,
} from '../analysis/analyze-review-event.server'
import {
  AI_BACKLOG_CLAIM_LEASE_MILLIS,
  AI_BACKLOG_CLAIM_WINDOW_MILLIS,
  AI_BACKLOG_DRAIN_CONCURRENCY,
} from './contracts'
import {
  AI_BACKLOG_REFILL_BATCH,
  createDrainReviewAnalysisBacklog,
  ENROLLMENT_TOP_UP_INTERVAL_MILLIS,
  HELD_RETRY_DELAY_MILLIS,
  type DrainReviewAnalysisBacklogInput,
} from './drain-backlog.server'

const NOW = Date.parse('2026-09-15T12:00:00.000Z')
const ORGANIZATION_ID = organizationId('drain-backlog-org')
const PROPERTY_A = propertyId('7a000000-0000-4000-8000-000000000001')
const PROPERTY_B = propertyId('7a000000-0000-4000-8000-000000000002')
const CONCURRENCY = AI_BACKLOG_DRAIN_CONCURRENCY
const BATCH = AI_BACKLOG_REFILL_BATCH

function property(index: number) {
  return propertyId(`7a000000-0000-4000-8000-${String(index).padStart(12, '0')}`)
}

function organization(index: number) {
  return organizationId(`drain-backlog-org-${index}`)
}

function entry(
  index: number,
  overrides: Partial<AiReviewAnalysisBacklogEntry> = {},
): AiReviewAnalysisBacklogEntry {
  return {
    eventEnvelopeId: `7b000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    organizationId: ORGANIZATION_ID,
    propertyId: PROPERTY_A,
    reviewId: reviewId(`7c000000-0000-4000-8000-${String(index).padStart(12, '0')}`),
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: index,
    origin: 'historical_onboarding',
    priority: 'background',
    attempts: 0,
    firstStartedAtEpochMillis: NOW - 1_000,
    ...overrides,
  }
}

/**
 * `count` entries spread over several Organizations and many Properties, so no
 * Organization or Property reaches its in-flight cap by itself.
 */
function spread(count: number, first = 1): AiReviewAnalysisBacklogEntry[] {
  return Array.from({ length: count }, (_, offset) => {
    const index = first + offset
    return entry(index, {
      organizationId: organization(index % 4),
      propertyId: property(index),
    })
  })
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

/** Let every promise chain the pump started run to its next real wait. */
async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

type Answer = (
  entry: AiReviewAnalysisBacklogEntry,
  index: number,
) => AnalyzeReviewEventResult | Promise<AnalyzeReviewEventResult>

/**
 * The drain over an in-memory backlog and a clock the test moves. The backlog
 * hands out its queue in order, honouring the claim's caps and exclusions; an
 * entry that is put back is not offered again in the same test.
 */
function harness(
  queue: ReadonlyArray<AiReviewAnalysisBacklogEntry>,
  answer: Answer,
  options: Readonly<{
    /** Current policy for one Organization and Property. Allows by default. */
    authorize?: (organizationId: OrganizationId, propertyId: PropertyId) => boolean
  }> = {},
) {
  const time = { now: NOW }
  const waiting = [...queue]
  const everything = [...queue]
  let calls = 0
  let running = 0
  const stats = { mostAtOnce: 0 }
  const analyzeReviewEvent = vi.fn(
    async (input: Readonly<{ eventEnvelopeId: string }>) => {
      const claimed = everything.find((e) => e.eventEnvelopeId === input.eventEnvelopeId)
      if (!claimed) throw new Error('analysed an entry nobody claimed')
      running += 1
      stats.mostAtOnce = Math.max(stats.mostAtOnce, running)
      try {
        return await answer(claimed, calls++)
      } finally {
        running -= 1
      }
    },
  )
  const backlog = {
    enqueue: vi.fn(),
    claimReady: vi.fn(
      async (input: Parameters<AiReviewAnalysisBacklogPort['claimReady']>[0]) => {
        const perProperty = new Map<string, number>()
        const taken: AiReviewAnalysisBacklogEntry[] = []
        for (const candidate of [...waiting]) {
          if (taken.length >= input.limit) break
          if (input.excludedOrganizationIds.includes(candidate.organizationId)) continue
          if (input.excludedPropertyIds.includes(candidate.propertyId)) continue
          const count = perProperty.get(candidate.propertyId) ?? 0
          if (count >= input.perProperty) continue
          perProperty.set(candidate.propertyId, count + 1)
          taken.push(candidate)
          waiting.splice(waiting.indexOf(candidate), 1)
        }
        return taken
      },
    ),
    requeueExpiredClaims: vi.fn(async () => 0),
    claimForReview: vi.fn(async () => queue[0] ?? null),
    complete: vi.fn(async () => {}),
    reschedule: vi.fn(async () => {}),
    release: vi.fn(async () => {}),
    readProgress: vi.fn(),
    hasPendingForReview: vi.fn(),
  } satisfies AiReviewAnalysisBacklogPort
  const logger = { warn: vi.fn() }
  const advanceEnrollment = vi.fn(async (_scope: unknown): Promise<unknown> => ({
    status: 'waiting_for_replay',
  }))
  const authorizeScope = vi.fn(
    async (organizationId: OrganizationId, propertyId: PropertyId) =>
      options.authorize?.(organizationId, propertyId) ?? true,
  )
  const backlogDrain = createDrainReviewAnalysisBacklog({
    backlog,
    analyzeReviewEvent,
    nowEpochMillis: () => time.now,
    logger,
    advanceEnrollment,
  })
  return {
    time,
    stats,
    backlog,
    analyzeReviewEvent,
    authorizeScope,
    logger,
    advanceEnrollment,
    /** One firing of the recurring drain, under the test's policy. */
    drain: (input: Partial<DrainReviewAnalysisBacklogInput> = {}) =>
      backlogDrain.drain({ authorizeScope, ...input }),
    drainReview: backlogDrain.drainReview,
    /** The exclusions the n-th claim passed (from 0). */
    claimInput: (index: number) => {
      const call = backlog.claimReady.mock.calls[index]
      if (!call) throw new Error(`no claim ${index}`)
      return call[0]
    },
  }
}

/**
 * Analyses the test finishes by hand: `next()` is the oldest unanswered one.
 */
function manualAnswers() {
  const open: Array<{
    entry: AiReviewAnalysisBacklogEntry
    finish: (result: AnalyzeReviewEventResult) => void
  }> = []
  const answer: Answer = (claimed) => {
    const pending = deferred<AnalyzeReviewEventResult>()
    open.push({ entry: claimed, finish: pending.resolve })
    return pending.promise
  }
  const finish = async (count: number, result: AnalyzeReviewEventResult) => {
    for (const item of open.splice(0, count)) item.finish(result)
    await settle()
  }
  /** Finish every open analysis of an entry `which` picks. */
  const finishWhere = async (
    which: (entry: AiReviewAnalysisBacklogEntry) => boolean,
    result: AnalyzeReviewEventResult,
  ) => {
    for (const item of open.filter((candidate) => which(candidate.entry))) {
      open.splice(open.indexOf(item), 1)
      item.finish(result)
    }
    await settle()
  }
  return { answer, open, finish, finishWhere }
}

const COMPLETED: AnalyzeReviewEventResult = { status: 'completed' }

function busy(
  scope: AiAdmissionScope,
  retryAtEpochMillis: number,
): AnalyzeReviewEventResult {
  return {
    status: 'retry',
    retryAtEpochMillis,
    code: 'admission_busy',
    admissionScope: scope,
  }
}

describe('drainReviewAnalysisBacklog', () => {
  it('runs claimed entries in their lane from their first start and removes settled ones', async () => {
    const first = entry(1)
    const test = harness([first], () => COMPLETED)

    await expect(test.drain()).resolves.toEqual({
      claimed: 1,
      completed: 1,
      rescheduled: 0,
      waitingForLane: 0,
      failed: 0,
      denied: 0,
      stopped: 0,
    })
    expect(test.claimInput(0)).toEqual({
      nowEpochMillis: NOW,
      leaseMillis: AI_BACKLOG_CLAIM_LEASE_MILLIS,
      perProperty: AI_ADMISSION_IN_FLIGHT.property.background,
      limit: CONCURRENCY,
      excludedOrganizationIds: [],
      excludedPropertyIds: [],
      turn: 0,
    })
    expect(test.analyzeReviewEvent).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      propertyId: PROPERTY_A,
      reviewId: first.reviewId,
      sourceEpoch: 1,
      sourceRevision: 1,
      analysisSequence: 1,
      eventEnvelopeId: first.eventEnvelopeId,
      disposition: 'pending',
      eventRecordedAtEpochMillis: NOW - 1_000,
      operationHorizonMillis: AI_BACKFILL_OPERATION_HORIZON_MILLIS,
      execution: 'execute',
      lane: 'background',
    })
    expect(test.backlog.complete).toHaveBeenCalledWith({
      eventEnvelopeId: first.eventEnvelopeId,
      organizationId: ORGANIZATION_ID,
    })
  })

  it.each([
    { status: 'replayed' },
    { status: 'terminal' },
    { status: 'generation_changed' },
  ] as const)('treats %o as done', async (result) => {
    const test = harness([entry(1)], () => result)

    await test.drain()

    expect(test.backlog.complete).toHaveBeenCalledOnce()
    expect(test.backlog.reschedule).not.toHaveBeenCalled()
  })

  it('returns lapsed claims to the queue before it claims', async () => {
    const test = harness([entry(1)], () => COMPLETED)

    await test.drain()

    expect(test.backlog.requeueExpiredClaims).toHaveBeenCalledExactlyOnceWith({
      nowEpochMillis: NOW,
    })
    expect(test.backlog.requeueExpiredClaims.mock.invocationCallOrder[0]).toBeLessThan(
      test.backlog.claimReady.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('ends once a claim finds nothing and nothing is in flight', async () => {
    const test = harness(spread(3), () => COMPLETED)

    await expect(test.drain()).resolves.toMatchObject({ claimed: 3, completed: 3 })
    // The claim that brought the work, then the one that found nothing.
    expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)
  })

  it('keeps every slot full, refilling in batches, never above its concurrency', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 3), manual.answer)

    const drained = test.drain()
    await settle()
    expect(manual.open).toHaveLength(CONCURRENCY)
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()

    // A slot short of a batch: no claim for it alone.
    await manual.finish(BATCH - 1, COMPLETED)
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
    // The batch is free: one claim refills all of it.
    await manual.finish(1, COMPLETED)
    expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)
    expect(test.claimInput(1)).toMatchObject({ limit: BATCH, turn: 1 })
    expect(manual.open).toHaveLength(CONCURRENCY)

    while (manual.open.length > 0) await manual.finish(BATCH, COMPLETED)
    await expect(drained).resolves.toMatchObject({
      claimed: CONCURRENCY * 3,
      completed: CONCURRENCY * 3,
    })
    expect(test.stats.mostAtOnce).toBe(CONCURRENCY)
  })

  it('after a short claim, waits for a further batch before asking again', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY - BATCH), manual.answer)

    const drained = test.drain()
    await settle()
    expect(manual.open).toHaveLength(CONCURRENCY - BATCH)

    // A batch of slots is free from the start, but the claim came back short:
    // nothing more is asked for until a further batch finishes.
    await manual.finish(BATCH - 1, COMPLETED)
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
    await manual.finish(1, COMPLETED)
    expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)

    while (manual.open.length > 0) await manual.finish(BATCH, COMPLETED)
    await drained
  })

  it('leaves the backlog to a pump already running in this process', async () => {
    const manual = manualAnswers()
    const test = harness([entry(1)], manual.answer)

    const first = test.drain()
    await settle()
    await expect(test.drain()).resolves.toEqual({
      claimed: 0,
      completed: 0,
      rescheduled: 0,
      waitingForLane: 0,
      failed: 0,
      denied: 0,
      stopped: 0,
    })
    expect(test.backlog.requeueExpiredClaims).toHaveBeenCalledOnce()
    await manual.finish(1, COMPLETED)

    await expect(first).resolves.toMatchObject({ completed: 1 })
    // The guard is released: the next firing pumps again.
    await expect(test.drain()).resolves.toMatchObject({ claimed: 0 })
    expect(test.backlog.requeueExpiredClaims).toHaveBeenCalledTimes(2)
  })

  it('stops claiming once its claim window has passed and lets the tail finish', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 2), manual.answer)

    const drained = test.drain()
    await settle()
    test.time.now = NOW + AI_BACKLOG_CLAIM_WINDOW_MILLIS
    await manual.finish(CONCURRENCY - 1, COMPLETED)
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
    expect(manual.open).toHaveLength(1)

    await manual.finish(1, COMPLETED)
    await expect(drained).resolves.toMatchObject({
      claimed: CONCURRENCY,
      completed: CONCURRENCY,
    })
  })

  it('stops claiming when the job is aborted, and lets the tail finish', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 2), manual.answer)
    const deadline = new AbortController()

    const drained = test.drain({ signal: deadline.signal })
    await settle()
    deadline.abort()
    await manual.finish(CONCURRENCY, COMPLETED)

    await expect(drained).resolves.toMatchObject({ completed: CONCURRENCY })
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
  })

  it('stops claiming when the worker begins shutting down', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 2), manual.answer)
    let closing = false

    const drained = test.drain({ isClosing: () => closing })
    await settle()
    closing = true
    await manual.finish(CONCURRENCY, COMPLETED)

    await expect(drained).resolves.toMatchObject({ completed: CONCURRENCY })
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
  })

  it('pauses all claiming while the global lane is busy, across firings, until its retry time', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 3), manual.answer)
    const retryAt = NOW + 4_000

    const drained = test.drain()
    await settle()
    await manual.finish(1, busy('global', retryAt))
    await manual.finish(BATCH * 2, COMPLETED)
    // Slots are free, but the lane said wait.
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()

    test.time.now = retryAt
    await manual.finish(1, COMPLETED)
    expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)
    expect(test.claimInput(1).limit).toBe(BATCH * 2 + 2)

    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
    expect(test.backlog.reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ nextAttemptAtEpochMillis: retryAt }),
    )
  })

  it('does not even start a firing while the global lane is busy', async () => {
    const manual = manualAnswers()
    const test = harness(spread(2), manual.answer)

    const drained = test.drain()
    await settle()
    await manual.finish(2, busy('global', NOW + 4_000))
    await drained

    await expect(test.drain()).resolves.toMatchObject({ claimed: 0 })
    expect(test.backlog.requeueExpiredClaims).toHaveBeenCalledOnce()
  })

  it.each([
    ['organization', 'excludedOrganizationIds', organization(1)],
    ['property', 'excludedPropertyIds', property(1)],
  ] as const)(
    'leaves a busy %s out of the claims until its retry time',
    async (scope, field, refused) => {
      const manual = manualAnswers()
      const test = harness(spread(CONCURRENCY * 3), manual.answer)
      const retryAt = NOW + 4_000

      const drained = test.drain()
      await settle()
      // The first claimed entry is property 1 of organization 1.
      await manual.finish(1, busy(scope, retryAt))
      await manual.finish(BATCH - 1, COMPLETED)
      expect(test.claimInput(1)[field]).toContain(refused)

      // Still waited on by the next firing's claims, until the retry time.
      test.time.now = retryAt
      await manual.finish(BATCH, COMPLETED)
      expect(test.claimInput(2)[field]).not.toContain(refused)

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    },
  )

  it('keeps a busy scope out of the next firing too', async () => {
    const manual = manualAnswers()
    const test = harness(
      [entry(1, { organizationId: organization(1) }), ...spread(2, 2)],
      manual.answer,
    )

    const first = test.drain()
    await settle()
    await manual.finish(3, busy('organization', NOW + 4_000))
    await first

    test.time.now = NOW + 1_000
    await test.drain()
    const lastClaim = test.backlog.claimReady.mock.calls.at(-1)?.[0]
    expect(lastClaim?.excludedOrganizationIds).toContain(organization(1))
  })

  it("waits a requested review's busy lane on its Property only", async () => {
    const manual = manualAnswers()
    const requested = entry(1, { priority: 'interactive', propertyId: property(1) })
    const test = harness([requested, ...spread(CONCURRENCY * 2, 2)], manual.answer)

    const drained = test.drain()
    await settle()
    await manual.finish(1, busy('global', NOW + 4_000))
    await manual.finish(BATCH - 1, COMPLETED)

    // The interactive lane is not history's: background claiming goes on.
    expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)
    expect(test.claimInput(1).excludedPropertyIds).toContain(property(1))

    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
  })

  it('reschedules a provider retry and a thrown attempt without losing the entry', async () => {
    const thrown = entry(2, { propertyId: PROPERTY_B, attempts: 4 })
    const failure = new Error('store unavailable')
    const test = harness([entry(1), thrown], (_entry, index) => {
      if (index === 0) {
        return {
          status: 'retry',
          retryAtEpochMillis: NOW + 8_000,
          code: 'provider_unavailable',
        }
      }
      throw failure
    })

    await expect(test.drain()).resolves.toMatchObject({ rescheduled: 1, failed: 1 })
    expect(test.backlog.reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ nextAttemptAtEpochMillis: NOW + 8_000 }),
    )
    expect(test.backlog.reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ nextAttemptAtEpochMillis: NOW + 60_000 }),
    )
    expect(test.backlog.complete).not.toHaveBeenCalled()
    // Only the thrown attempt is recorded, by identifier; the provider retry
    // is an ordinary outcome and says nothing.
    expect(test.logger.warn).toHaveBeenCalledExactlyOnceWith(
      {
        err: failure,
        eventEnvelopeId: thrown.eventEnvelopeId,
        organizationId: ORGANIZATION_ID,
        propertyId: PROPERTY_B,
        reviewId: thrown.reviewId,
        attempts: 4,
        lane: 'background',
      },
      'AI review analysis backlog entry failed',
    )
  })

  it('records a thrown non-Error by identifier only, never the thrown value', async () => {
    const test = harness([entry(1)], () => COMPLETED)
    test.analyzeReviewEvent.mockRejectedValueOnce('Guest wrote: the room was cold')

    await expect(test.drain()).resolves.toMatchObject({ failed: 1 })
    expect(test.logger.warn).toHaveBeenCalledExactlyOnceWith(
      expect.not.objectContaining({ err: expect.anything() }),
      'AI review analysis backlog entry failed',
    )
    expect(JSON.stringify(test.logger.warn.mock.calls)).not.toContain('room was cold')
  })

  it('asks current policy about each entry for its own Organization and Property', async () => {
    const otherOrganization = organizationId('drain-backlog-other-org')
    const entries = [
      entry(1, { propertyId: PROPERTY_A }),
      entry(2, { propertyId: PROPERTY_A }),
      entry(3, { organizationId: otherOrganization, propertyId: PROPERTY_B }),
    ]
    const test = harness(entries, () => COMPLETED)

    await expect(test.drain()).resolves.toMatchObject({ completed: 3, denied: 0 })
    expect(test.authorizeScope.mock.calls).toEqual([
      [ORGANIZATION_ID, PROPERTY_A],
      [ORGANIZATION_ID, PROPERTY_A],
      [otherOrganization, PROPERTY_B],
    ])
  })

  it('returns a refused entry untried and leaves its Property out for the hold', async () => {
    const refused = entry(1, { attempts: 2 })
    const allowed = entry(2, { propertyId: PROPERTY_B })
    const test = harness([refused, allowed], () => COMPLETED, {
      authorize: (_organization, candidate) => candidate === PROPERTY_B,
    })

    await expect(test.drain()).resolves.toMatchObject({
      claimed: 2,
      completed: 1,
      denied: 1,
    })
    expect(test.analyzeReviewEvent.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ eventEnvelopeId: allowed.eventEnvelopeId }),
    ])
    expect(test.backlog.release).toHaveBeenCalledExactlyOnceWith({
      eventEnvelopeId: refused.eventEnvelopeId,
      organizationId: ORGANIZATION_ID,
      nextAttemptAtEpochMillis: NOW + HELD_RETRY_DELAY_MILLIS,
      nowEpochMillis: NOW,
    })
    // `reschedule` counts an attempt and `complete` removes the entry.
    expect(test.backlog.reschedule).not.toHaveBeenCalled()
    expect(test.logger.warn).not.toHaveBeenCalled()
    expect(test.claimInput(1).excludedPropertyIds).toEqual([PROPERTY_A])

    // The next firing still leaves it out, until the hold ends.
    test.time.now = NOW + HELD_RETRY_DELAY_MILLIS - 1
    await test.drain()
    expect(test.backlog.claimReady.mock.calls.at(-1)?.[0].excludedPropertyIds).toEqual([
      PROPERTY_A,
    ])
    test.time.now = NOW + HELD_RETRY_DELAY_MILLIS
    await test.drain()
    expect(test.backlog.claimReady.mock.calls.at(-1)?.[0].excludedPropertyIds).toEqual([])
  })

  it('fails the drain when policy cannot be read, after the analyses in flight finish', async () => {
    const outage = new Error('policy unavailable')
    const manual = manualAnswers()
    const test = harness(spread(3), manual.answer)
    test.authorizeScope
      .mockImplementationOnce(async () => true)
      .mockRejectedValueOnce(outage)

    const drained = test.drain()
    const failed = expect(drained).rejects.toBe(outage)
    await settle()
    expect(manual.open).toHaveLength(2)
    await manual.finish(2, COMPLETED)
    await failed
    // The entry whose policy failed is neither attempted nor put back: its
    // claim lapses. No claim follows the failure.
    expect(test.analyzeReviewEvent).toHaveBeenCalledTimes(2)
    expect(test.backlog.release).not.toHaveBeenCalled()
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
    // The failed firing releases the process guard, so the next one can drain.
    await expect(test.drain()).resolves.toMatchObject({ claimed: 0 })
  })

  it('fails the drain when the claim itself fails', async () => {
    const outage = new Error('database unavailable')
    const test = harness([entry(1)], () => COMPLETED)
    test.backlog.claimReady.mockRejectedValueOnce(outage)

    await expect(test.drain()).rejects.toBe(outage)
    await expect(test.drain()).resolves.toMatchObject({ completed: 1 })
  })

  // An operator has stopped Review Analysis with the AI execution controls. The
  // analysis use case says so instead of settling the review, and the entry is
  // returned exactly as a policy refusal returns it: it waits for the restore.
  it('returns an entry untried while an AI execution control is stopped, and pauses claiming', async () => {
    const held = entry(1, { attempts: 2 })
    const test = harness([held, ...spread(2, 2)], (claimed) =>
      claimed === held ? { status: 'stopped' } : COMPLETED,
    )

    await expect(test.drain()).resolves.toMatchObject({
      claimed: 3,
      stopped: 1,
      completed: 2,
    })
    expect(test.backlog.release).toHaveBeenCalledExactlyOnceWith({
      eventEnvelopeId: held.eventEnvelopeId,
      organizationId: ORGANIZATION_ID,
      nextAttemptAtEpochMillis: NOW + HELD_RETRY_DELAY_MILLIS,
      nowEpochMillis: NOW,
    })
    // `reschedule` counts an attempt and `complete` removes the entry.
    expect(test.backlog.reschedule).not.toHaveBeenCalled()
    // Nothing more is claimed while the stop holds, in this firing or the next.
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
    test.time.now = NOW + HELD_RETRY_DELAY_MILLIS - 1
    await expect(test.drain()).resolves.toMatchObject({ claimed: 0 })
    expect(test.backlog.claimReady).toHaveBeenCalledOnce()
    test.time.now = NOW + HELD_RETRY_DELAY_MILLIS
    await test.drain()
    expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)
  })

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
