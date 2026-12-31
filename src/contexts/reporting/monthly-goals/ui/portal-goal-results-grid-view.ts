import {
  goalSubjectIdentity,
  type GoalListProgress,
  type GoalResultsMatrix,
  type GoalResultsMatrixRow,
} from '#/contexts/reporting/public-api'
import { formatDayKey, formatMonthYear } from '#/shared/format/format'
import { goalMetricLabel } from './goal-metric-label'
import { goalFigure } from './goal-so-far'
import { verdictOf } from './portal-goal-results-list-view'

type Month = GoalResultsMatrix['months'][number]

/**
 * A running month has no final figure in history. Overlay only an exact match
 * from the independently cached live read. Neither a stale figure for another
 * assignment nor a late response for a closed month can change a result.
 */
export function withRunningFigures(
  matrix: GoalResultsMatrix,
  progress: readonly GoalListProgress[] | undefined,
  now: Date,
): GoalResultsMatrix {
  if (!progress?.length) return matrix
  const byGoal = new Map(progress.map((goal) => [goal.programId, goal]))
  return {
    months: matrix.months.map((month) => {
      if (now < month.periodStart || now >= month.periodEnd) return month
      return {
        ...month,
        rows: month.rows.map((row): GoalResultsMatrixRow => {
          const goal = byGoal.get(row.programId)
          if (
            row.resultStatus !== 'open' ||
            row.availability !== 'updating' ||
            !goal ||
            goal.metric !== row.metric
          )
            return row
          const live = goal.readings?.find(
            ({ period, subject, version, targetValue }) =>
              period.start.getTime() === month.periodStart.getTime() &&
              period.end.getTime() === month.periodEnd.getTime() &&
              row.targetProvenance.programVersion === version &&
              row.targetProvenance.targetValue === targetValue &&
              goalSubjectIdentity(subject) === goalSubjectIdentity(row.subject),
          )?.reading
          if (!live) return row
          if (live.kind === 'unavailable') {
            return {
              ...row,
              availability: 'temporarily_unavailable',
              explanation: 'The current figure is unavailable.',
              outcome: 'pending',
              evidence: { ...row.evidence, value: null },
            }
          }
          if (live.kind === 'too_few') {
            return {
              ...row,
              availability: 'insufficient_data',
              explanation: 'More ratings are needed.',
              outcome: 'pending',
              evidence: {
                kind: 'average',
                value: null,
                sampleCount: live.sampleCount,
                minimumSample: live.minimumSample,
              },
            }
          }
          return {
            ...row,
            availability: 'ready',
            explanation: 'This month is still counting.',
            outcome: 'pending',
            evidence: {
              ...row.evidence,
              value: live.value,
              sampleCount: live.sampleCount,
            },
          }
        }),
      }
    }),
  }
}

const WINDOW = 3

function monthLabel(month: Month) {
  const key = formatDayKey(month.periodStart, month.propertyTimezone)?.slice(0, 7) ?? ''
  const full = formatMonthYear(month.periodStart, month.propertyTimezone) ?? key
  return { key, full, short: full.slice(0, 3) }
}

type MonthLabel = ReturnType<typeof monthLabel>

function rangeLabel(visible: readonly MonthLabel[]) {
  const first = visible.at(0)
  const last = visible.at(-1)
  if (!first || !last) return ''
  if (first === last) return first.full
  const begin =
    first.key.slice(0, 4) === last.key.slice(0, 4)
      ? first.short
      : first.short + ' ' + first.key.slice(0, 4)
  return begin + ' – ' + last.short + ' ' + last.key.slice(0, 4)
}

function cellOf(row: GoalResultsMatrixRow) {
  const value = row.evidence.value
  const actual = value === null ? null : goalFigure(row.metric, value)
  const target = goalFigure(row.metric, row.targetProvenance.targetValue)
  const verdict = verdictOf(row)
  return { id: row.resultId, actual, target, verdict }
}
type Cell = ReturnType<typeof cellOf>

type Comparison = {
  key: string
  name: string
  measure: string
  cells: Map<string, Cell>
}

export function resultsComparison(matrix: GoalResultsMatrix, through?: string) {
  // Months are named in the zone each one was cut in. A Property time-zone
  // change can leave two sets of period boundaries for the same month.
  const months = new Map(
    matrix.months.map((month) => {
      const label = monthLabel(month)
      return [label.key, label] as const
    }),
  )
  const dates = [...months.values()].sort((a, b) => a.key.localeCompare(b.key))
  const requested = dates.findIndex((month) => month.key === through)
  const end =
    requested < 0 ? dates.length : Math.min(dates.length, Math.max(WINDOW, requested + 1))
  const visible = dates.slice(Math.max(0, end - WINDOW), end)
  const rows = new Map<string, Comparison>()
  for (const month of matrix.months) {
    const { key } = monthLabel(month)
    if (!visible.some((label) => label.key === key)) continue
    for (const row of month.rows) {
      const identity = JSON.stringify([
        row.programId,
        goalSubjectIdentity(row.subject),
        row.metric,
      ])
      const name = row.scope === 'property' ? 'All portals' : row.subjectName
      const measure = goalMetricLabel(row.metric)
      const group = rows.get(identity) ?? {
        key: identity,
        name,
        measure,
        cells: new Map<string, Cell>(),
      }
      group.cells.set(key, cellOf(row))
      rows.set(identity, group)
    }
  }
  return {
    visible,
    label: rangeLabel(visible),
    previous: end > WINDOW ? dates[end - 2]?.key : undefined,
    next: dates[end]?.key,
    rows: [...rows.values()].map(({ key, name, measure, cells }) => ({
      key,
      name,
      measure,
      cells: visible.map((month) => cells.get(month.key) ?? null),
    })),
  }
}
