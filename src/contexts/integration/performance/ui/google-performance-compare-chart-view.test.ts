import { describe, expect, it } from 'vitest'
import { googlePerformanceReportFixture } from './google-performance-report-fixtures'
import {
  buildCompareChartModel,
  dayGroups,
  rangeWords,
} from './google-performance-compare-chart-view'
import { changeWords } from './google-performance-compare-readout'

const build = (
  options: Parameters<typeof googlePerformanceReportFixture>[0],
  plotPx = 280,
  key: 'views' | 'calls' = 'views',
) => {
  const model = buildCompareChartModel(
    googlePerformanceReportFixture(options),
    key,
    plotPx,
    'Profile views',
  )
  if (model === null) throw new Error('no model')
  return model
}

describe('dayGroups', () => {
  it('ends 7-day blocks on the last day, leaving a shorter first block', () => {
    const groups = dayGroups(94, true)
    expect(groups[0]).toEqual([0, 1, 2])
    expect(groups[1]).toEqual([3, 4, 5, 6, 7, 8, 9])
    expect(groups.at(-1)?.at(-1)).toBe(93)
  })

  it('makes 13 whole weeks of 91 days and 25 of 175', () => {
    expect(dayGroups(91, true)).toHaveLength(13)
    expect(dayGroups(175, true)).toHaveLength(25)
    expect(dayGroups(7, false)).toHaveLength(7)
  })
})

describe('rangeWords', () => {
  it('shares the month and drops the year of the page’s own', () => {
    expect(rangeWords('2026-11-02', '2026-11-29', false)).toBe('Nov 2 – 29')
    expect(rangeWords('2026-10-05', '2026-11-01', false)).toBe('Oct 5 – Nov 1')
  })

  it('names another year', () => {
    expect(rangeWords('2025-11-02', '2025-11-29', true)).toBe('Nov 2 – 29, 2025')
  })
})

describe('changeWords', () => {
  const base = {
    basis: 'all_days',
    matchingDays: 28,
    current: 3,
    comparison: 6,
    diff: -3,
    percent: -50,
    noise: true,
  } as const

  it('keeps the count and percent for a noise-level move', () => {
    expect(changeWords(base, 'November')).toMatchObject({
      count: '−3',
      percent: '−50%',
      noise: true,
      direction: 'down',
    })
  })

  it('names the compared window when its total was zero, never its place in time', () => {
    expect(
      changeWords(
        { ...base, current: 5, comparison: 0, diff: 5, percent: null },
        'November',
      ),
    ).toMatchObject({ count: '+5', percent: 'none in November' })
  })

  it('says no change at zero', () => {
    expect(changeWords({ ...base, diff: 0, percent: 0 }, 'November')).toMatchObject({
      count: 'No change',
      direction: 'flat',
    })
  })
})

