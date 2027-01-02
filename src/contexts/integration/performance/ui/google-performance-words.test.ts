// Every sentence the three bands say, against V2 reports. Most reports come from
// the shared fixture; `withFigures` pins exact totals where a sentence turns on
// them, working the change the way the server's rule does.
import { describe, expect, it } from 'vitest'
import type {
  GooglePerformanceMetricKey,
  GooglePerformanceMetricV2,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import {
  googlePerformanceReportFixture,
  type GooglePerformanceReportFixtureOptions,
} from './google-performance-report-fixtures'
import {
  googlePerformanceActionRows,
  googlePerformanceActionsAnswer,
  googlePerformanceActionsHint,
  googlePerformanceActionsTone,
} from './google-performance-actions-words'
import { googlePerformanceDiscovery } from './google-performance-discovery-words'
import {
  googlePerformanceRangeWords,
  googlePerformanceRateWords,
  googlePerformanceUsedDays,
} from './google-performance-words'
import {
  googlePerformanceBaselineNoun,
  googlePerformanceBeforeWords,
  googlePerformanceSeasonalNudge,
  googlePerformanceTileBaseline,
  googlePerformanceTileNoChange,
  googlePerformanceViewsAnswer,
  googlePerformanceViewsHint,
} from './google-performance-baseline-words'
import { googlePerformanceWeekdays } from './google-performance-weekday-words'

// Dates print with a no-break space; the sentences are read with plain ones.
const plain = (text: string): string => text.replace(/\s/g, ' ')

type Pair = readonly [current: number, comparison: number | null]

function changeOf(current: number, comparison: number) {
  const diff = current - comparison
  return {
    basis: 'all_days' as const,
    matchingDays: 28,
    current,
    comparison,
    diff,
    percent: comparison === 0 ? null : (diff / comparison) * 100,
    noise: diff === 0 || Math.abs(diff) < 2 * Math.sqrt(current + comparison),
  }
}

function withFigures(
  report: PropertyGooglePerformanceReportV2,
  figures: Partial<Record<GooglePerformanceMetricKey, Pair>>,
): PropertyGooglePerformanceReportV2 {
  const metrics = report.metrics.map((metric): GooglePerformanceMetricV2 => {
    const pair = figures[metric.key]
    if (!pair) return metric
    const [current, comparison] = pair
    return {
      ...metric,
      returned: true,
      current: { total: current, days: metric.current.days || 28 },
      comparison: comparison === null ? null : { total: comparison, days: 28 },
      change: comparison === null ? null : changeOf(current, comparison),
    }
  })
  return { ...report, metrics }
}

const fixture = (options?: GooglePerformanceReportFixtureOptions) =>
  googlePerformanceReportFixture(options)

describe('googlePerformanceRangeWords', () => {
  it('shortens a range inside one month and keeps both ends across months', () => {
    expect(plain(googlePerformanceRangeWords('2026-11-02', '2026-11-29'))).toBe(
      'Nov 2 – 29',
    )
    expect(plain(googlePerformanceRangeWords('2026-10-05', '2026-11-01'))).toBe(
      'Oct 5 – Nov 1',
    )
  })

  it('names the year on both ends when the range crosses a year', () => {
    expect(plain(googlePerformanceRangeWords('2025-12-20', '2026-01-10'))).toBe(
      'Dec 20, 2025 – Jan 10, 2026',
    )
  })

  it('names one year after a range when asked to', () => {
    expect(plain(googlePerformanceRangeWords('2025-11-03', '2025-11-30', true))).toBe(
      'Nov 3 – 30, 2025',
    )
  })
})

describe('the views band', () => {
  it('leads with the count of more or fewer views, never people', () => {
    const up = withFigures(fixture(), { views: [1500, 1000] })
    expect(googlePerformanceViewsAnswer(up)).toEqual({
      answer: '500 more profile views',
      tone: 'positive',
    })
    const down = withFigures(fixture(), { views: [1000, 1500] })
    expect(googlePerformanceViewsAnswer(down)).toEqual({
      answer: '500 fewer profile views',
      tone: 'negative',
    })
    expect(googlePerformanceViewsAnswer(up).answer).not.toMatch(/people/i)
  })

  it('does not lead with a noise-level move', () => {
    const report = withFigures(fixture(), { views: [1010, 1000] })
    expect(googlePerformanceViewsAnswer(report).answer).toBe(
      'Much like the 28 days before',
    )
  })

  it('says no change for an equal total', () => {
    const report = withFigures(fixture(), { views: [1000, 1000] })
    expect(googlePerformanceViewsAnswer(report).answer).toBe(
      'No change from the 28 days before',
    )
  })

  it('names a month as the baseline for a month', () => {
    const report = withFigures(fixture({ period: '2026-10' }), { views: [1000, 1000] })
    expect(googlePerformanceViewsAnswer(report).answer).toBe('No change from September')
  })

  it('names last year as the baseline for last year', () => {
    const report = withFigures(fixture({ compare: 'last_year' }), {
      views: [1000, 1000],
    })
    expect(googlePerformanceViewsAnswer(report).answer).toBe('No change from last year')
  })

  it('prints the two totals with the change after them', () => {
    const report = withFigures(fixture(), { views: [1500, 1000] })
    expect(googlePerformanceViewsHint(report)).toBe(
      '1,500 against 1,000 the 28 days before, +50%.',
    )
  })

  it('says none before when the earlier total was zero', () => {
    const report = withFigures(fixture(), { views: [20, 0] })
    expect(googlePerformanceViewsHint(report)).toBe(
      '20 against 0 the 28 days before, none in the 28 days before.',
    )
  })

  it('prints both lengths when whole months of different lengths are compared', () => {
    const report = withFigures(fixture({ period: '2026-10' }), { views: [3100, 3000] })
    expect(googlePerformanceViewsHint(report)).toBe(
      '3,100 in October’s 31 days against 3,000 in September’s 30 days, +3.3%.',
    )
  })

  it('says it compared the same days when Google is late with recent ones', () => {
    expect(googlePerformanceViewsHint(fixture({ lateDays: 3 }))).toMatch(
      /on the 25 days Google has for both, /,
    )
  })

  it('says Google has no figures for the earlier dates, naming them', () => {
    const report = fixture({ comparison: 'no_figures' })
    expect(plain(googlePerformanceViewsHint(report))).toMatch(
      /^About [\d,.]+ a day\. Google has no figures for Oct 5 – Nov 1, so there is nothing to compare with\.$/,
    )
  })

  it('says last year did not load rather than hiding the period', () => {
    const report = fixture({ compare: 'last_year', comparison: 'failed' })
    expect(googlePerformanceViewsHint(report)).toMatch(
      /Last year didn’t load, so there is nothing to compare with\.$/,
    )
  })

  it('offers last year after a real drop of 10% or more against the period before', () => {
    const drop = withFigures(fixture(), { views: [800, 1000] })
    expect(googlePerformanceSeasonalNudge(drop)).toBe(true)
  })

  it('stays quiet on a smaller drop, a rise, noise, or when last year is already shown', () => {
    const quiet = (views: Pair, options?: GooglePerformanceReportFixtureOptions) =>
      googlePerformanceSeasonalNudge(withFigures(fixture(options), { views }))
    expect(quiet([950, 1000])).toBe(false)
    expect(quiet([1200, 1000])).toBe(false)
    expect(quiet([8, 10])).toBe(false)
    expect(quiet([800, 1000], { compare: 'last_year' })).toBe(false)
  })

  it('stays quiet when a picked month is compared, however it reads', () => {
    const base = withFigures(fixture(), { views: [800, 1000] })
    const report = { ...base, comparison: { ...base.comparison, kind: 'month' as const } }
    expect(googlePerformanceSeasonalNudge(report)).toBe(false)
  })

  it('stays quiet when last year lies before what Google serves', () => {
    const report = withFigures(fixture({ period: '2025-06', compare: 'month_before' }), {
      views: [800, 1000],
    })
    expect(googlePerformanceSeasonalNudge(report)).toBe(false)
  })
})

describe('the days the figures rest on', () => {
  it('names a longer compared month whole, not cut to the shown month’s days', () => {
    const used = googlePerformanceUsedDays(
      googlePerformanceReportFixture({ period: '2026-02', compare: '2026-03' }),
    )
    expect(used.current).toHaveLength(28)
    expect(used.comparison).toHaveLength(31)
    expect(used.comparison.at(-1)).toBe('2026-03-31')
  })
})

describe('the busiest weekday line', () => {
  it('names the busiest weekday in the plural for a long period', () => {
    expect(googlePerformanceWeekdays(fixture()).line).toBe('Saturdays are busiest')
  })

  it('speaks in the past tense for a short period', () => {
    expect(googlePerformanceWeekdays(fixture({ period: '7d' })).line).toBe(
      'Saturday was busiest',
    )
  })

  it('says there are too few days for a pattern when a weekday has no figure', () => {
    const report = fixture({ period: '7d', lateDays: 3 })
    expect(googlePerformanceWeekdays(report).line).toBe(
      'Too few days for a weekday pattern',
    )
  })

  it('lists the weekdays Monday first with the current and earlier averages', () => {
    const { columns } = googlePerformanceWeekdays(fixture())
    expect(columns.map((column) => column.short)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ])
    expect(columns.every((column) => column.comparison !== null)).toBe(true)
  })
})

