import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RangeControl, type RangeOption } from './range-control'

const OPTIONS: ReadonlyArray<RangeOption<'30d' | '90d' | 'all'>> = [
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
]

function render(extra: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    createElement(RangeControl<'30d' | '90d' | 'all'>, {
      value: '90d',
      onValueChange: () => undefined,
      options: OPTIONS,
      ...extra,
    }),
  )
}

describe('RangeControl', () => {
  it('is one Select with a calendar icon at every width, not a row of segments', () => {
    const html = render()

    expect(html.match(/role="combobox"/g)).toHaveLength(1)
    expect(html).not.toContain('role="radiogroup"')
    expect(html).toContain('lucide-calendar-days')
    expect(html).toContain('90 days')
  })

  it('names the Select', () => {
    const html = render({ label: 'Reporting window' })

    expect(html.match(/aria-label="Reporting window"/g)).toHaveLength(1)
    expect(html).not.toContain('aria-label="Time range"')
  })

  it('prints the chosen option in the Select', () => {
    expect(render({ value: 'all' })).toContain('All time')
  })

  it('puts a spinner in place of the calendar icon while a choice loads', () => {
    const html = render({ pendingValue: 'all' })

    expect(html.match(/animate-spin/g)).toHaveLength(1)
    expect(html).not.toContain('lucide-calendar-days')
    expect(html).toContain('90 days')
    expect(html).not.toContain('All time')
  })

  it('shows no spinner when nothing is pending', () => {
    expect(render()).not.toContain('animate-spin')
  })
})
