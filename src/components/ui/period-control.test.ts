// The shared period control under a profile that is not Google's: it names what
// the profile says, offers the months the profile reaches, and disables last
// year with the profile's own reason. The Google wording and dates are pinned by
// `integration/performance/ui/google-performance-period-control.test.ts`.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { firstPartyPeriodProfile } from '#/shared/domain/period/period-profile'
import { PeriodControl, type PeriodControlProps } from './period-control'
import {
  periodCompareOptions,
  periodOptions,
  periodSelectionAfter,
  periodSelectionWithSwitch,
} from './period-control-words'

const THROUGH = '2026-11-29'
const SHORT = firstPartyPeriodProfile(6)
const LONG = firstPartyPeriodProfile(24)

const render = (props: Partial<PeriodControlProps> = {}) =>
  renderToStaticMarkup(
    createElement(PeriodControl, {
      period: '28d',
      compare: 'previous',
      throughLocalDate: THROUGH,
      profile: LONG,
      onChange: () => undefined,
      ...props,
    }),
  )

describe('PeriodControl', () => {
  it('is one "Time range" button at every width, not a row of segments', () => {
    const html = render()
    expect(html).toContain('aria-label="Period"')
    expect(html.match(/aria-label="Time range: 28 days\. Change"/g)).toHaveLength(1)
    expect(html).not.toContain('role="radiogroup"')
  })

  it('names both periods in one line while comparing', () => {
    expect(render()).toContain(
      '<b class="font-semibold text-foreground">Nov 2 – 29</b> against Oct 5 – Nov 1',
    )
  })

  it('names the comparison it was given with its dates', () => {
    expect(render()).toContain('Previous period')
    expect(render()).toContain('Oct 5 – Nov 1')
  })

  it('keeps naming the shown period while another loads', () => {
    const html = render({ pending: { period: '91d', compare: 'previous' } })
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('28 days')
  })
})

describe('period words under a profile', () => {
  it('disables last year with the profile reason until a year of history exists', () => {
    const short = periodCompareOptions('28d', THROUGH, SHORT)
    expect(short.find((option) => option.value === 'last_year')).toMatchObject({
      disabled: true,
      dates: null,
      reason: 'More than 6 months back',
    })
    const long = periodCompareOptions('28d', THROUGH, LONG)
    expect(long.find((option) => option.value === 'last_year')).toMatchObject({
      disabled: false,
      dates: 'Nov 3 – 30, 2025',
    })
  })

  it('disables last year with its own reason when the data began recently', () => {
    const options = periodCompareOptions('28d', THROUGH, LONG, '2026-08-29')
    expect(options.find((option) => option.value === 'last_year')).toMatchObject({
      disabled: true,
      dates: null,
      reason: 'A year of history does not exist yet',
    })
    expect(options.find((option) => option.value === 'previous')?.disabled).toBe(false)
  })

  it('names the look-back, not a missing year, for a previous period it cannot reach', () => {
    const options = periodCompareOptions('2025-01', THROUGH, SHORT, '2020-01-01')
    expect(options.every((option) => option.disabled)).toBe(true)
    expect(options.map((option) => option.reason)).toEqual(
      Array(options.length).fill('More than 6 months back'),
    )
  })

  it('disables last year for a source that never has one', () => {
    const options = periodCompareOptions('2026-10', THROUGH, { ...LONG, lastYear: false })
    expect(options.find((option) => option.value === 'last_year')?.disabled).toBe(true)
    expect(options.find((option) => option.value === 'month_before')?.disabled).toBe(
      false,
    )
  })

  it('words the presets with the dates up to the day the source covers', () => {
    expect(periodOptions('2026-11-30', LONG)[0]?.dates).toBe('Nov 24 – 30')
  })

  it('opens a period on the profile default when the comparison no longer fits', () => {
    const defaults = { preset: 'last_year', month: 'month_before' } as const
    expect(
      periodSelectionAfter(
        { period: '2026-10', compare: 'month_before' },
        { period: '7d' },
        defaults,
      ),
    ).toEqual({ period: '7d', compare: 'last_year' })
  })
})

describe('the Compare switch', () => {
  const DEFAULTS = LONG.defaultCompare

  it('is off and prints no dates when the comparison is off', () => {
    const html = render({ compare: 'off' })
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/)
    expect(html).not.toContain('Compare with')
    expect(html).not.toContain('Previous period')
    expect(html).not.toContain('Nov 2 – 29')
  })

  it('is on and shows the comparison with its dates when comparing', () => {
    const html = render({ compare: 'last_year' })
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/)
    expect(html).toContain('Same weekdays last year')
    expect(html).toContain('Nov 3 – 30, 2025')
  })

  it('turns on to the period default comparison and off to off', () => {
    expect(
      periodSelectionWithSwitch({ period: '28d', compare: 'off' }, true, DEFAULTS),
    ).toEqual({ period: '28d', compare: 'previous' })
    expect(
      periodSelectionWithSwitch({ period: '2026-10', compare: 'off' }, true, DEFAULTS),
    ).toEqual({ period: '2026-10', compare: 'month_before' })
    expect(
      periodSelectionWithSwitch({ period: '28d', compare: 'last_year' }, false, DEFAULTS),
    ).toEqual({ period: '28d', compare: 'off' })
  })

  it('keeps comparing off when another period is picked', () => {
    expect(
      periodSelectionAfter(
        { period: '28d', compare: 'off' },
        { period: '2026-10' },
        DEFAULTS,
      ),
    ).toEqual({ period: '2026-10', compare: 'off' })
  })
})
