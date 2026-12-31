import {
  buildGoalResultsMatrix,
  type GoalListProgress,
  type GoalSubject,
} from '#/contexts/reporting/public-api'
import {
  portalGoalBundle,
  SEAVIEW,
  STOPPED_GOAL,
} from './portal-goal-results.stories.fixtures'
import { withRunningFigures } from './portal-goal-results-grid-view'
import type { GoalTableInputs } from './portal-goal-table-view'
type Goal = ReturnType<typeof portalGoalBundle>
type Month = NonNullable<GoalListProgress['month']>
type Reading = Month['reading']
const PROPERTY: GoalSubject = { kind: 'property', propertyId: SEAVIEW.propertyId }
const portal = (portalId: string): GoalSubject => ({ kind: 'portal', portalId })
const current = {
  from: '2026-11',
  months: [{ yearMonth: '2026-11', open: true }],
} as const

const monthly = portalGoalBundle({
  ...current,
  id: 'program-monthly',
  name: 'Monthly portal goal',
  metric: 'portal_rating_count',
  target: 40,
  subject: PROPERTY,
})
const reception = portalGoalBundle({
  ...current,
  id: 'reception',
  name: 'Reception',
  metric: 'portal_rating_count',
  target: 5,
  subject: portal('Reception'),
})
const dining = portalGoalBundle({
  ...current,
  id: 'dining',
  name: 'Dining rooms',
  metric: 'portal_rating_count',
  target: 30,
  subject: { kind: 'portal_group', portalGroupId: 'Dining rooms' },
})
const east = portalGoalBundle({
  ...current,
  id: 'room',
  name: 'Room cards',
  metric: 'qualified_scans',
  target: 40,
  subject: portal('East wing'),
})
const wings = {
  ...east,
  assignments: [
    ...east.assignments,
    ...east.assignments.map((a) => ({
      ...a,
      id: 'assignment-west',
      subject: portal('West wing'),
    })),
  ],
}
const average = portalGoalBundle({
  ...current,
  id: 'average',
  name: 'Average private rating',
  metric: 'portal_rating_average',
  target: 4.5,
  subject: PROPERTY,
})
const breakfast = portalGoalBundle({
  ...current,
  id: 'breakfast',
  name: 'Breakfast room',
  metric: 'portal_rating_average',
  target: 4.5,
  subject: portal('Breakfast room'),
})
const next = portalGoalBundle({
  id: 'lobby',
  name: 'Lobby',
  from: '2026-12',
  metric: 'qualified_scans',
  target: 50,
  subject: portal('Lobby lounge'),
})
const lobby = { ...next, program: { ...next.program, status: 'scheduled' as const } }

function live(goal: Goal, reading: Reading, belowPace: number | null): GoalListProgress {
  const { targetValue, metric } = goal.version
  const subjectCount = goal.assignments.length
  return {
    programId: goal.program.id,
    metric,
    subjectCount,
    belowPace,
    daysLeft: 8,
    month: subjectCount === 1 ? { reading, targetValue } : null,
    readings: goal.assignments.map(({ subject }) => ({
      subject,
      version: 1,
      targetValue,
      reading,
      period: {
        start: new Date('2026-11-01T00:00Z'),
        end: new Date('2026-12-01T00:00Z'),
      },
    })),
  }
}

export const GOALS_THIS_MONTH = {
  goals: [monthly, reception, dining, wings, average, breakfast, lobby, STOPPED_GOAL],
  monthlyGoalId: monthly.program.id,
  timezone: 'UTC',
  now: new Date('2026-11-22T13:00Z'),
  subjectName: (subject: GoalSubject) =>
    subject.kind === 'property'
      ? SEAVIEW.name
      : subject.kind === 'portal'
        ? subject.portalId
        : subject.portalGroupId,
  progress: [
    live(monthly, { kind: 'live', value: 23, sampleCount: 23 }, 1),
    live(reception, { kind: 'live', value: 3, sampleCount: 3 }, null),
    live(dining, { kind: 'live', value: 14, sampleCount: 14 }, 1),
    live(wings, { kind: 'live', value: 24, sampleCount: 24 }, 1),
    live(average, { kind: 'live', value: 4.4, sampleCount: 46 }, null),
    live(breakfast, { kind: 'too_few', sampleCount: 4, minimumSample: 10 }, null),
  ],
} satisfies GoalTableInputs

/** The same programs on the results screen with two previous months. */
export function novemberResults() {
  const counts = [
    [41, 36],
    [6, 8],
    [35, 38],
    [60, 63],
    [50, 39],
    [4.5, 4.6],
    [4.6, 4.5],
  ]
  let index = 0
  const programs = [monthly, reception, dining, wings, average, breakfast].map((goal) => {
    const results = goal.assignments.flatMap((assignment) => {
      const [september = 0, october = 0] = counts[index++] ?? []
      const { targetValue: target, metric } = goal.version
      const sample = portalGoalBundle({
        id: goal.program.id,
        name: goal.program.name,
        subject: assignment.subject,
        metric,
        target,
        from: '2026-09',
        months: [
          { yearMonth: '2026-09', value: september, achieved: september >= target },
          { yearMonth: '2026-10', value: october, achieved: october >= target },
          { yearMonth: '2026-11', open: true },
        ],
      })
      return sample.results.map((row) => ({
        ...row,
        id: row.id + '-' + assignment.id,
        assignmentId: assignment.id,
      }))
    })
    return { ...goal, results }
  })
  const matrix = buildGoalResultsMatrix({
    programs: [...programs, STOPPED_GOAL],
    property: { id: SEAVIEW.propertyId, name: SEAVIEW.name },
    portalGroups: [{ id: 'Dining rooms', name: 'Dining rooms' }],
    portals: ['Reception', 'East wing', 'West wing', 'Breakfast room'].map((name) => ({
      id: name,
      name,
    })),
  })
  return withRunningFigures(matrix, GOALS_THIS_MONTH.progress, GOALS_THIS_MONTH.now)
}
