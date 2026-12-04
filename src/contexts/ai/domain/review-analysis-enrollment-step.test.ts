import { describe, expect, it } from 'vitest'
import { planReviewAnalysisEnrollmentStep } from './review-analysis-enrollment-step'

const LOW_WATER = 1_000

function plan(
  overrides: Partial<Parameters<typeof planReviewAnalysisEnrollmentStep>[0]> = {},
) {
  return planReviewAnalysisEnrollmentStep({
    state: 'running',
    snapshotRevisionCount: 500,
    enrolledRevisionCount: 200,
    queueDepth: 0,
    alreadyPinnedRevisionCount: 0,
    lowWater: LOW_WATER,
    ...overrides,
  })
}

describe('next step of a Review Analysis enrollment', () => {
  it('pins while revisions are left and the queue is below the low-water mark', () => {
    expect(plan()).toBe('pin')
    expect(plan({ state: 'queued', enrolledRevisionCount: 0 })).toBe('pin')
    expect(plan({ queueDepth: LOW_WATER - 1 })).toBe('pin')
  })

  it('waits without pinning once the queue reaches the low-water mark', () => {
    expect(plan({ queueDepth: LOW_WATER })).toBe('wait')
    expect(
      plan({ state: 'queued', enrolledRevisionCount: 0, queueDepth: LOW_WATER }),
    ).toBe('wait')
  })

  it('counts the revisions this call already pinned, which the queue cannot show yet', () => {
    expect(plan({ queueDepth: LOW_WATER - 101, alreadyPinnedRevisionCount: 100 })).toBe(
      'pin',
    )
    expect(plan({ queueDepth: LOW_WATER - 100, alreadyPinnedRevisionCount: 100 })).toBe(
      'wait',
    )
  })

  it('waits for a running replay while the property queue still holds work', () => {
    expect(plan({ enrolledRevisionCount: 500, queueDepth: 1 })).toBe('wait')
  })

  it('verifies a running replay once nothing is left to pin and the queue is empty', () => {
    expect(plan({ enrolledRevisionCount: 500 })).toBe('verify')
  })

  it('settles a queued enrollment with nothing to pin whatever the queue holds', () => {
    // Nothing of a queued enrollment is in the queue: its population is empty
    // or has grown, and only the fenced step can tell which.
    expect(
      plan({
        state: 'queued',
        snapshotRevisionCount: 0,
        enrolledRevisionCount: 0,
        queueDepth: LOW_WATER,
      }),
    ).toBe('settle')
  })
})