describe('a rate in words', () => {
  it.each([
    [14, 28, 'about 4 a week'],
    [64, 28, 'about 2.3 a day'],
    [1038, 28, 'about 37 a day'],
    [1, 28, 'under 1 a week'],
    [2, 3, null],
    [0, 28, null],
  ])('%i in %i days reads %s', (total, days, words) => {
    expect(googlePerformanceRateWords(total, days)).toBe(words)
  })
})

describe('the actions band', () => {
  const rows = (report: PropertyGooglePerformanceReportV2) =>
    googlePerformanceActionRows(report)

  it('leaves out an action Google did not return or that had no taps', () => {
    const report = withFigures(fixture(), {
      website: [12, 9],
      calls: [0, 0],
      directions: [30, 20],
      messages: [0, 0],
    })
    expect(rows(report).map((row) => row.key)).toEqual(['directions', 'website'])
  })

  it('leads with the moves past ordinary ups and downs, biggest gap in people first', () => {
    const report = withFigures(fixture(), {
      website: [100, 100],
      calls: [30, 60],
      directions: [160, 100],
      messages: [40, 41],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe(
      'More directions; fewer call taps',
    )
  })

  it('puts the fewer first when the biggest move is a fall', () => {
    const report = withFigures(fixture(), {
      website: [100, 100],
      calls: [30, 90],
      directions: [140, 100],
      messages: [40, 41],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe(
      'Fewer call taps; more directions',
    )
  })

  it('does not let a big percent on small numbers lead', () => {
    const report = withFigures(fixture(), {
      website: [100, 100],
      calls: [3, 6],
      directions: [50, 51],
      messages: [0, 1],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe(
      'Much like the 28 days before',
    )
  })

  it('says no change when every row is equal', () => {
    const report = withFigures(fixture(), {
      website: [10, 10],
      calls: [5, 5],
      directions: [7, 7],
      messages: [2, 2],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe(
      'No change from the 28 days before',
    )
  })

  it('names only the biggest count when there is no comparison', () => {
    const report = withFigures(fixture({ comparison: 'no_figures' }), {
      website: [12, null],
      calls: [5, null],
      directions: [40, null],
      messages: [1, null],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe('40 directions')
  })

  it('names every action that shares the biggest count', () => {
    const report = withFigures(fixture({ comparison: 'no_figures' }), {
      website: [40, null],
      calls: [5, null],
      directions: [40, null],
      messages: [1, null],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe(
      '40 website visits and 40 directions',
    )
  })

  it('says there are no actions yet when nothing was tapped', () => {
    const report = withFigures(fixture(), {
      website: [0, 0],
      calls: [0, 0],
      directions: [0, 0],
      messages: [0, 0],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe('No actions yet')
  })

  it('speaks each row whole for a screen reader, count first then percent', () => {
    const report = withFigures(fixture(), { website: [12, 9] })
    const website = rows(report).find((row) => row.key === 'website')
    expect(website?.said).toBe('12, 3 more (+33%) than 9 the 28 days before')
  })

  it('reads the band per day when a month is compared with a much longer one', () => {
    const report = withFigures(fixture({ period: '2026-02', compare: '2026-03' }), {
      website: [280, 310],
      calls: [140, 155],
      directions: [280, 310],
      messages: [28, 31],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe(
      'Much like March, day for day',
    )
    expect(googlePerformanceActionsTone(report, rows(report))).toBe('neutral')
    expect(googlePerformanceActionsHint(report, rows(report))).toBe(
      'Actions a day: 26 against 26. Tap a row to see its days.',
    )
  })

  it('prints both lengths under the rows when unequal months are compared', () => {
    expect(googlePerformanceActionsHint(fixture({ period: '2026-10' }))).toBe(
      '31 days against 30: totals, not daily averages. Tap a row to see its days.',
    )
    expect(googlePerformanceActionsHint(fixture())).toBe('Tap a row to see its days.')
  })
})

describe('the actions headline tests the band total as well as each row', () => {
  // Every row up 12 to 23% and ordinary alone, the sum past 2·√(a+b).
  const together = () =>
    withFigures(fixture(), {
      website: [430, 380],
      calls: [150, 130],
      directions: [240, 210],
      messages: [60, 50],
    })

  it('says a little more of everything, with the band total, when no row stands out alone', () => {
    const report = together()
    const answer = googlePerformanceActionsAnswer(report, rows(report))
    expect(answer).toBe('A little more of everything · 880 actions, +110 (+14%)')
  })

  it('says why the rows stay grey while the section is up', () => {
    const report = together()
    expect(googlePerformanceActionsHint(report, rows(report))).toBe(
      'Each alone is an ordinary move; together they are up. Tap a row to see its days.',
    )
  })

  it('keeps Much like when the rows and the total are all ordinary', () => {
    const report = withFigures(fixture(), {
      website: [51, 50],
      calls: [31, 30],
      directions: [21, 20],
      messages: [11, 10],
    })
    expect(googlePerformanceActionsAnswer(report, rows(report))).toBe(
      'Much like the 28 days before',
    )
  })

  const rows = (report: PropertyGooglePerformanceReportV2) =>
    googlePerformanceActionRows(report)
})

describe('different lengths', () => {
  it('leads with the per-day change when the lengths are far apart and both tests agree', () => {
    const report = withFigures(fixture({ period: '2026-03', compare: 'month_before' }), {
      views: [4900, 5200],
    })
    expect(googlePerformanceViewsAnswer(report)).toMatchObject({
      answer: 'About 15% fewer profile views a day than in February',
      tone: 'negative',
    })
  })

  it('says day for day when only the total passes', () => {
    const report = withFigures(fixture({ period: '2026-03', compare: 'month_before' }), {
      views: [5000, 4500],
    })
    expect(googlePerformanceViewsAnswer(report).answer).toBe(
      'Much like February, day for day',
    )
  })

  it('prints the per-day rate beside the totals when one window is more than 10% longer', () => {
    const report = withFigures(fixture({ period: '2026-03', compare: 'month_before' }), {
      views: [4900, 5200],
    })
    expect(googlePerformanceViewsHint(report)).toMatch(
      / A day: [\d,]+ against [\d,]+, −[\d.]+% a day\.$/,
    )
  })

  it('does not add a per-day line for a month and the month before it', () => {
    const report = withFigures(fixture({ period: '2026-10', compare: 'month_before' }), {
      views: [3100, 3000],
    })
    expect(googlePerformanceViewsHint(report)).not.toContain('A day:')
  })
})

describe('the discovery band', () => {
  const split = (
    maps: Pair,
    search: Pair,
    phone: Pair,
    computer: Pair,
  ): PropertyGooglePerformanceReportV2 =>
    withFigures(fixture(), {
      views_maps: maps,
      views_search: search,
      views_phone: phone,
      views_computer: computer,
    })

  it('says where and on what they saw the profile', () => {
    const report = split([700, 700], [300, 300], [800, 800], [200, 200])
    expect(googlePerformanceDiscovery(report).answer).toBe('Mostly on Maps, from phones')
  })

  it('says Search and computers when they lead', () => {
    const report = split([300, 300], [700, 700], [300, 300], [700, 700])
    expect(googlePerformanceDiscovery(report).answer).toBe(
      'Mostly on Search, from computers',
    )
  })

  it('says alike when neither leads', () => {
    const report = split([500, 500], [500, 500], [500, 500], [500, 500])
    expect(googlePerformanceDiscovery(report).answer).toBe('On Search and Maps alike')
  })

  it('names a share that moved three points or more', () => {
    const report = split([600, 500], [400, 500], [500, 500], [500, 500])
    expect(googlePerformanceDiscovery(report).hint).toBe('Maps up from 50%.')
  })

  it('says the same split only when the rounded shares match', () => {
    const same = split([501, 500], [499, 500], [500, 500], [500, 500])
    expect(googlePerformanceDiscovery(same).hint).toBe(
      'The same split as the 28 days before.',
    )
    const near = split([515, 500], [485, 500], [500, 500], [500, 500])
    expect(googlePerformanceDiscovery(near).hint).toBe(
      'Almost the same as the 28 days before: Maps 52% against 50%, phones 50% against 50%.',
    )
  })

  it('gives the counts when there is nothing to compare with', () => {
    const report = fixture({ comparison: 'no_figures' })
    expect(googlePerformanceDiscovery(report).hint).toMatch(
      /^[\d,]+ views on Maps and [\d,]+ on Search\.$/,
    )
  })
})

describe('the Overview tile baseline', () => {
  it('names the shared days when Google is late with recent ones', () => {
    const report = googlePerformanceReportFixture({ lateDays: 3 })
    const change = report.metrics.find((m) => m.key === 'views')?.change ?? null
    expect(googlePerformanceTileBaseline(report, change)).toBe(
      'vs the same 25 days before',
    )
  })

  it('names a single shared day as one day', () => {
    const report = googlePerformanceReportFixture({ lateDays: 27 })
    const change = report.metrics.find((m) => m.key === 'views')?.change ?? null
    expect(change?.matchingDays).toBe(1)
    expect(googlePerformanceTileBaseline(report, change)).toBe('vs the same 1 day before')
    expect(googlePerformanceViewsHint(report)).toMatch(
      / on the 1 day Google has for both, /,
    )
  })

  it('stays plain when every day lines up', () => {
    const report = googlePerformanceReportFixture()
    const change = report.metrics.find((m) => m.key === 'views')?.change ?? null
    expect(googlePerformanceTileBaseline(report, change)).toBe('vs the 28 days before')
  })

  it('names the dates Google has no figures for', () => {
    const report = googlePerformanceReportFixture({ comparison: 'no_figures' })
    expect(plain(googlePerformanceTileNoChange(report))).toBe(
      'Google has no figures for Oct 5 – Nov 1',
    )
  })

  it('says the earlier period did not load when it failed', () => {
    const report = googlePerformanceReportFixture({ comparison: 'failed' })
    expect(googlePerformanceTileNoChange(report)).toMatch(/didn’t load/)
  })
})

describe('naming the previous period', () => {
  it('keeps "the 28 days before" for the default 28 days', () => {
    const report = googlePerformanceReportFixture()
    expect(googlePerformanceBaselineNoun(report)).toBe('the 28 days before')
    expect(googlePerformanceBeforeWords(report)).toBe('the 28 days before')
  })

  it('names the dates for any other length, never "before"', () => {
    const week = googlePerformanceReportFixture({ period: '7d' })
    expect(plain(googlePerformanceBaselineNoun(week))).toBe('Nov 16 – 22')
    expect(plain(googlePerformanceBeforeWords(week))).toBe('in Nov 16 – 22')
    const months = googlePerformanceReportFixture({ period: '91d' })
    expect(googlePerformanceBaselineNoun(months)).not.toMatch(/before/)
    expect(googlePerformanceBeforeWords(months)).not.toMatch(/before/)
  })
})
