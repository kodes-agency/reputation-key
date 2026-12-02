// "Pick a month…" in Compare with: the month grid with each month that cannot be
// compared with disabled and its reason, the picked month named in the control,
// and the selection a pick leads to (ADR 0050 §10, amended 2026-12-02).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { firstPartyPeriodProfile } from '#/shared/domain/period/period-profile'
import { monthGridYears } from './month-picker'
import { PeriodControl, type PeriodControlProps } from './period-control'
import {
  compareMonthGrid,
  periodCompareOptions,
  periodSelectionAfter,
} from './period-control-words'

const THROUGH = '2026-11-29'
const LONG = firstPartyPeriodProfile(24)
const DEFAULTS = LONG.defaultCompare

const render = (props: Partial<PeriodControlProps> = {}) =>
  renderToStaticMarkup(
    createElement(PeriodControl, {
      period: '2026-10',
      compare: '2026-08',
      throughLocalDate: THROUGH,
      profile: LONG,
      onChange: () => undefined,
      ...props,
    }),
  )

describe('compareMonthGrid', () => {
  it('disables the month being looked at and the month in progress, with their reasons', () => {
    const grid = compareMonthGrid('2026-10', THROUGH, LONG)
    expect(grid.disabledMonths).toEqual([
      { month: '2026-10', reason: 'This is the month you are looking at' },
      { month: '2026-11', reason: 'Still in progress: pick it once the month ends' },
    ])
    expect(grid.latest).toBe('2026-11')
    expect(grid.latestInProgress).toBe(true)
  })

  it('disables a month wholly before counting began, and keeps one that began part-way', () => {
    const grid = compareMonthGrid('2026-10', THROUGH, LONG, '2026-07-14')
    const reasons = Object.fromEntries(
      grid.disabledMonths.map((m) => [m.month, m.reason]),
    )
    expect(reasons['2026-06']).toBe('Not counted before Jul 14')
    expect(reasons['2026-07']).toBeUndefined()
  })

  it('reaches as far back as the source keeps, and names that limit', () => {
    const grid = compareMonthGrid('2026-10', THROUGH, firstPartyPeriodProfile(6))
    expect(grid.earliest).toBe('2026-06')
    expect(grid.earliestReason).toBe('Kept for 6 months')
  })

  it('draws as a month grid with every disabled month and its reason', () => {
    const grid = compareMonthGrid('2026-10', THROUGH, LONG)
    const cells = monthGridYears({ ...grid, value: '2026-08' })[0]?.cells ?? []
    expect(cells.find((cell) => cell.value === '2026-10')).toMatchObject({
      disabled: true,
      reason: 'This is the month you are looking at',
    })
    expect(cells.find((cell) => cell.value === '2026-08')).toMatchObject({
      disabled: false,
      chosen: true,
    })
    expect(cells.find((cell) => cell.value === '2026-12')).toMatchObject({
      disabled: true,
      reason: 'Has not started',
    })
  })

  it('has no grid for a preset, which keeps previous and last year', () => {
    const outcome = periodCompareOptions('28d', THROUGH, LONG, null, '2026-08')
    expect(outcome.map((option) => option.value)).toEqual(['previous', 'last_year'])
  })
})

describe('the picked month in Compare with', () => {
  it('lists the picked month last, naming its dates', () => {
    const options = periodCompareOptions('2026-10', THROUGH, LONG, null, '2026-08')
    expect(options.map((option) => option.value)).toEqual([
      'month_before',
      'last_year',
      '2026-08',
    ])
    expect(options.at(-1)).toMatchObject({
      label: 'August 2026',
      dates: 'Aug 1 – Aug 31',
      disabled: false,
    })
  })

  it('does not list the month before as a picked month', () => {
    const options = periodCompareOptions('2026-10', THROUGH, LONG, null, '2026-09')
    expect(options.map((option) => option.value)).toEqual(['month_before', 'last_year'])
  })

  it('names the picked month and the two windows in the control', () => {
    const html = render()
    expect(html).toContain('August 2026')
    expect(html).toContain('Aug 1 – Aug 31')
    expect(html).toContain('Oct 1 – Oct 31')
  })

  it('names a later month and both lengths when they differ', () => {
    const html = render({ period: '2026-08', compare: '2026-09' })
    expect(html).toContain('September 2026')
    expect(html).toContain('31 days against 30')
  })

  it('reads a month that cannot be compared with as the default comparison', () => {
    const html = render({ compare: '2026-11' })
    expect(html).toContain('The month before')
    expect(html).not.toContain('November 2026')
  })
})

describe('the selection after a pick', () => {
  it('keeps a picked month when the period changes and it still fits', () => {
    expect(
      periodSelectionAfter(
        { period: '2026-10', compare: '2026-06' },
        { period: '2026-09' },
        DEFAULTS,
      ),
    ).toEqual({ period: '2026-09', compare: '2026-06' })
  })

  it('writes the month before the period as month_before', () => {
    expect(
      periodSelectionAfter(
        { period: '2026-10', compare: 'off' },
        { compare: '2026-09' },
        DEFAULTS,
      ),
    ).toEqual({ period: '2026-10', compare: 'month_before' })
    // A picked month that a new period makes "the month before" is written the same way.
    expect(
      periodSelectionAfter(
        { period: '2026-10', compare: '2026-06' },
        { period: '2026-07' },
        DEFAULTS,
      ).compare,
    ).toBe('month_before')
  })

  it('goes to the default when the picked month becomes the period, or the period a preset', () => {
    expect(
      periodSelectionAfter(
        { period: '2026-10', compare: '2026-08' },
        { period: '2026-08' },
        DEFAULTS,
      ),
    ).toEqual({ period: '2026-08', compare: 'month_before' })
    expect(
      periodSelectionAfter(
        { period: '2026-10', compare: '2026-08' },
        { period: '28d' },
        DEFAULTS,
      ),
    ).toEqual({ period: '28d', compare: 'previous' })
  })
})
