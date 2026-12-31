import { describe, it, expect } from 'vitest'
import { dailyPriority } from './daily-priority'
const none = {
  overdue: 0,
  privateFeedback: 0,
  itemsToTriage: 0,
  goalsBehindPace: 0,
  escalated: 0,
  needsAttention: 0,
  ratingDrop: false,
}
describe('Daily brief priorities', () => {
  it('moves to the next eligible action when a report closes or ages out', () => {
    const goals = { ...none, goalsBehindPace: 1 }
    const feedback = { ...goals, privateFeedback: 1 }
    const overdue = { ...feedback, overdue: 1 }
    expect(
      dailyPriority(overdue, 1, { count: 2, title: 'Report', latest: '2026-03-01' }),
    ).toBe('report')
    expect(dailyPriority(overdue, 1, 'none')).toBe('overdue')
    expect(dailyPriority(feedback, 1, 'none')).toBe('feedback')
    expect(dailyPriority(goals, 1, 'none')).toBe('portal')
    expect(dailyPriority(goals, 0, 'none')).toBe('goal')
    expect(dailyPriority(none, 0, 'none')).toBe('quiet')
  })
  it.each(['checking', 'unavailable'] as const)(
    'distinguishes %s from quiet without hiding other work',
    (status) => {
      expect(dailyPriority(none, 0, status)).toBe(status)
      expect(dailyPriority(none, status, 'none')).toBe(status)
      expect(dailyPriority({ ...none, goalsBehindPace: 1 }, status, 'none')).toBe('goal')
      expect(dailyPriority({ ...none, escalated: 1 }, 0, status)).toBe('escalation')
    },
  )
})
