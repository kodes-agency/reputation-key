import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGoogleRefusalSummary, type GoogleAdmissionLane } from './refusal-summary'

type Lane = GoogleAdmissionLane

const MINUTE_MS = 60_000
const START_MS = Date.UTC(2026, 11, 7, 10, 0, 0)
const ROUTE = 'reviews.list'
const BULK = { routeKey: ROUTE, quotaPolicyId: 'google-reviews-v1' }
const PRIORITY = { routeKey: ROUTE, quotaPolicyId: 'google-reviews-priority-v1' }
const REPLY = { routeKey: 'reviews.reply', quotaPolicyId: 'google-reviews-write-v1' }

function harness() {
  let nowMs = START_MS + 5_000
  const warn = vi.fn()
  const info = vi.fn()
  const summary = createGoogleRefusalSummary({
    nowMs: () => nowMs,
    logger: { warn, info },
  })
  return {
    summary,
    warn,
    info,
    advanceTo: (minutesAfterStart: number) => {
      nowMs = START_MS + minutesAfterStart * MINUTE_MS + 5_000
    },
  }
}

/** One minute of traffic: `admitted` calls let through, then `refused` refusals. */
function traffic(
  summary: ReturnType<typeof harness>['summary'],
  admitted: number,
  refused: number,
  code = 'quota_exhausted',
  lane: Lane = BULK,
) {
  for (let i = 0; i < admitted; i++) summary.record(lane, null)
  for (let i = 0; i < refused; i++) summary.record(lane, code)
}

afterEach(() => {
  vi.useRealTimers()
})

