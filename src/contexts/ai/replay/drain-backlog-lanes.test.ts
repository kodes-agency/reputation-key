// The drain's two lanes: a requested review (interactive) and history
// (background) wait, park and are capped apart (drain-backlog.server.ts).
import { describe, expect, it } from 'vitest'
import { AI_ADMISSION_IN_FLIGHT } from '../domain/admission-lanes'
import { IDLE_CHECK_MILLIS } from './drain-backlog.server'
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
  settle,
  spread,
} from './drain-backlog.test-fixtures'

describe('drainReviewAnalysisBacklog lanes', () => {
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
    expect(test.claimInput(1).excludedInteractivePropertyIds).toContain(property(1))
    expect(test.claimInput(1).excludedPropertyIds).not.toContain(property(1))

    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
  })

  it("keeps claiming a Property's history while its requested reviews wait for their lane", async () => {
    const manual = manualAnswers()
    const retryAt = NOW + 30_000
    const parked = property(1)
    const requested = entry(1, { priority: 'interactive', propertyId: parked })
    const test = harness([requested], manual.answer)

    const drained = test.drain()
    await settle()
    await manual.finish(1, busy('property', retryAt))
    const laterRequest = entry(2, { priority: 'interactive', propertyId: parked })
    const history = entry(3, { propertyId: parked })
    test.arrive(laterRequest, history)
    await test.tick(IDLE_CHECK_MILLIS)

    // The Property's history is claimed and run; its requested review waits.
    expect(manual.open.map((item) => item.entry)).toEqual([history])
    expect(test.claimInput(1).excludedInteractivePropertyIds).toEqual([parked])

    await manual.finish(1, COMPLETED)
    await test.tick(retryAt - test.time.now)
    expect(manual.open.map((item) => item.entry)).toEqual([laterRequest])
    await manual.finish(1, COMPLETED)
    await drained
  })

  it("parks a requested review's Property when its lane store is unavailable, without pausing history", async () => {
    const manual = manualAnswers()
    const requested = entry(1, { priority: 'interactive', propertyId: property(1) })
    const test = harness([requested, ...spread(CONCURRENCY * 2, 2)], manual.answer, {
      autoSleep: true,
    })

    const drained = test.drain()
    await settle()
    await manual.finish(1, {
      status: 'retry',
      retryAtEpochMillis: NOW + 4_000,
      code: 'admission_unavailable',
    })
    await manual.finish(BATCH - 1, COMPLETED)

    expect(test.claimInput(1).excludedInteractivePropertyIds).toContain(property(1))
    expect(test.claimInput(1).backgroundPaused).toBeFalsy()

    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
  })

  it('parks a requested review Property, and pauses no history, when the language runtime is unavailable', async () => {
    const manual = manualAnswers()
    const requested = entry(1, { priority: 'interactive', propertyId: property(1) })
    const test = harness([requested, ...spread(CONCURRENCY * 2, 2)], manual.answer, {
      autoSleep: true,
    })

    const drained = test.drain()
    await settle()
    await manual.finish(1, {
      status: 'retry',
      retryAtEpochMillis: NOW + 4_000,
      code: 'language_runtime_unavailable',
    })
    await manual.finish(BATCH - 1, COMPLETED)

    expect(test.claimInput(1).excludedInteractivePropertyIds).toContain(property(1))
    expect(test.claimInput(1).backgroundPaused).toBeFalsy()

    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
  })

  it('pauses history until the retry time when the language runtime is unavailable', async () => {
    const manual = manualAnswers()
    const test = harness(spread(CONCURRENCY * 3), manual.answer)
    const retryAt = NOW + 4_000

    const drained = test.drain()
    await settle()
    await manual.finish(1, {
      status: 'retry',
      retryAtEpochMillis: retryAt,
      code: 'language_runtime_unavailable',
    })
    await manual.finish(BATCH * 2, COMPLETED)
    expect(test.claimInput(1).backgroundPaused).toBe(true)

    await test.tick(retryAt - test.time.now)
    expect(test.backlog.claimReady.mock.calls.at(-1)?.[0].backgroundPaused).toBe(false)

    while (manual.open.length > 0) await manual.finish(CONCURRENCY, COMPLETED)
    await drained
  })

  it("leaves a Property's requested review eligible when its history cannot read the profile", async () => {
    const manual = manualAnswers()
    const history = entry(1, { propertyId: property(1) })
    const requested = entry(2, { priority: 'interactive', propertyId: property(1) })
    const test = harness([history], manual.answer)

    const drained = test.drain()
    await settle()
    await manual.finish(1, {
      status: 'retry',
      retryAtEpochMillis: NOW + 30_000,
      code: 'property_profile_not_found',
    })
    test.arrive(requested)
    await test.tick(IDLE_CHECK_MILLIS)

    // The Property's history waits; its requested review is claimed and runs.
    expect(test.claimInput(1).excludedBackgroundPropertyIds).toContain(property(1))
    expect(test.claimInput(1).excludedInteractivePropertyIds).not.toContain(property(1))
    expect(manual.open.map((item) => item.entry)).toEqual([requested])

    await manual.finish(1, COMPLETED)
    await test.tick(30_000)
    await manual.finish(1, COMPLETED)
    await drained
  })

  it('moves the interactive Property cursor by requested reviews and the history cursor by history', async () => {
    const manual = manualAnswers()
    const queue = [
      entry(1, { organizationId: organization(1), propertyId: property(1) }),
      entry(2, {
        organizationId: organization(1),
        propertyId: property(2),
        priority: 'interactive',
      }),
    ]
    const test = harness(queue, manual.answer)

    const drained = test.drain()
    await settle()
    while (manual.open.length > 0) await manual.finish(BATCH, COMPLETED)
    await drained

    const second = test.claimInput(1)
    expect(second.propertyCursors).toEqual(new Map([[organization(1), 1]]))
    expect(second.interactive?.propertyCursors).toEqual(new Map([[organization(1), 1]]))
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
      expect(claim.excludedInteractivePropertyIds).toContain(property(1))
      expect(claim.excludedPropertyIds).not.toContain(property(1))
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
})
