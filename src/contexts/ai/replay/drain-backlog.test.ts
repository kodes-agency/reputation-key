import { describe, expect, it } from 'vitest'
import { organizationId } from '#/shared/domain/ids'
import { AI_ADMISSION_IN_FLIGHT } from '../domain/admission-lanes'
import { AI_BACKFILL_OPERATION_HORIZON_MILLIS } from '../analysis/analyze-review-event.server'
import {
  AI_BACKLOG_CLAIM_LEASE_MILLIS,
  AI_BACKLOG_CLAIM_WINDOW_MILLIS,
} from './contracts'
import { HELD_RETRY_DELAY_MILLIS, IDLE_CHECK_MILLIS } from './drain-backlog.server'
import {
  BATCH,
  busy,
  COMPLETED,
  CONCURRENCY,
  entry,
  harness,
  manualAnswers,
  NOW,
  organization,
  ORGANIZATION_ID,
  property,
  PROPERTY_A,
  PROPERTY_B,
  settle,
  spread,
} from './drain-backlog.test-fixtures'

/** The room each scope has left under `cap`, given the analyses still open. */
function roomAfter(
  open: ReadonlyArray<{ entry: Record<string, unknown> }>,
  key: 'organizationId' | 'propertyId',
  cap: number,
) {
  const held = new Map<unknown, number>()
  for (const { entry: claimed } of open) {
    held.set(claimed[key], (held.get(claimed[key]) ?? 0) + 1)
  }
  return new Map([...held].map(([scope, count]) => [scope, cap - count]))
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
      perOrganization: AI_ADMISSION_IN_FLIGHT.organization.background,
      limit: CONCURRENCY,
      excludedOrganizationIds: [],
      excludedPropertyIds: [],
      excludedBackgroundOrganizationIds: [],
      excludedBackgroundPropertyIds: [],
      backgroundPaused: false,
      turn: 0,
      propertyCursors: new Map(),
      organizationRoom: new Map(),
      propertyRoom: new Map(),
      interactive: {
        perProperty: AI_ADMISSION_IN_FLIGHT.property.interactive,
        perOrganization: AI_ADMISSION_IN_FLIGHT.organization.interactive,
        globalRoom: AI_ADMISSION_IN_FLIGHT.global.interactive,
        organizationRoom: new Map(),
        propertyRoom: new Map(),
      },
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

  it("never hands out more of one Organization's or Property's work than its in-flight cap", async () => {
    const manual = manualAnswers()
    const cap = AI_ADMISSION_IN_FLIGHT.property.background
    const test = harness(
      Array.from({ length: CONCURRENCY * 3 }, (_, index) => entry(index + 1)),
      manual.answer,
    )

    const drained = test.drain()
    await settle()
    // One Property of one Organization: its caps, not the pump's, bound it.
    expect(manual.open).toHaveLength(
      Math.min(cap, AI_ADMISSION_IN_FLIGHT.organization.background),
    )

    // The claim came back short of the pump's slots: a batch must finish.
    await manual.finish(BATCH, COMPLETED)
    const refill = test.claimInput(1)
    expect(refill.limit).toBe(CONCURRENCY - cap + BATCH)
    expect(refill.propertyRoom).toEqual(new Map([[PROPERTY_A, BATCH]]))
    expect(refill.organizationRoom).toEqual(
      new Map([
        [ORGANIZATION_ID, AI_ADMISSION_IN_FLIGHT.organization.background - cap + BATCH],
      ]),
    )
    expect(manual.open).toHaveLength(cap)

    while (manual.open.length > 0) await manual.finish(BATCH, COMPLETED)
    await drained
    expect(test.stats.mostAtOnce).toBe(cap)
  })

  it("caps an Organization's work across its Properties from the first claim", async () => {
    const manual = manualAnswers()
    const cap = AI_ADMISSION_IN_FLIGHT.organization.background
    // More Properties than slots, so no Property cap binds.
    const test = harness(
      Array.from({ length: CONCURRENCY * 2 }, (_, index) =>
        entry(index + 1, { propertyId: property(index + 1) }),
      ),
      manual.answer,
    )

    const drained = test.drain()
    await settle()
    expect(test.claimInput(0).perOrganization).toBe(cap)
    expect(manual.open).toHaveLength(cap)

    while (manual.open.length > 0) await manual.finish(BATCH, COMPLETED)
    await drained
    expect(test.stats.mostAtOnce).toBe(cap)
  })

  it("moves an Organization's Property cursor on by the entries it was handed", async () => {
    const manual = manualAnswers()
    const queue = [
      entry(1, { organizationId: organization(1), propertyId: property(1) }),
      entry(2, { organizationId: organization(1), propertyId: property(2) }),
      entry(3, { organizationId: organization(2), propertyId: property(3) }),
    ]
    const test = harness(queue, manual.answer)

    const drained = test.drain()
    await settle()
    expect(test.claimInput(0).propertyCursors).toEqual(new Map())

    while (manual.open.length > 0) await manual.finish(BATCH, COMPLETED)
    await drained
    expect(test.claimInput(1).propertyCursors).toEqual(
      new Map([
        [organization(1), 2],
        [organization(2), 1],
      ]),
    )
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

  describe('after a short claim', () => {
    // Fewer in flight than a batch: the batch rule can never be met.
    const inFlight = Math.max(1, BATCH - 1)

    it("claims again within a slice, so another Organization's new work is not held until the slow call ends", async () => {
      const manual = manualAnswers()
      const late = spread(3, 100).map((item) => ({
        ...item,
        organizationId: organization(9),
      }))
      const test = harness(spread(inFlight), manual.answer)

      const drained = test.drain()
      await settle()
      expect(manual.open).toHaveLength(inFlight)
      // All but one finish quickly; the last is slow.
      await manual.finish(inFlight - 1, COMPLETED)
      test.arrive(...late)
      expect(test.backlog.claimReady).toHaveBeenCalledOnce()

      await test.tick(IDLE_CHECK_MILLIS - 1)
      expect(test.backlog.claimReady).toHaveBeenCalledOnce()
      await test.tick(1)
      expect(test.backlog.claimReady).toHaveBeenCalledTimes(2)
      expect(manual.open.map((item) => item.entry.organizationId)).toContain(
        organization(9),
      )

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    })

    it('claims at most once per slice while the claims keep coming back short', async () => {
      const manual = manualAnswers()
      const test = harness(spread(inFlight), manual.answer)

      const drained = test.drain()
      await settle()
      for (let slice = 1; slice <= 3; slice += 1) {
        await test.tick(IDLE_CHECK_MILLIS - 1)
        expect(test.backlog.claimReady).toHaveBeenCalledTimes(slice)
        await test.tick(1)
        expect(test.backlog.claimReady).toHaveBeenCalledTimes(slice + 1)
      }

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    })

    it('still gives no Organization or Property more than its in-flight room', async () => {
      const manual = manualAnswers()
      const test = harness(spread(inFlight), manual.answer)

      const drained = test.drain()
      await settle()
      await test.tick(IDLE_CHECK_MILLIS)

      const second = test.claimInput(1)
      expect(second.organizationRoom).toEqual(
        roomAfter(
          manual.open,
          'organizationId',
          AI_ADMISSION_IN_FLIGHT.organization.background,
        ),
      )
      expect(second.propertyRoom).toEqual(
        roomAfter(manual.open, 'propertyId', AI_ADMISSION_IN_FLIGHT.property.background),
      )

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    })

    it('stops asking once claiming has stopped, and does not wake the pump for nothing', async () => {
      const manual = manualAnswers()
      const deadline = new AbortController()
      const test = harness(spread(inFlight), manual.answer)

      const drained = test.drain({ signal: deadline.signal })
      await settle()
      deadline.abort()
      await test.tick(IDLE_CHECK_MILLIS * 3)
      expect(test.backlog.claimReady).toHaveBeenCalledOnce()

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    })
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

  it('pauses claiming history while the global lane is busy, across firings, until its retry time', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 3), manual.answer)
    const retryAt = NOW + 4_000

    const drained = test.drain()
    await settle()
    await manual.finish(1, busy('global', retryAt))
    await manual.finish(BATCH * 2, COMPLETED)
    // Slots are free, but the lane said wait: the claim asks for requested
    // reviews only, and finds none.
    expect(test.claimInput(1).backgroundPaused).toBe(true)
    expect(manual.open).toHaveLength(CONCURRENCY - 1 - BATCH * 2)

    // A slice after that claim, once the retry time has passed, history resumes.
    await test.tick(retryAt - test.time.now)
    const resumed = test.backlog.claimReady.mock.calls.at(-1)?.[0]
    expect(resumed?.backgroundPaused).toBe(false)
    expect(resumed?.limit).toBe(BATCH * 2 + 1)

    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
    expect(test.backlog.reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ nextAttemptAtEpochMillis: retryAt }),
    )
  })

  it.each([
    ['organization', 'excludedBackgroundOrganizationIds', organization(1)],
    ['property', 'excludedBackgroundPropertyIds', property(1)],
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
    // A retry time after this pump stops claiming: it ends rather than wait.
    await manual.finish(
      3,
      busy('organization', NOW + AI_BACKLOG_CLAIM_WINDOW_MILLIS + 4_000),
    )
    await first
    // It ends rather than wait for a retry time past its claim window.
    expect(test.stats.slept.every((millis) => millis <= IDLE_CHECK_MILLIS)).toBe(true)
    expect(test.time.now).toBe(NOW)

    test.time.now = NOW + 1_000
    await test.drain()
    const lastClaim = test.backlog.claimReady.mock.calls.at(-1)?.[0]
    expect(lastClaim?.excludedBackgroundOrganizationIds).toContain(organization(1))
  })

  it.each(['organization', 'property'] as const)(
    'with nothing in flight, sleeps until a busy %s may be asked again, then claims it',
    async (scope) => {
      const manual = manualAnswers()
      const queue = [1, 2].map((index) => entry(index))
      const test = harness(queue, manual.answer, { autoSleep: true })
      const retryAt = NOW + 4_000

      const drained = test.drain()
      await settle()
      await manual.finish(2, busy(scope, retryAt))
      // Nothing is in flight: the pump waits for the retry time, a second at a time.
      expect(test.time.now).toBe(retryAt)
      expect(test.stats.slept.every((millis) => millis <= 1_000)).toBe(true)
      const resumed = test.backlog.claimReady.mock.calls.length - 1
      expect(test.claimInput(resumed).excludedBackgroundOrganizationIds).toEqual([])
      expect(test.claimInput(resumed).excludedBackgroundPropertyIds).toEqual([])
      await drained
    },
  )

  it('never sleeps longer than the wait it read and one slice more, even when its clock stands still', async () => {
    const manual = manualAnswers()
    const test = harness([entry(1)], manual.answer, {
      autoSleep: true,
      clockMoves: false,
    })

    const drained = test.drain()
    await settle()
    await manual.finish(1, busy('organization', NOW + 4_000))
    await drained

    // The extra slice is what a timer that fires early may need to finish.
    expect(test.stats.slept.reduce((total, millis) => total + millis, 0)).toBe(5_000)
  })

  it("claims another Organization's work that becomes ready during the wait within one slice", async () => {
    const manual = manualAnswers()
    const retryAt = NOW + 30_000
    const late = entry(2, { organizationId: organization(2), propertyId: property(2) })
    const claimedAt: number[] = []
    const test = harness(
      [entry(1, { organizationId: organization(1), propertyId: property(1) })],
      (claimed, index) => {
        claimedAt.push(test.time.now)
        return manual.answer(claimed, index)
      },
      { autoSleep: true, onSleep: (sleeps) => sleeps === 3 && test.arrive(late) },
    )

    const drained = test.drain()
    await settle()
    await manual.finish(1, busy('organization', retryAt))
    await settle()

    // It became ready during the third slice and was claimed before the fourth.
    expect(claimedAt).toHaveLength(2)
    expect(claimedAt[1]).toBeLessThanOrEqual(NOW + 4_000)
    expect(claimedAt[1]).toBeLessThan(retryAt)
    expect(test.stats.slept.every((millis) => millis <= 1_000)).toBe(true)
    await manual.finish(1, COMPLETED)
    await drained
  })

  it('goes on idling when a timer fires a millisecond early', async () => {
    const manual = manualAnswers()
    const test = harness([entry(1)], manual.answer, {
      autoSleep: true,
      sleepEarlyMillis: 1,
    })
    const retryAt = NOW + 4_000

    const drained = test.drain()
    await settle()
    await manual.finish(1, busy('organization', retryAt))
    await drained

    const last = test.backlog.claimReady.mock.calls.length - 1
    expect(test.claimInput(last).excludedBackgroundOrganizationIds).toEqual([])
    expect(test.time.now).toBeGreaterThanOrEqual(retryAt)
  })

  it('does not sleep for a busy scope once the job is aborted', async () => {
    const manual = manualAnswers()
    const test = harness([entry(1)], manual.answer, { autoSleep: true })
    const deadline = new AbortController()

    const drained = test.drain({ signal: deadline.signal })
    await settle()
    deadline.abort()
    await manual.finish(1, busy('organization', NOW + 4_000))
    await drained

    expect(test.stats.slept).toEqual([])
  })

  it("waits a requested review's busy lane on its Property only", async () => {
    const manual = manualAnswers()
    const requested = entry(1, { priority: 'interactive', propertyId: property(1) })
    const test = harness([requested, ...spread(CONCURRENCY * 2, 2)], manual.answer, {
      autoSleep: true,
    })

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

  describe('a park caused by background work', () => {
    const requestedFor = (index: number, overrides = {}) =>
      entry(index, { priority: 'interactive', ...overrides })

    it("keeps a parked Organization's requested review eligible, and sends the park as a background wait", async () => {
      const manual = manualAnswers()
      const parked = organization(1)
      const requested = requestedFor(50, {
        organizationId: parked,
        propertyId: property(50),
      })
      const test = harness(
        [entry(1, { organizationId: parked, propertyId: property(1) })],
        manual.answer,
      )

      const drained = test.drain()
      await settle()
      await manual.finish(1, busy('organization', NOW + 30_000))
      test.arrive(requested)
      await test.tick(IDLE_CHECK_MILLIS)

      const claim = test.claimInput(1)
      expect(claim.excludedBackgroundOrganizationIds).toContain(parked)
      expect(claim.excludedOrganizationIds).not.toContain(parked)
      expect(manual.open.map((item) => item.entry)).toEqual([requested])

      await manual.finish(1, COMPLETED)
      await test.tick(30_000)
      await drained
    })

    it('claims only requested reviews while the global background lane is busy', async () => {
      const manual = manualAnswers()
      const retryAt = NOW + 4_000
      const requested = requestedFor(500, { propertyId: property(500) })
      const test = harness(spread(CONCURRENCY * 3), manual.answer)

      const drained = test.drain()
      await settle()
      await manual.finish(1, busy('global', retryAt))
      test.arrive(requested)
      await manual.finish(BATCH * 2, COMPLETED)

      const paused = test.claimInput(1)
      expect(paused.backgroundPaused).toBe(true)
      expect(manual.open.map((item) => item.entry)).toContain(requested)
      // No background entry was claimed after the lane said wait.
      expect(
        manual.open.filter((item) => item.entry.priority === 'background'),
      ).toHaveLength(CONCURRENCY - 1 - BATCH * 2)

      await test.tick(retryAt - test.time.now)
      await manual.finish(1, COMPLETED)
      expect(test.backlog.claimReady.mock.calls.at(-1)?.[0].backgroundPaused).toBeFalsy()

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await test.tick(IDLE_CHECK_MILLIS)
      await drained
    })

    it('starts a firing while only the background lane is busy, for the requested reviews', async () => {
      const manual = manualAnswers()
      const test = harness([entry(1)], manual.answer)

      const first = test.drain()
      await settle()
      await manual.finish(1, busy('global', NOW + 4_000))
      await first

      const requested = requestedFor(2)
      test.arrive(requested)
      const second = test.drain()
      await settle()
      expect(manual.open.map((item) => item.entry)).toEqual([requested])
      await manual.finish(1, COMPLETED)
      await expect(second).resolves.toMatchObject({ claimed: 1, completed: 1 })
    })

    it('waits a requested review that was refused by its own lane at its Property, whatever it is in', async () => {
      const manual = manualAnswers()
      const requested = requestedFor(1, { propertyId: property(1) })
      const test = harness([requested, ...spread(CONCURRENCY * 2, 2)], manual.answer, {
        autoSleep: true,
      })

      const drained = test.drain()
      await settle()
      await manual.finish(1, busy('organization', NOW + 4_000))
      await manual.finish(BATCH - 1, COMPLETED)

      const claim = test.claimInput(1)
      expect(claim.excludedPropertyIds).toContain(property(1))
      expect(claim.excludedBackgroundOrganizationIds).not.toContain(ORGANIZATION_ID)

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    })
  })

  describe("the interactive lane's own room", () => {
    it("holds a requested review to the interactive caps and counts only the lane's own in flight", async () => {
      const manual = manualAnswers()
      const requested = entry(1, {
        priority: 'interactive',
        organizationId: organization(1),
        propertyId: property(500),
      })
      const test = harness([requested, ...spread(CONCURRENCY * 3, 2)], manual.answer)

      const drained = test.drain()
      await settle()
      expect(test.claimInput(0).interactive).toMatchObject({
        perProperty: AI_ADMISSION_IN_FLIGHT.property.interactive,
        perOrganization: AI_ADMISSION_IN_FLIGHT.organization.interactive,
      })

      await manual.finishWhere((claimed) => claimed.priority === 'background', COMPLETED)
      const second = test.claimInput(1)
      // The requested review in flight uses interactive room, not background room.
      expect(second.interactive?.organizationRoom?.get(organization(1))).toBe(
        AI_ADMISSION_IN_FLIGHT.organization.interactive - 1,
      )
      expect(second.interactive?.propertyRoom?.get(property(500))).toBe(
        AI_ADMISSION_IN_FLIGHT.property.interactive - 1,
      )
      expect(second.propertyRoom?.has(property(500))).toBe(false)
      expect(second.organizationRoom?.get(organization(1))).toBeUndefined()

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    })
  })

  describe("the interactive lane's global room", () => {
    it('offers the global interactive cap less requested reviews in flight', async () => {
      const manual = manualAnswers()
      const requested = entry(1, {
        priority: 'interactive',
        organizationId: organization(1),
        propertyId: property(500),
      })
      const test = harness([requested, ...spread(CONCURRENCY * 3, 2)], manual.answer)

      const drained = test.drain()
      await settle()
      expect(test.claimInput(0).interactive?.globalRoom).toBe(
        AI_ADMISSION_IN_FLIGHT.global.interactive,
      )

      await manual.finishWhere((claimed) => claimed.priority === 'background', COMPLETED)
      expect(test.claimInput(1).interactive?.globalRoom).toBe(
        AI_ADMISSION_IN_FLIGHT.global.interactive - 1,
      )

      while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
      await drained
    })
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
})
