import { describe, expect, it } from 'vitest'
import type {
  GoalListProgress,
  GoalResultsMatrixRow,
} from '#/contexts/reporting/public-api'
import { endedResults } from './portal-goal-results-list-view'
import { monthOf, resultRow } from './portal-goal-results-list.stories.fixtures'
import { resultsComparison, withRunningFigures } from './portal-goal-results-grid-view'

const now = new Date('2026-07-12T12:00Z')
const waiting = resultRow('summer', {
  resultStatus: 'open',
  outcome: 'pending',
  availability: 'updating',
  dataThrough: null,
  evidence: { kind: 'count', value: null, sampleCount: 0 },
})

function July(row: GoalResultsMatrixRow = waiting) {
  return { months: [monthOf('2026-07', [row])] }
}

const { periodStart: start, periodEnd: end } = monthOf('2026-07', [])
const figure = {
  subject: waiting.subject,
  version: 1,
  period: { start, end },
  targetValue: 100,
  reading: { kind: 'live', value: 0, sampleCount: 0 },
} as const
const progress: GoalListProgress = {
  programId: waiting.programId,
  metric: waiting.metric,
  subjectCount: 1,
  month: null,
  belowPace: null,
  daysLeft: 19,
  readings: [figure],
}

describe('Portal results by month', () => {
  it('uses the governed current figure without making zero a miss or final', () => {
    const source = July()
    const shown = withRunningFigures(source, [progress], now)
    expect(resultsComparison(shown).rows[0]?.cells[0]).toMatchObject({
      actual: '0',
      target: '100',
      verdict: { kind: 'open', text: 'Still counting' },
    })
    expect(source.months[0]?.rows[0]?.evidence.value).toBeNull()
  })
  it('never applies a reading from a different goal, subject, target, version or period', () => {
    const matrix = July()
    for (const stale of [
      { ...progress, programId: 'other' },
      { ...progress, metric: 'portal_rating_average' as const },
      { ...progress, readings: undefined },
      ...[
        { ...figure, subject: { kind: 'portal' as const, portalId: 'another' } },
        { ...figure, version: 3 },
        { ...figure, targetValue: 105 },
        { ...figure, period: { start: now, end } },
        { ...figure, period: { start, end: now } },
      ].map((value) => ({ ...progress, readings: [value] })),
    ])
      expect(withRunningFigures(matrix, [stale], now)).toEqual(matrix)
  })
  it('leaves closed, reconciling, unavailable and past months untouched', () => {
    for (const row of [
      { ...waiting, resultStatus: 'closed' as const },
      { ...waiting, resultStatus: 'reconciling' as const },
      { ...waiting, availability: 'temporarily_unavailable' as const },
    ])
      expect(withRunningFigures(July(row), [progress], now)).toEqual(July(row))
    expect(withRunningFigures(July(), [progress], end)).toEqual(July())
  })
  it('keeps an average hidden until the sample floor is reached', () => {
    const metric = 'portal_rating_average'
    const row = {
      ...waiting,
      metric,
      evidence: { kind: 'average', value: null, sampleCount: 0, minimumSample: 10 },
    } as const
    const reading = { kind: 'too_few', sampleCount: 6, minimumSample: 10 } as const
    const matrix = withRunningFigures(
      July(row),
      [{ ...progress, metric, readings: [{ ...figure, reading }] }],
      now,
    )
    expect(resultsComparison(matrix).rows[0]?.cells[0]).toMatchObject({
      actual: null,
      verdict: { kind: 'open', text: 'More ratings needed: 6 of 10' },
    })
  })
  it('moves a three-month window through the calendar and keeps subjects separate, even when they share a name', () => {
    const matrix = {
      months: ['09', '08', '07', '06', '05'].map((key) =>
        monthOf('2026-' + key, [
          resultRow(key, {
            programId: 'g',
            subjectName: 'Spa',
            scope: 'portal',
            subject: { kind: 'portal', portalId: 'a' },
          }),
          ...(key === '08'
            ? [
                resultRow('other', {
                  programId: 'g',
                  subjectName: 'Spa',
                  scope: 'portal',
                  subject: { kind: 'portal', portalId: 'b' },
                }),
              ]
            : []),
        ]),
      ),
    }
    const latest = resultsComparison(matrix)
    expect(latest.visible.map((month) => month.short)).toEqual(['Jul', 'Aug', 'Sep'])
    expect(latest.rows.map((row) => row.cells.map((cell) => cell?.id))).toEqual([
      ['07', '08', '09'],
      [undefined, 'other', undefined],
    ])
    expect(latest.next).toBeUndefined()
    const previous = resultsComparison(matrix, latest.previous)
    expect(previous.visible.map((month) => month.short)).toEqual(['Jun', 'Jul', 'Aug'])
    expect(previous.next).toBe('2026-09')
    expect(resultsComparison(matrix, previous.previous).previous).toBeUndefined()
    expect(resultsComparison(matrix, '2025-02')).toEqual(latest)
  })
})

describe('the last closed month', () => {
  it('ignores a stopped goal’s running month, and keeps each subject distinct', () => {
    const programId = waiting.programId
    const other = resultRow('all', { programId: 'other' })
    const result = endedResults(
      {
        months: [
          monthOf('2026-07', [waiting, other]),
          monthOf('2026-06', [resultRow('jun', { programId })]),
          monthOf('2026-05', [resultRow('may', { programId })]),
        ],
      },
      [{ programId }],
    )
    expect([...result.figures]).toEqual([[programId, '0 of 100']])
    expect(result.latest).toMatchObject({ month: 'June 2026', id: 'jun' })
    expect(result.latest?.bars?.columns.map(({ key }) => key)).toEqual(['may', 'jun'])
  })
  it('shows the count for a multi-subject goal, never a single person’s figure', () => {
    const programId = waiting.programId
    const result = endedResults(
      {
        months: [
          monthOf(
            '2026-07',
            ['east', 'west'].map((portalId) =>
              resultRow(portalId, {
                programId,
                scope: 'portal',
                subject: { kind: 'portal', portalId },
              }),
            ),
          ),
        ],
      },
      [{ programId }],
    )
    expect(result.figures.get(programId)).toBe('2 targets')
    expect(result.latest).toBeUndefined()
  })
})
