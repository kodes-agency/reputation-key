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
  it('can keep a period choice in one named dropdown at every width', () => {
    const html = render({ variant: 'select', label: 'Period' })

    expect(html.match(/role="combobox"/g)).toHaveLength(1)
    expect(html.match(/aria-label="Period"/g)).toHaveLength(1)
    expect(html).not.toContain('role="radiogroup"')
    expect(html).toContain('90 days')
  })

  it('is a segmented control named "Time range" where a row of segments fits', () => {
    const html = render()

    expect(html).toContain('data-slot="segmented-control"')
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-label="Time range"')
    expect(html.match(/role="radio"/g)).toHaveLength(3)
    expect(html).toContain('>All time<')
  })

  it('checks the segment whose value is the range', () => {
    const html = render()

    expect(html.match(/aria-checked="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-checked="true"[^>]*value="90d"/)
  })

  it('draws the segments as tap targets below md', () => {
    const segments = render().match(/<button[^>]*role="radio"[^>]*>/g) ?? []

    expect(segments).toHaveLength(3)
    for (const segment of segments) {
      expect(segment).toContain('max-md:min-h-11')
      expect(segment).toContain('max-md:min-w-11')
    }
  })

  it('shows the segments from sm and a Select below it, never both', () => {
    const html = render()

    expect(html).toMatch(
      /class="[^"]*\bhidden\b[^"]*\bsm:inline-flex\b[^"]*"[^>]*data-slot="segmented-control"|data-slot="segmented-control"[^>]*class="[^"]*\bhidden\b[^"]*\bsm:inline-flex\b/,
    )
    expect(html).toContain('sm:hidden')
    expect(html).toContain('role="combobox"')
  })

  it('names the Select the same as the segments, so the control has one name at any width', () => {
    const html = render({ label: 'Reporting window' })

    expect(html.match(/aria-label="Reporting window"/g)).toHaveLength(2)
    expect(html).not.toContain('aria-label="Time range"')
  })

  it('prints the chosen option in the Select', () => {
    expect(render({ value: 'all' })).toContain('All time')
  })

  it('shows a spinner on the option that was tapped while its range loads, and keeps the chosen one', () => {
    const segments = render({ pendingValue: 'all' })
    const radios = segments.slice(segments.indexOf('role="radiogroup"'))
    const tapped = radios.slice(radios.indexOf('value="all"'))

    expect(tapped).toContain('animate-spin')
    expect(radios.slice(0, radios.indexOf('value="all"'))).not.toContain('animate-spin')
    expect(radios).toContain('aria-checked="true"')
    expect(
      render({ variant: 'select', pendingValue: 'all' }).match(/animate-spin/g),
    ).toHaveLength(1)
  })

  it('shows no spinner when nothing is pending', () => {
    expect(render()).not.toContain('animate-spin')
  })
})
