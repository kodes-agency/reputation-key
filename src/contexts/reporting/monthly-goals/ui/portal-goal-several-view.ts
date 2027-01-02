import type {
  GoalListProgress,
  PortalGoalSeveralOfPage,
  PortalGoalSeveralPageView,
  PortalGoalSingleSubject,
} from '../contracts'
import { goalSubjectIdentity } from '#/contexts/reporting/public-api'
import { goalListSubjectText } from '#/contexts/reporting/monthly-goals/ui/goal-assignment-subject-label'
import { goalLiveView } from '#/contexts/reporting/monthly-goals/ui/goal-live-view'
import { pageBodyLine } from './portal-goal-page-view'
import { dayWords } from './portal-goal-words'

/** Keep the page's subject order and wording aligned with the Goals list. */
export function severalGoalWords(
  metric: PortalGoalSeveralOfPage['metric'],
  subjects: readonly PortalGoalSingleSubject[],
  propertyName: string,
): Readonly<{ title: string; line: string }> {
  const whom =
    goalListSubjectText(subjects, (subject) =>
      subject.kind === 'property'
        ? propertyName
        : (subject.name ?? (subject.kind === 'portal' ? 'Portal' : 'Group')),
    ) ?? propertyName
  return {
    title: `${whom} · portal goal`,
    line:
      metric === 'portal_rating_average'
        ? `The average private rating customers give at ${whom}. A month needs at least 10 ratings.`
        : pageBodyLine(metric, [whom], propertyName),
  }
}

/**
 * This month of a goal for several subjects, as its row on the Goals page says
 * it ("3 targets · 1 below pace"); its first day while it waits ("Starts on
 * Dec 1."); nothing once it counts no month.
 */
export function severalMonthLine(goal: PortalGoalSeveralOfPage): string | null {
  if (goal.live !== null) return goalLiveView(goal.live)?.text ?? null
  if (goal.status === 'scheduled' && goal.startsOn !== null) {
    return `Starts on ${dayWords(goal.startsOn)}.`
  }
  return null
}

export type SeveralTarget = Readonly<{
  key: string
  name: string
  portalId: string | null
  groupId: string | null
  progress: GoalListProgress
}>

/** Behind, then on pace, then not judged. */
const paceRank = ({ progress }: SeveralTarget): number =>
  progress.belowPace === 1 ? 0 : progress.belowPace === 0 ? 1 : 2

/**
 * Each target with its own month, the ones behind first. Inside a state the
 * read's order stays, so no portal is ranked by its number.
 */
export function severalTargets(
  view: PortalGoalSeveralPageView,
  propertyName: string,
): readonly SeveralTarget[] {
  const { live } = view.goal
  if (live === null) return []
  const named = new Map(view.subjects.map((subject) => [subject.key, subject]))
  const targets = (live.readings ?? []).map((reading): SeveralTarget => {
    const { subject } = reading
    const key = goalSubjectIdentity(subject)
    const name = named.get(key)?.name
    return {
      key,
      name:
        subject.kind === 'property'
          ? propertyName
          : subject.kind === 'portal'
            ? (name ?? 'Portal')
            : `${name ?? 'Group'} (group)`,
      portalId: subject.kind === 'portal' ? subject.portalId : null,
      groupId: subject.kind === 'portal_group' ? subject.portalGroupId : null,
      progress: {
        programId: live.programId,
        metric: live.metric,
        subjectCount: 1,
        daysLeft: live.daysLeft,
        month: {
          reading: reading.reading,
          targetValue: reading.targetValue,
          steadyShare: reading.steadyShare,
        },
        belowPace: reading.belowPace ?? null,
      },
    }
  })
  return targets.sort((a, b) => paceRank(a) - paceRank(b))
}
