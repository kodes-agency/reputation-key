import { describe, expect, it } from 'vitest'
import { readMonthlyPortalGoalCard } from './monthly-portal-goal-card.server'
import type { MonthlyPortalGoalCardDeps } from './monthly-portal-goal-card.server'
import {
  DEC_1,
  NOV_1,
  NOV_22,
  PROPERTY_ID,
  actor,
  fakeWorld,
  goalOf,
  governed,
  propertyGoal,
  runningGoal,
} from './monthly-portal-goal.test-fixtures'

const read = (deps: MonthlyPortalGoalCardDeps) =>
  readMonthlyPortalGoalCard(deps, { propertyId: PROPERTY_ID }, actor)

describe('the running month set against the same days of the month before', () => {
  it('sets this month so far against the same days of the month before', async () => {
    // Dec 9 at 10:00 in Sofia: December is read to Dec 9, November to Nov 9, 10:00.
    const DEC_LAST = new Date('2026-12-31T22:00:00.000Z')
    const { deps } = fakeWorld({
      now: new Date('2026-12-09T08:00:00.000Z'),
      programs: [
        propertyGoal('monthly', 'portal_rating_count', {
          status: 'active',
          months: [
            { start: NOV_1, end: DEC_1, status: 'closed' },
            { start: DEC_1, end: DEC_LAST, target: 45 },
          ],
        }),
      ],
      figures: {
        [NOV_1.toISOString()]: governed(9),
        [DEC_1.toISOString()]: governed(12),
      },
    })

    const goal = goalOf(await read(deps))

    expect(goal.month?.sameDaysLastMonth).toEqual({
      value: 9,
      thisDay: '2026-12-09',
      lastDay: '2026-11-09',
    })
    expect(deps.metrics.queryGoalMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        periodStart: NOV_1,
        periodEnd: new Date('2026-11-09T08:00:00.000Z'),
      }),
    )
  })

  it('says nothing of the month before when the goal did not track it', async () => {
    const { deps } = fakeWorld({
      now: NOV_22,
      programs: [runningGoal()],
      figure: governed(23),
    })

    expect(goalOf(await read(deps)).month).not.toHaveProperty('sameDaysLastMonth')
  })

  it('says nothing of the month before when its figure cannot be read', async () => {
    const DEC_LAST = new Date('2026-12-31T22:00:00.000Z')
    const { deps } = fakeWorld({
      now: new Date('2026-12-09T08:00:00.000Z'),
      programs: [
        propertyGoal('monthly', 'portal_rating_count', {
          status: 'active',
          months: [
            { start: NOV_1, end: DEC_1, status: 'closed' },
            { start: DEC_1, end: DEC_LAST, target: 45 },
          ],
        }),
      ],
      figures: {
        [NOV_1.toISOString()]: governed(null, 'unavailable'),
        [DEC_1.toISOString()]: governed(12),
      },
    })

    expect(goalOf(await read(deps)).month).not.toHaveProperty('sameDaysLastMonth')
  })
})
