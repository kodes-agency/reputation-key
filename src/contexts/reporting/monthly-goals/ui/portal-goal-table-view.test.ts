import { describe, expect, it } from 'vitest'
import { goalsCalendar, portalGoalRows } from './portal-goal-table-view'
import { GOALS_THIS_MONTH } from './portal-goal-table.stories.fixtures'

describe('The property goal list', () => {
  it('uses the property local month, including at a year boundary', () => {
    const now = new Date('2026-12-31T23:30Z')
    expect(goalsCalendar(now, 'Europe/Sofia')).toMatchObject({
      title: 'January goals',
      meta: ['Jan 1, 2027', '30 days remaining'],
    })
    expect(goalsCalendar(now, 'America/New_York')).toMatchObject({
      title: 'December goals',
      meta: ['Dec 31, 2026', 'Last day'],
    })
  })

  it('shows all current goals without ranking them by performance', () => {
    expect(
      portalGoalRows(GOALS_THIS_MONTH).map((row) => [
        row.name,
        row.scope,
        row.figure,
        row.status.label,
      ]),
    ).toEqual([
      ['Monthly portal goal', 'All portals', '23 of 40', 'Below pace'],
      ['Reception', 'One portal', '3 of 5', 'Still counting'],
      ['Dining rooms', 'Portal group', '14 of 30', 'Below pace'],
      ['East wing and West wing', '2 portals', '2 targets', '1 below pace'],
      ['Average private rating', 'All portals', '4.4 / 4.5', 'Still counting'],
      ['Breakfast room', 'One portal', '4 ratings so far', '6 more needed'],
      ['Lobby lounge', 'One portal', 'Target 50', 'Starts Dec 1'],
    ])
  })

  it('retains a stopped group during its running month and leaves it out as soon as the month is over', () => {
    const dining = GOALS_THIS_MONTH.goals.find(({ program }) => program.id === 'dining')
    if (!dining) throw new Error('Missing group goal')
    const stopped = {
      ...dining,
      program: {
        ...dining.program,
        status: 'ended' as const,
        endedAt: GOALS_THIS_MONTH.now,
      },
    }
    const frame = { ...GOALS_THIS_MONTH, goals: [stopped] }
    expect(portalGoalRows(frame)).toMatchObject([
      {
        name: 'Dining rooms',
        figure: 'Target 30',
        status: { label: 'Stopped · counts to Nov 30' },
      },
    ])
    expect(portalGoalRows({ ...frame, now: new Date('2026-12-01T00:00Z') })).toEqual([])
  })

  it('distinguishes a pending read from no result, a hidden average and an unqualified count', () => {
    const pending = portalGoalRows({ ...GOALS_THIS_MONTH, progress: undefined })
    expect(pending[0]?.loading).toBe(true)
    const missing = portalGoalRows({ ...GOALS_THIS_MONTH, progress: [] })
    expect(missing[0]).toMatchObject({
      loading: false,
      figure: 'Target 40',
      status: { label: 'No figure' },
    })
    expect(
      portalGoalRows(GOALS_THIS_MONTH).find((row) => row.id === 'breakfast')?.status
        .label,
    ).toBe('6 more needed')
  })

  it('never pairs a cached reading with a revised goal or another month', () => {
    const { progress } = GOALS_THIS_MONTH
    const [monthly] = progress
    if (!monthly) throw new Error('Missing monthly goal')
    for (const change of [
      { targetValue: 24 },
      { version: 7 },
      { subject: { kind: 'portal' as const, portalId: 'dining' } },
      { period: { start: new Date('2026-10-01'), end: new Date('2026-11-01') } },
    ]) {
      const stale = {
        ...monthly,
        readings: monthly.readings?.map((reading) => ({ ...reading, ...change })),
      }
      const rows = portalGoalRows({ ...GOALS_THIS_MONTH, progress: [stale] })
      expect(rows[0]?.status.label).toBe('No figure')
    }
  })
})
