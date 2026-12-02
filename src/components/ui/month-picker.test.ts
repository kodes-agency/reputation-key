// The month grid: which months are offered, which are disabled and why, and how
// the keyboard moves through them.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  MonthGrid,
  monthGridMove,
  monthGridReasons,
  monthGridYears,
  type MonthGridProps,
} from './month-picker'

const WINDOW = {
  earliest: '2025-05',
  latest: '2026-11',
  earliestReason: 'More than 18 months back',
} as const

const years = (value: string | null = null) =>
  monthGridYears({ ...WINDOW, value, latestInProgress: true })

describe('monthGridYears', () => {
  it('lists the newest year first, twelve months a year, January to December', () => {
    const grid = years()

    expect(grid.map((year) => year.year)).toEqual([2026, 2025])
    expect(grid.every((year) => year.cells.length === 12)).toBe(true)
    expect(grid[0]?.cells[0]?.value).toBe('2026-01')
    expect(grid[0]?.cells[11]?.value).toBe('2026-12')
  })

  it('disables the months before the look-back with the reason', () => {
    expect(years()[1]?.cells[3]).toMatchObject({
      value: '2025-04',
      disabled: true,
      reason: 'More than 18 months back',
    })
    expect(years()[1]?.cells[4]).toMatchObject({ value: '2025-05', disabled: false })
  })

  it('disables the months a page names, each with its own reason', () => {
    const grid = monthGridYears({
      ...WINDOW,
      value: null,
      disabledMonths: [
        { month: '2026-10', reason: 'This is the month you are looking at' },
        { month: '2026-11', reason: 'Still in progress: pick it once the month ends' },
      ],
    })
    expect(grid[0]?.cells[9]).toMatchObject({
      value: '2026-10',
      disabled: true,
      reason: 'This is the month you are looking at',
    })
    expect(grid[0]?.cells[10]).toMatchObject({ disabled: true, soFar: false })
    expect(grid[0]?.cells[10]?.name).toContain('not available: Still in progress')
    expect(grid[0]?.cells[8]).toMatchObject({ value: '2026-09', disabled: false })
  })

  it('disables the months that have not started', () => {
    expect(years()[0]?.cells[11]).toMatchObject({
      value: '2026-12',
      disabled: true,
      reason: 'Has not started',
    })
    expect(years()[0]?.cells[10]).toMatchObject({ value: '2026-11', disabled: false })
  })

  it('marks the month in progress and the chosen month', () => {
    const grid = years('2026-03')

    expect(grid[0]?.cells[10]).toMatchObject({ soFar: true, chosen: false })
    expect(grid[0]?.cells[2]).toMatchObject({ chosen: true, soFar: false })
  })

  it('does not call the latest month "so far" when it is complete', () => {
    const grid = monthGridYears({ ...WINDOW, value: null, latestInProgress: false })

    expect(grid[0]?.cells[10]?.soFar).toBe(false)
  })

  it('names each month in full for assistive technology, with its state', () => {
    const cells = years('2026-03').flatMap((year) => year.cells)

    expect(cells.find((cell) => cell.value === '2026-11')?.name).toBe(
      'November 2026, so far',
    )
    expect(cells.find((cell) => cell.value === '2025-01')?.name).toBe(
      'January 2025, not available: More than 18 months back',
    )
  })
})

describe('monthGridReasons', () => {
  const grid = (disabledMonths: { month: string; reason: string }[]) =>
    monthGridYears({ ...WINDOW, value: null, shownMonth: '2026-10', disabledMonths })

  it('says why each greyed month is greyed, with the viewed month marked', () => {
    const lines = monthGridReasons(
      grid([
        { month: '2026-10', reason: 'This is the month you are looking at' },
        { month: '2026-11', reason: 'Still in progress' },
      ]),
    )

    expect(lines).toContainEqual({
      months: 'October 2026',
      reason: 'This is the month you are looking at',
    })
    expect(lines).toContainEqual({ months: 'November 2026', reason: 'Still in progress' })
    expect(lines.at(-1)).toEqual({ months: 'December 2026', reason: 'Has not started' })
    expect(grid([])[0]?.cells[9]).toMatchObject({ shown: true })
  })

  it('folds the months before the first pickable one into one line', () => {
    const lines = monthGridReasons(grid([]))

    expect(lines[0]).toEqual({
      months: 'Before May 2025',
      reason: 'More than 18 months back',
    })
    expect(lines.filter((line) => line.reason.startsWith('More than'))).toHaveLength(1)
  })
})

describe('monthGridMove', () => {
  const COUNT = 24

  it('moves a month with the side arrows and a row of six with the vertical ones', () => {
    expect(monthGridMove(COUNT, 5, 'ArrowRight')).toBe(6)
    expect(monthGridMove(COUNT, 5, 'ArrowLeft')).toBe(4)
    expect(monthGridMove(COUNT, 5, 'ArrowDown')).toBe(11)
    expect(monthGridMove(COUNT, 11, 'ArrowUp')).toBe(5)
  })

  it('stops at the ends rather than wrapping', () => {
    expect(monthGridMove(COUNT, 0, 'ArrowLeft')).toBe(0)
    expect(monthGridMove(COUNT, COUNT - 1, 'ArrowRight')).toBe(COUNT - 1)
    expect(monthGridMove(COUNT, 20, 'ArrowDown')).toBe(20)
  })

  it('jumps to the start and end of the row with Home and End', () => {
    expect(monthGridMove(COUNT, 8, 'Home')).toBe(6)
    expect(monthGridMove(COUNT, 8, 'End')).toBe(11)
  })

  it('ignores every other key', () => {
    expect(monthGridMove(COUNT, 3, 'a')).toBeNull()
  })
})

describe('MonthGrid', () => {
  const render = (props: Partial<MonthGridProps> = {}) =>
    renderToStaticMarkup(
      createElement(MonthGrid, {
        ...WINDOW,
        value: '2026-10',
        onValueChange: () => undefined,
        ...props,
      }),
    )

  it('is a group of buttons, one pressed, with one tab stop on the chosen month', () => {
    const html = render()

    expect(html).toContain('role="group"')
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).toContain('aria-label="October 2026"')
  })

  it('never puts the tab stop on a month that cannot be picked', () => {
    const html = render({
      value: null,
      shownMonth: '2026-10',
      disabledMonths: [{ month: '2026-11', reason: 'Still in progress' }],
    })

    const stop = html.match(/<button[^>]*tabindex="0"[^>]*>/)?.[0] ?? ''

    expect(stop).toContain('data-month="2026-10"')
    expect(html).toContain('viewing')
  })

  it('puts the tab stop on the month in progress when nothing is chosen', () => {
    const html = render({ value: null })
    const stop = /<button[^>]*tabindex="0"[^>]*>/.exec(html)?.[0] ?? ''

    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(stop).toContain('November 2026, so far')
  })

  it('keeps a disabled month focusable and says why, so the reason is reachable', () => {
    const html = render()

    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('not available: More than 18 months back')
    expect(html).not.toMatch(/<button[^>]*\sdisabled/)
  })

  it('prints the year over each row of months', () => {
    const html = render()

    expect(html).toContain('>2026<')
    expect(html).toContain('>2025<')
  })
})
