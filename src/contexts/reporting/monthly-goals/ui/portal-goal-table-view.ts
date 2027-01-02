import { goalSubjectIdentity } from '#/contexts/reporting/public-api'
import type { GoalListProgress, GoalSubject } from '#/contexts/reporting/public-api'
import type { StatusPresentation } from '#/components/ui/status-badge'
import { calendarPeriodRange } from '#/shared/domain/period-range'
import { formatDate, formatMonthName, formatShortDate } from '#/shared/format/format'
import { monthTargetPlan } from '#/contexts/reporting/application/goal-month-target-plan'
import { goalMonthDays } from '../goal-pace.contracts'
import { goalListSubjectText } from './goal-assignment-subject-label'
import { goalMetricLabel } from './goal-metric-label'
import { daysLeftWords, goalLiveView } from './goal-live-view'
import { goalFigure } from './goal-so-far'
import { GOAL_STATUS } from './goal-status'

type Goal = Parameters<typeof monthTargetPlan>[0]
type Live = Readonly<{
  figure: string
  status: StatusPresentation
}>
export type GoalTableInputs = Readonly<{
  goals: readonly Goal[]
  monthlyGoalId: string | null
  subjectName: (subject: GoalSubject) => string
  progress: readonly GoalListProgress[] | undefined
  now: Date
  timezone: string
}>

export function goalsCalendar(now: Date, timezone: string) {
  const period = calendarPeriodRange(now, timezone, 'monthly')
  const { daysLeft } = goalMonthDays(period, now, timezone)
  const month = formatMonthName(now, timezone) ?? 'This month'
  const left = daysLeftWords(daysLeft)
  const remaining = left.charAt(0).toUpperCase() + left.slice(1)
  return { month, title: month + ' goals', meta: [formatDate(now, timezone), remaining] }
}

const neutral = (label: string): StatusPresentation => ({ label, tone: 'neutral' })

function liveFigures(live: GoalListProgress): Live | null {
  const { month, subjectCount, metric } = live
  if (!month) {
    if (subjectCount < 2) return null
    return {
      figure: subjectCount + ' targets',
      status: live.belowPace
        ? { label: live.belowPace + ' below pace', tone: 'warn' }
        : neutral('See targets'),
    }
  }
  const { reading, targetValue } = month
  const average = metric === 'portal_rating_average'
  if (reading.kind === 'unavailable')
    return { figure: '—', status: neutral('Unavailable') }
  if (reading.kind === 'too_few') {
    return {
      figure:
        reading.sampleCount +
        (reading.sampleCount === 1 ? ' rating' : ' ratings') +
        ' so far',
      status: neutral(reading.minimumSample - reading.sampleCount + ' more needed'),
    }
  }
  const figure =
    goalFigure(metric, reading.value) +
    (average ? ' / ' : ' of ') +
    goalFigure(metric, targetValue)
  return { figure, status: goalLiveView(live)?.pace ?? neutral('Still counting') }
}

function scopeOf(subjects: readonly GoalSubject[]) {
  if (subjects.length > 1)
    return subjects.every((s) => s.kind === 'portal')
      ? subjects.length + ' portals'
      : 'Several portals'
  switch (subjects[0]?.kind) {
    case 'property':
      return 'All portals'
    case 'portal_group':
      return 'Portal group'
    case 'portal':
      return 'One portal'
    default:
      return 'No current subject'
  }
}

function rowName(
  goal: Goal,
  subjects: readonly GoalSubject[],
  version: Goal['version'],
  subjectName: GoalTableInputs['subjectName'],
) {
  const single = subjects.length === 1 ? subjects[0] : undefined
  if (single?.kind === 'property') return goalMetricLabel(version.metric)
  if (single) return subjectName(single)
  return goalListSubjectText(subjects, subjectName) ?? goal.program.name
}

function rowStatus(
  program: Goal['program'],
  plan: ReturnType<typeof monthTargetPlan>,
  version: Goal['version'],
  now: Date,
) {
  if (program.status === 'scheduled')
    return neutral(
      'Starts ' + formatShortDate(version.effectiveFrom, version.propertyTimezone, now),
    )
  if (program.status === 'ended' && plan)
    return neutral(
      'Stopped · counts to ' +
        formatShortDate(
          new Date(plan.period.end.getTime() - 1),
          version.propertyTimezone,
          now,
        ),
    )
  if (program.status === 'active') return neutral('No figure')
  return GOAL_STATUS[program.status]
}

// A cached list can arrive on the other side of a revision or month
// boundary. Only show readings that still apply to this row.
function currentFigures({
  live,
  version,
  subjects,
  now,
  target,
}: Readonly<{
  live: GoalListProgress
  version: Goal['version']
  subjects: readonly GoalSubject[]
  now: Date
  target: number
}>): Live | null {
  if (live.metric !== version.metric || live.subjectCount !== subjects.length) return null
  if (!live.readings) return subjects.length > 1 ? liveFigures(live) : null
  if (live.readings.length !== subjects.length) return null
  const identities = new Set(subjects.map(goalSubjectIdentity))
  const current = live.readings.every(
    (reading) =>
      identities.has(goalSubjectIdentity(reading.subject)) &&
      reading.version === version.version &&
      reading.period.start <= now &&
      now < reading.period.end &&
      reading.targetValue === target,
  )
  return current ? liveFigures(live) : null
}

export function portalGoalRows({
  goals,
  monthlyGoalId,
  subjectName,
  progress,
  now,
  timezone,
}: GoalTableInputs) {
  const active = new Map(progress?.map((goal) => [goal.programId, goal]))
  return goals.flatMap((goal) => {
    const { program } = goal
    // The monthly goal has its own card above the table.
    if (program.id === monthlyGoalId) return []
    const plan = monthTargetPlan(goal, now, timezone)
    if (program.status === 'ended' && !plan) return []
    const version = plan?.inForceVersion ?? goal.version
    const subjects = goal.assignments
      .filter((assignment) => assignment.programVersionId === version.id)
      .map((a) => a.subject)
    const single = subjects.length === 1 ? subjects[0] : undefined
    const name = rowName(goal, subjects, version, subjectName)
    const target = plan?.effectiveTarget ?? version.targetValue
    const live = active.get(program.id)
    const numbers =
      program.status === 'active' && live
        ? currentFigures({ live, version, subjects, now, target })
        : null
    return [
      {
        id: program.id,
        name,
        scope: scopeOf(subjects),
        measure: goalMetricLabel(version.metric),
        icon:
          program.status === 'scheduled'
            ? 'calendar'
            : version.metric === 'portal_rating_average'
              ? 'average'
              : (single?.kind ?? 'several'),
        loading: program.status === 'active' && progress === undefined,
        figure: numbers?.figure ?? 'Target ' + goalFigure(version.metric, target),
        status: numbers?.status ?? rowStatus(program, plan, version, now),
      } as const,
    ]
  })
}
