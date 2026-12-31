import { describe, expect, it } from 'vitest'
import { populatedDashboard } from './property-dashboard-stories-data'
import { reviewPace } from './review-pace'

const pulse = {
  ...populatedDashboard,
  reviewVolume: [
    { date: '2026-03-01', count: 12 },
    { date: '2026-03-29', count: 18 },
    { date: '2026-03-31', count: 112 },
  ],
  volumeComparison: {
    start: '2026-03-01',
    end: '2026-03-31',
    priorStart: '2026-01-30',
    prior: [
      { date: '2026-01-30', count: 20 },
      { date: '2026-02-28', count: 100 },
    ],
  },
}
describe('Comparison of running review totals', () => {
  it('lines up both local calendars across DST and carries totals through gaps', () => {
    const rows = reviewPace(pulse)
    expect(rows).toHaveLength(31)
    expect(rows?.[28]).toEqual({
      date: '2026-03-29',
      priorDate: '2026-02-27',
      current: 30,
      previous: 20,
    })
    expect(rows?.[29]).toEqual({
      date: '2026-03-30',
      priorDate: '2026-02-28',
      current: 30,
      previous: 120,
    })
    expect(rows?.at(-1)).toEqual({
      date: '2026-03-31',
      priorDate: '2026-03-01',
      current: 142,
      previous: 120,
    })
  })
  it('omits a comparison when either series is incomplete', () => {
    expect(
      reviewPace({
        ...pulse,
        volumeComparison: { ...pulse.volumeComparison, prior: [] },
      }),
    ).toBeNull()
    expect(
      reviewPace({ ...pulse, reviewVolume: pulse.reviewVolume.slice(0, 2) }),
    ).toBeNull()
    expect(
      reviewPace({
        ...pulse,
        reviewVolume: [...pulse.reviewVolume, { date: '2026-03-27', count: 1 }],
      }),
    ).toBeNull()
  })
})
