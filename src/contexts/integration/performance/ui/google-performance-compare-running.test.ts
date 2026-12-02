import { describe, expect, it } from 'vitest'
import { buildRunningChartModel, canAddUp } from './google-performance-compare-running'
import { googlePerformanceKeyWords } from './google-performance-compare-words'
import { googlePerformanceReportFixture } from './google-performance-report-fixtures'

const report = (options: Parameters<typeof googlePerformanceReportFixture>[0]) =>
  googlePerformanceReportFixture(options)

const build = (
  options: Parameters<typeof googlePerformanceReportFixture>[0],
  plotPx = 280,
) => {
  const model = buildRunningChartModel(report(options), 'views', plotPx, 'Profile views')
  if (model === null) throw new Error('no model')
  return model
}

describe('canAddUp', () => {
  it('is for a month, 3 and 6 months, and windows of different lengths', () => {
    expect(canAddUp(report({ period: '2026-10', compare: 'month_before' }))).toBe(true)
    expect(canAddUp(report({ period: '91d' }))).toBe(true)
    expect(canAddUp(report({ period: '175d' }))).toBe(true)
  })

  it('keeps equal whole-week presets as daily lines', () => {
    expect(canAddUp(report({ period: '28d' }))).toBe(false)
    expect(canAddUp(report({ period: '7d' }))).toBe(false)
  })

  it('needs a comparison to climb beside', () => {
    expect(canAddUp(report({ period: '2026-10', compare: 'off' }))).toBe(false)
    expect(canAddUp(report({ period: '2026-10', comparison: 'failed' }))).toBe(false)
  })
})