describe('Google refusal summary', () => {
  it('writes one info line for a minute that had refusals, once it has closed', () => {
    const { summary, info, warn, advanceTo } = harness()

    traffic(summary, 6, 3)
    summary.record(BULK, 'in_flight_exhausted')
    summary.flush()
    expect(info).not.toHaveBeenCalled()

    advanceTo(1)
    summary.flush()
    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith(
      {
        surface: 'google-egress-gateway',
        stage: 'refusal-summary',
        routeKey: ROUTE,
        quotaPolicyId: 'google-reviews-v1',
        minuteStart: '2026-12-07T10:00:00.000Z',
        attempts: 10,
        refusals: 4,
        refusalsByCode: { quota_exhausted: 3, in_flight_exhausted: 1 },
        refusalsByBucket: {},
        refusedRatio: 0.4,
      },
      'Google admission refusals in the last minute',
    )
    expect(warn).not.toHaveBeenCalled()
  })

  it('counts quota refusals by the bucket that refused, so the project bucket shows apart', () => {
    const { summary, info, advanceTo } = harness()

    summary.record(BULK, 'quota_exhausted', 'project-minute')
    summary.record(BULK, 'quota_exhausted', 'project-minute')
    summary.record(BULK, 'quota_exhausted', 'credential-project-endpoint-minute')
    summary.record(BULK, 'in_flight_exhausted')
    advanceTo(1)
    summary.flush()

    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        refusalsByCode: { quota_exhausted: 3, in_flight_exhausted: 1 },
        refusalsByBucket: {
          'project-minute': 2,
          'credential-project-endpoint-minute': 1,
        },
      }),
      expect.any(String),
    )
  })

  it('writes nothing for a minute without refusals', () => {
    const { summary, info, warn, advanceTo } = harness()

    traffic(summary, 20, 0)
    advanceTo(1)
    summary.flush()

    expect(info).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('closes the previous minute when the next call arrives, and keeps routes apart', () => {
    const { summary, info, advanceTo } = harness()

    traffic(summary, 1, 1, 'quota_exhausted', BULK)
    traffic(summary, 2, 0, 'quota_exhausted', REPLY)
    advanceTo(1)
    summary.record(BULK, null)

    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ routeKey: 'reviews.list', attempts: 2, refusals: 1 }),
      expect.any(String),
    )
  })

  it('counts two lanes of one route apart, so bulk pacing does not hide the priority lane', () => {
    const { summary, info, advanceTo } = harness()

    traffic(summary, 28, 0, 'quota_exhausted', BULK)
    traffic(summary, 0, 2, 'quota_exhausted', PRIORITY)
    advanceTo(1)
    summary.flush()

    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        routeKey: ROUTE,
        quotaPolicyId: 'google-reviews-priority-v1',
        attempts: 2,
        refusals: 2,
        refusedRatio: 1,
      }),
      expect.any(String),
    )
  })

  it('writes the line at warn after five consecutive minutes over half refused', () => {
    const { summary, info, warn, advanceTo } = harness()

    for (let minute = 0; minute < 6; minute++) {
      advanceTo(minute)
      traffic(summary, 1, 2)
    }
    advanceTo(6)
    summary.flush()

    // Minutes 0-3 are info; minutes 4 and 5 are the fifth and sixth in a row.
    expect(info).toHaveBeenCalledTimes(4)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        routeKey: ROUTE,
        quotaPolicyId: 'google-reviews-v1',
        minuteStart: '2026-12-07T10:04:00.000Z',
        overHalfMinutes: 5,
      }),
      expect.stringContaining('five minutes'),
    )
  })

  it('does not count exactly half as over half', () => {
    const { summary, info, warn, advanceTo } = harness()

    for (let minute = 0; minute < 7; minute++) {
      advanceTo(minute)
      traffic(summary, 1, 1)
    }
    advanceTo(7)
    summary.flush()

    expect(info).toHaveBeenCalledTimes(7)
    expect(warn).not.toHaveBeenCalled()
  })

  it('ends the streak at a minute under half', () => {
    const { summary, warn, advanceTo } = harness()

    for (let minute = 0; minute < 4; minute++) {
      advanceTo(minute)
      traffic(summary, 0, 3)
    }
    advanceTo(4)
    traffic(summary, 8, 2)
    for (let minute = 5; minute < 9; minute++) {
      advanceTo(minute)
      traffic(summary, 0, 3)
    }
    advanceTo(9)
    summary.flush()

    // 4 over, 1 under, 4 over: never five in a row.
    expect(warn).not.toHaveBeenCalled()
  })

  it('ends the streak at a minute with no attempts', () => {
    const { summary, warn, advanceTo } = harness()

    for (let minute = 0; minute < 4; minute++) {
      advanceTo(minute)
      traffic(summary, 0, 3)
    }
    // Minute 4 is silent.
    for (let minute = 5; minute < 9; minute++) {
      advanceTo(minute)
      traffic(summary, 0, 3)
    }
    advanceTo(9)
    summary.flush()

    expect(warn).not.toHaveBeenCalled()
  })

  it('starts a new streak after it was broken', () => {
    const { summary, warn, advanceTo } = harness()

    advanceTo(0)
    traffic(summary, 5, 0)
    for (let minute = 1; minute < 6; minute++) {
      advanceTo(minute)
      traffic(summary, 0, 3)
    }
    advanceTo(6)
    summary.flush()

    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('tolerates a logger without an info method', () => {
    const warn = vi.fn()
    let nowMs = START_MS
    const summary = createGoogleRefusalSummary({ nowMs: () => nowMs, logger: { warn } })

    summary.record(BULK, 'quota_exhausted')
    nowMs += MINUTE_MS
    expect(() => summary.flush()).not.toThrow()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('Google refusal summary timer', () => {
  it('closes a quiet minute on its own and holds no timer afterwards', () => {
    vi.useFakeTimers({ now: START_MS + 5_000 })
    const info = vi.fn()
    const summary = createGoogleRefusalSummary({
      nowMs: () => Date.now(),
      logger: { warn: vi.fn(), info },
    })

    summary.record(BULK, 'quota_exhausted')
    expect(vi.getTimerCount()).toBe(1)

    vi.advanceTimersByTime(MINUTE_MS)
    expect(info).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never lets its timer keep the process alive', () => {
    const unref = vi.fn()
    const spy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockReturnValue({ unref } as unknown as ReturnType<typeof setTimeout>)
    const summary = createGoogleRefusalSummary({
      nowMs: () => START_MS,
      logger: { warn: vi.fn(), info: vi.fn() },
    })

    summary.record(BULK, 'quota_exhausted')

    expect(spy).toHaveBeenCalledTimes(1)
    expect(unref).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })

  it('holds no timer for traffic that was all admitted', () => {
    vi.useFakeTimers({ now: START_MS })
    const summary = createGoogleRefusalSummary({
      nowMs: () => Date.now(),
      logger: { warn: vi.fn(), info: vi.fn() },
    })

    summary.record(BULK, null)

    expect(vi.getTimerCount()).toBe(0)
  })
})