describe('buildCompareChartModel', () => {
  it('draws one point a day for 28 days, both lines present', () => {
    const model = build({ period: '28d' })
    expect(model.points).toHaveLength(28)
    expect(model.currentPath).toMatch(/^M/)
    expect(model.comparisonPath).toMatch(/^M/)
    expect(model.gaps).toEqual([])
    expect(model.restRows.map((row) => row.key)).toEqual([
      'current',
      'comparison',
      'change',
    ])
  })

  it('draws 13 blocks for 3 months and 25 for 6 months', () => {
    expect(build({ period: '91d' }).points).toHaveLength(13)
    expect(build({ period: '175d' }).points).toHaveLength(25)
  })

  it('hatches the days not in yet and leaves them undrawn', () => {
    const model = build({ period: '28d', lateDays: 3 })
    expect(model.points.slice(-3).every((point) => point.drawn === null)).toBe(true)
    expect(model.gaps).toHaveLength(1)
    expect(model.gaps[0]?.label).toBe('Not in yet')
    expect(model.restRows[0]?.label).toBe('Nov 2 – 26')
  })

  it('compares on the same days when days are late', () => {
    const model = build({ period: '28d', lateDays: 2 })
    expect(model.restRows[0]?.note).toBe('same 26 days')
  })

  it('does not draw a block that is missing days', () => {
    const model = build({ period: '91d', lateDays: 10 })
    expect(model.points.at(-1)?.kind).toBe('missing')
    expect(model.points.at(-2)?.kind).toBe('partial')
    expect(model.points.at(-2)?.drawn).toBeNull()
  })

  it('prints both lengths for months of different length', () => {
    const model = build({ period: '2026-10', compare: 'month_before' })
    expect(model.points).toHaveLength(31)
    expect(model.restRows[0]?.note).toBe('31 days')
    expect(model.restRows[1]?.note).toBe('30 days')
    expect(model.points.at(-1)?.comparisonDrawn).toBeNull()
    expect(model.table.rows).toHaveLength(31)
  })

  it('reads a month in progress against the same days', () => {
    const model = build({ period: '2026-11', confirmedThroughLocalDate: '2026-11-27' })
    expect(model.points).toHaveLength(27)
    expect(model.restRows[0]?.label).toBe('Nov 1 – 27')
    expect(model.restRows[1]?.label).toBe('Oct 1 – 27')
  })

  it('uses paired columns for small counts, by the week on a phone, shown on the left', () => {
    const model = build({ period: '28d', scale: 0.5 }, 280, 'calls')
    expect(model.bars).toBe(true)
    expect(model.weekly).toBe(true)
    expect(model.points).toHaveLength(4)
    expect(model.currentPath).toBe('')
    const shown = model.currentBars[0]
    const compared = model.comparisonBars[0]
    expect(shown?.x).toBeLessThan(compared?.x ?? 0)
    expect(compared?.width).toBeLessThan(shown?.width ?? 0)
  })

  it('prints both values over each pair of columns, the shown one first', () => {
    const model = build({ period: '28d', scale: 0.5 }, 280, 'calls')
    const first = model.valueLabels.filter((label) => label.side === 'current')[0]
    const second = model.valueLabels.filter((label) => label.side === 'comparison')[0]
    expect(model.valueLabels.length).toBeGreaterThanOrEqual(8)
    expect(first?.x).toBeLessThan(second?.x ?? 0)
  })

  it('keeps small counts by the day only for up to 14 days on a wide plot', () => {
    expect(build({ period: '7d', scale: 0.1 }, 520, 'calls').points).toHaveLength(7)
    expect(build({ period: '7d', scale: 0.1 }, 300, 'calls').weekly).toBe(true)
  })

  it('names the dates both totals counted when Google is late, never the whole window', () => {
    const model = build({ period: '28d', lateDays: 3 })
    expect(model.restRows[0]).toMatchObject({ label: 'Nov 2 – 26', note: 'same 25 days' })
    expect(model.restRows[1]?.label).toBe('Oct 5 – 29')
  })

  it('says the weekday alignment once, under the plot', () => {
    expect(build({ period: '28d' }).alignmentNote).toBe(
      'Dashed: Oct 5 – Nov 1, same weekdays',
    )
    expect(build({ period: '2026-10', compare: 'month_before' }).alignmentNote).toBe(
      'Oct starts on a Thursday, Sep on a Tuesday',
    )
  })

  it('adds the per-day rate when one window is more than 10% longer', () => {
    const model = build({ period: '2026-03', compare: 'month_before' })
    expect(model.restRows.map((row) => row.key)).toContain('per-day')
    expect(
      build({ period: '2026-10', compare: 'month_before' }).restRows.map((r) => r.key),
    ).not.toContain('per-day')
  })

  it('says why there is no comparison', () => {
    const failed = build({ period: '28d', comparison: 'failed' })
    expect(failed.restRows.at(-1)).toMatchObject({
      label: 'Compared with',
      value: 'Did not load',
    })
    expect(failed.comparisonPath).toBe('')
    expect(
      build({ period: '28d', comparison: 'no_figures' }).restRows.at(-1)?.value,
    ).toBe('No figures')
  })

  it('draws the current line alone, and reads only the current total, when comparing is off', () => {
    const model = build({ period: '28d', compare: 'off' })
    expect(model.currentPath).not.toBe('')
    expect(model.comparisonPath).toBe('')
    expect(model.comparisonBars).toHaveLength(0)
    expect(model.restRows.map((row) => row.key)).toEqual(['current', 'average'])
    expect(model.rowsAt(5).map((row) => row.key)).toEqual(['current'])
    expect(model.table.rows[0]).toMatchObject({ comparisonDay: '–', comparison: '–' })
    expect(model.sentence).not.toContain('Compared with')
  })

  it('heads the table by the two windows, shown first', () => {
    expect(build({ period: '2026-10', compare: 'month_before' }).table).toMatchObject({
      currentHead: 'Oct',
      comparisonHead: 'Sep',
    })
  })

  it('reads one point with both days and the change', () => {
    const rows = build({ period: '28d' }).rowsAt(5)
    expect(rows.map((row) => row.key)).toEqual(['current', 'comparison', 'change'])
    expect(rows[2]?.change).not.toBeNull()
  })

  it('waits for Google on a missing point', () => {
    const rows = build({ period: '28d', lateDays: 2 }).rowsAt(27)
    expect(rows[0]?.value).toBe('Not in from Google yet')
    expect(rows.at(-1)?.value).toBe('Waits for Google')
  })

  it('never lets axis labels overlap at 320 px', () => {
    const plot = 320 - 44 - 32
    for (const period of ['7d', '28d', '91d', '175d', '2026-10'] as const) {
      const px = build({ period }, plot).xTicks.map((tick) => (tick.x / 100) * plot)
      for (let i = 1; i < px.length; i += 1) {
        expect((px[i] ?? 0) - (px[i - 1] ?? 0)).toBeGreaterThanOrEqual(44)
      }
    }
  })

  it('lists every day in the table with formatted dates', () => {
    const model = build({ period: '7d' })
    expect(model.table.rows[0]).toMatchObject({ day: 'Nov 23, 2026' })
    expect(model.table.rows).toHaveLength(7)
  })
})