describe('buildRunningChartModel', () => {
  it('has no model for a page that is not comparing', () => {
    expect(
      buildRunningChartModel(
        report({ period: '2026-10', compare: 'off' }),
        'views',
        280,
        'Profile views',
      ),
    ).toBeNull()
  })

  it('draws both lines from zero, and the shorter compared month simply ends earlier', () => {
    const model = build({ period: '2026-10', compare: 'month_before' })
    expect(model.days).toBe(31)
    expect(model.currentPath).toMatch(/^M0,100\.00L/)
    expect(model.comparisonPath).toMatch(/^M0,100\.00L/)
    const comparedEnd = model.comparisonPath.split('L').pop() ?? ''
    const shownEnd = model.currentPath.split('L').pop() ?? ''
    expect(Number(comparedEnd.split(',')[0])).toBeLessThan(Number(shownEnd.split(',')[0]))
  })

  it('says who is ahead in words, on the shown period’s last day', () => {
    const model = build({ period: '2026-10', compare: 'month_before' })
    expect(model.strip?.words).toMatch(/^(Ahead|Behind) by [\d,]+ on Oct 31$/)
    expect(model.sentence).toContain(model.strip?.words ?? 'missing')
  })

  it('ends the plot 5% above the highest total, on round ticks', () => {
    const model = build({ period: '2026-10', compare: 'month_before' })
    const labels = model.yTicks.map((tick) => tick.label.replace(/,/g, ''))
    expect(labels[0]).toBe('0')
    const top = Number(labels.at(-1))
    expect(top).toBeGreaterThan(0)
    const highest = Math.max(
      ...model.endLabels.map((l) =>
        Number(l.text.split(' · ').at(-1)?.replace(/,/g, '')),
      ),
    )
    expect(top).toBeLessThanOrEqual(highest * 1.05)
  })

  it('labels each end with its total, bold shown first, and parts a close pair', () => {
    const model = build({ period: '2026-10', compare: 'month_before' })
    expect(model.endLabels.map((label) => label.side)).toEqual(['current', 'comparison'])
    const [shown, compared] = model.endLabels
    if (Math.abs((shown?.y ?? 0) - (compared?.y ?? 0)) < 9) {
      expect(shown?.above).not.toBe(compared?.above)
    }
  })

  it('stops both lines on the last day both have when Google is late', () => {
    const model = build({ period: '28d', lateDays: 3 })
    expect(model.gaps).toHaveLength(1)
    expect(model.gaps[0]?.label).toBe('Not in yet')
    expect(model.restRows[0]).toMatchObject({ label: 'Nov 2 – 26', note: 'same 25 days' })
    expect(model.restRows[1]?.label).toBe('Oct 5 – 29')
    const shownEnd = model.currentPath.split('L').pop() ?? ''
    const comparedEnd = model.comparisonPath.split('L').pop() ?? ''
    expect(shownEnd.split(',')[0]).toBe(comparedEnd.split(',')[0])
  })

  it('reads one day with both totals so far and the change', () => {
    const rows = build({ period: '2026-10', compare: 'month_before' }).rowsAt(9)
    expect(rows.map((row) => row.key)).toEqual(['current', 'comparison', 'change'])
    expect(rows[0]).toMatchObject({ label: 'Oct 1 – 10', note: 'so far' })
    expect(rows[1]?.label).toBe('Sep 1 – 10')
  })

  it('holds a shorter compared month at its end for the later days', () => {
    const rows = build({ period: '2026-10', compare: 'month_before' }).rowsAt(30)
    expect(rows[1]?.label).toBe('Sep 1 – 30')
  })

  it('adds up three months from the first day, weeks and all', () => {
    const model = build({ period: '91d' })
    expect(model.days).toBe(91)
    expect(model.strip).not.toBeNull()
  })

  it('says which window ends earlier when the lengths differ, and stays silent when equal', () => {
    expect(build({ period: '2026-10', compare: 'month_before' }).strip?.note).toBe(
      'Sep 1 – 30 ends earlier: it has 30 days.',
    )
    expect(build({ period: '2026-02', compare: '2026-03' }).strip?.note).toBe(
      'Feb 1 – 28 ends earlier: it has 28 days.',
    )
    expect(build({ period: '2026-09', compare: '2026-06' }).strip?.note).toBeNull()
  })

  it('keeps the two end labels apart when the longer month is the one compared', () => {
    const model = build({ period: '2026-02', compare: '2026-03' })
    const [shown, compared] = model.endLabels
    expect(shown?.text).toContain('Feb 28')
    expect(compared?.text).toContain('Mar 31')
    if (Math.abs((shown?.y ?? 0) - (compared?.y ?? 0)) < 18) {
      expect(shown?.above).not.toBe(compared?.above)
    }
  })

  it('does not call a move real at rest when it is flat day for day', () => {
    const model = build({ period: '2026-02', compare: '2026-03' })
    const change = model.restRows.find((row) => row.key === 'change')
    // 28 days against 31: the total falls, a day does not, so the change is quiet.
    expect(change?.change?.noise).toBe(true)
  })

  it('names the compared dates in a table headed by the two windows', () => {
    const model = build({ period: '2026-10', compare: 'month_before' })
    expect(model.table).toMatchObject({ currentHead: 'Oct', comparisonHead: 'Sep' })
    expect(model.table.rows[0]?.day).toBe('Oct 1')
  })
})

describe('googlePerformanceKeyWords', () => {
  it('names the shown window first and the compared one second, adding lengths when they differ', () => {
    expect(
      googlePerformanceKeyWords(report({ period: '2026-10', compare: 'month_before' })),
    ).toMatchObject({
      shown: 'Oct 1 – 31 · 31 days',
      compared: 'Sep 1 – 30 · 30 days',
    })
    expect(googlePerformanceKeyWords(report({ period: '28d' }))).toMatchObject({
      shown: 'Nov 2 – 29',
      compared: 'Oct 5 – Nov 1',
    })
  })

  it('carries the matched dates when Google is late, not the whole window', () => {
    expect(
      googlePerformanceKeyWords(report({ period: '28d', lateDays: 3 })),
    ).toMatchObject({ shown: 'Nov 2 – 26', compared: 'Oct 5 – 29' })
  })

  it('names the year of a window that is not this year', () => {
    expect(
      googlePerformanceKeyWords(report({ compare: 'last_year' }))?.compared,
    ).toContain('2025')
  })

  it('has no key while comparing is off', () => {
    expect(googlePerformanceKeyWords(report({ compare: 'off' }))).toBeNull()
  })
})
