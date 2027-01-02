import { describe, it, expect } from 'vitest'
import { dailyActions } from './daily-priority'

const none = {
  overdue: 0,
  oldestOverdueItemId: null,
  privateFeedback: 0,
  itemsToTriage: 0,
  goalsBehindPace: 0,
  escalated: 0,
  closedEscalated: 0,
  escalatedItem: null,
}
const everything = {
  overdue: 1,
  oldestOverdueItemId: null,
  privateFeedback: 1,
  itemsToTriage: 5,
  goalsBehindPace: 1,
  escalated: 1,
  closedEscalated: 1,
  escalatedItem: null,
}
const report = { count: 2, title: 'Report', latest: '2026-03-01' }

describe('Daily brief actions', () => {
  it('lists every action that is true, the most urgent first', () => {
    expect(dailyActions(everything, 1, report)).toEqual([
      'report',
      'overdue',
      'escalation',
      'feedback',
      'portal',
      'goal',
    ])
  })

  it('names the open items only when nothing more specific is waiting', () => {
    expect(dailyActions({ ...none, itemsToTriage: 8 }, 0, 'none')).toEqual(['triage'])
    expect(
      dailyActions({ ...none, itemsToTriage: 8, goalsBehindPace: 1 }, 0, 'none'),
    ).toEqual(['goal'])
  })

  it('never makes an action of a closed item that is still marked escalated', () => {
    expect(dailyActions({ ...none, closedEscalated: 1 }, 0, 'none')).toEqual([])
  })

  it('lists no private feedback for a reader who is not told about it', () => {
    const { privateFeedback: _withheld, ...signals } = none
    expect(dailyActions(signals, 0, 'none')).toEqual([])
  })

  it.each(['checking', 'unavailable'] as const)(
    'does not hide other work while a check is %s',
    (status) => {
      expect(dailyActions(none, 0, status)).toEqual([])
      expect(dailyActions({ ...none, escalated: 1 }, 0, status)).toEqual(['escalation'])
      expect(dailyActions({ ...none, goalsBehindPace: 1 }, status, 'none')).toEqual([
        'goal',
      ])
    },
  )
})
