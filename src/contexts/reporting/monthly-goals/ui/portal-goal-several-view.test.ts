import { describe, expect, it } from 'vitest'
import {
  SEVERAL_RUNNING,
  SEVERAL_STOPPED,
} from './portal-goal-single-page.stories.fixtures'
import {
  severalGoalWords,
  severalMonthLine,
  severalTargets,
} from './portal-goal-several-view'

const reception = { kind: 'portal', key: 'portal:reception', name: 'Reception' } as const
const rooms = { kind: 'portal_group', key: 'portal_group:rooms', name: 'Rooms' } as const

describe('several-subject goal presentation', () => {
  it('a goal for several subjects is named as its row is, and says what it counts where', () => {
    const spa = { kind: 'portal', key: 'portal:spa', name: 'Spa' } as const

    expect(
      severalGoalWords('portal_rating_count', [spa, reception, rooms], 'Seaview Hotel'),
    ).toEqual({
      title: 'Rooms (group) and 2 more · portal goal',
      line: 'Private ratings from Rooms (group) and 2 more at Seaview Hotel.',
    })
    expect(
      severalGoalWords('portal_rating_average', [spa, reception], 'Seaview'),
    ).toEqual({
      title: 'Reception and Spa · portal goal',
      line: 'The average private rating customers give at Reception and Spa. A month needs at least 10 ratings.',
    })
  })

  it('uses property and missing-name fallbacks in the same subject order as the list', () => {
    expect(
      severalGoalWords(
        'qualified_scans',
        [
          { kind: 'portal', key: 'portal:gone', name: null },
          { kind: 'portal_group', key: 'portal_group:gone', name: null },
          { kind: 'property', key: 'property:p1', name: null },
        ],
        'Seaview',
      ).title,
    ).toBe('Seaview and 2 more · portal goal')
    expect(
      severalGoalWords(
        'qualified_scans',
        [
          { kind: 'portal', key: 'portal:gone', name: null },
          { kind: 'portal_group', key: 'portal_group:gone', name: null },
        ],
        'Seaview',
      ).title,
    ).toBe('Group (group) and Portal · portal goal')
  })

  it('keeps the live target and below-pace counts', () => {
    expect(severalMonthLine(SEVERAL_RUNNING.goal)).toBe('3 targets · 1 below pace')
  })

  it('names the scheduled start, with no live month', () => {
    expect(
      severalMonthLine({
        ...SEVERAL_RUNNING.goal,
        status: 'scheduled',
        live: null,
        startsOn: '2026-12-01',
      }),
    ).toBe('Starts on Dec 1.')
  })

  it('shows no month line when stopped or when progress cannot be read', () => {
    expect(severalMonthLine(SEVERAL_STOPPED.goal)).toBeNull()
    expect(severalMonthLine({ ...SEVERAL_RUNNING.goal, live: null })).toBeNull()
  })
})

describe('the targets of a several-portal goal', () => {
  const live = SEVERAL_RUNNING.goal.live
  if (!live?.readings) throw new Error('expected readings')
  const readings = live.readings
  const withReadings = (next: typeof readings) => ({
    ...SEVERAL_RUNNING,
    goal: { ...SEVERAL_RUNNING.goal, live: { ...live, readings: next } },
  })

  it('lists the ones behind first, each with where it leads and its own month', () => {
    const targets = severalTargets(SEVERAL_RUNNING, 'Seaview')

    expect(
      targets.map(({ name, portalId, groupId }) => [name, portalId, groupId]),
    ).toEqual([
      ['Spa', 'portal-spa', null],
      ['Reception', 'portal-reception', null],
      ['Rooms (group)', null, 'group-rooms'],
    ])
    expect(targets[0]?.progress).toMatchObject({
      programId: 'program-several',
      metric: 'portal_rating_count',
      subjectCount: 1,
      daysLeft: 8,
      month: { reading: { kind: 'live', value: 8 }, targetValue: 40 },
      belowPace: 1,
    })
  })

  it('keeps a target whose figure cannot be read, last', () => {
    const [reception, spa, rooms] = readings
    if (!reception || !spa || !rooms) throw new Error('expected three readings')
    const view = withReadings([
      { ...reception, reading: { kind: 'unavailable' }, belowPace: null },
      spa,
      rooms,
    ])

    expect(severalTargets(view, 'Seaview').map(({ name }) => name)).toEqual([
      'Spa',
      'Rooms (group)',
      'Reception',
    ])
  })

  it('has no row without a live month or without readings', () => {
    expect(severalTargets(SEVERAL_STOPPED, 'Seaview')).toEqual([])
    expect(
      severalTargets(
        {
          ...SEVERAL_RUNNING,
          goal: { ...SEVERAL_RUNNING.goal, live: { ...live, readings: undefined } },
        },
        'Seaview',
      ),
    ).toEqual([])
  })

  it('calls a portal without a name a Portal', () => {
    const view = {
      ...SEVERAL_RUNNING,
      subjects: SEVERAL_RUNNING.subjects.map((subject) => ({ ...subject, name: null })),
    }

    expect(severalTargets(view, 'Seaview').map(({ name }) => name)).toEqual([
      'Portal',
      'Portal',
      'Group (group)',
    ])
  })
})
