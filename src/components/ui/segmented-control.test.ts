import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SegmentedControl, type SegmentedControlOption } from './segmented-control'

const LANGUAGES: ReadonlyArray<SegmentedControlOption> = [
  { value: 'en', label: 'EN', accessibleLabel: 'English' },
  { value: 'bg', label: 'BG', accessibleLabel: 'Bulgarian' },
  { value: 'es', label: 'ES', accessibleLabel: 'Spanish', disabled: true },
]

function render(value: string): string {
  return renderToStaticMarkup(
    createElement(SegmentedControl, {
      'aria-label': 'Preview language',
      value,
      onValueChange: () => undefined,
      options: LANGUAGES,
    }),
  )
}

describe('SegmentedControl', () => {
  it('is a named radio group with one radio per option', () => {
    const html = render('en')

    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-label="Preview language"')
    expect(html.match(/role="radio"/g)).toHaveLength(3)
  })

  it('is described by the line it names', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl, {
        'aria-label': 'Paper size',
        'aria-describedby': 'paper-note',
        value: 'en',
        onValueChange: () => undefined,
        options: LANGUAGES,
      }),
    )

    expect(html).toContain('aria-describedby="paper-note"')
    expect(render('en')).not.toContain('aria-describedby')
  })

  it('checks exactly the option whose value is selected', () => {
    const html = render('bg')

    expect(html.match(/aria-checked="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-checked="true"[^>]*value="bg"/)
    expect(html).toMatch(/aria-checked="false"[^>]*value="en"/)
  })

  it('names each segment with its short label followed by its full name', () => {
    const html = render('en')

    expect(html).toContain('aria-label="EN English"')
    expect(html).toContain('aria-label="BG Bulgarian"')
  })

  it('disables an option that cannot be picked', () => {
    const html = render('en')

    expect(html).toMatch(/disabled=""[^>]*value="es"|value="es"[^>]*disabled=""/)
  })

  it('draws an option’s picture before its label, leaving the name to the label', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl, {
        'aria-label': 'Orientation',
        value: 'upright',
        onValueChange: () => undefined,
        options: [
          {
            value: 'upright',
            label: 'Upright',
            icon: createElement('svg', { 'aria-hidden': true, 'data-icon': 'upright' }),
          },
          { value: 'wide', label: 'Wide' },
        ],
      }),
    )

    expect(html).toMatch(/<svg aria-hidden="true" data-icon="upright"><\/svg>Upright/)
    expect(html).not.toContain('aria-label="Upright')
  })

  it('gives a segment its title, the words a pointer reads over a picture', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl, {
        'aria-label': 'Row spacing',
        value: 'roomy',
        onValueChange: () => undefined,
        options: [
          { value: 'roomy', label: '', title: 'Roomy rows' },
          { value: 'compact', label: '' },
        ],
      }),
    )

    expect(html.match(/title="/g)).toHaveLength(1)
    expect(html).toContain('title="Roomy rows"')
  })

  it('adds no aria-label to an option with no separate accessible name', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl, {
        'aria-label': 'Range',
        value: '30',
        onValueChange: () => undefined,
        options: [{ value: '30', label: '30 days' }],
      }),
    )

    expect(html).not.toContain('aria-label="30')
    expect(html).toContain('>30 days<')
  })

  it('draws the chosen segment as the boards do: card white, a control-grade ring, a drop', () => {
    const html = render('en')

    expect(html).toContain('data-[state=checked]:bg-card')
    expect(html).toContain(
      'data-[state=checked]:shadow-[0_0_0_1px_var(--border-control),0_1px_2px_rgb(0_0_0/0.1)]',
    )
    expect(html).toContain('dark:data-[state=checked]:bg-input/30')
    expect(html).not.toContain('data-[state=checked]:bg-background')
  })

  it('leaves the arrow orientation to the radio-group default so Up and Down move the choice too', () => {
    expect(render('en')).not.toContain('aria-orientation')
  })

  it('is a 26px chip from md and a 44px target below it, so the segment is what a thumb hits', () => {
    const html = render('en')

    expect(html).toContain('h-[26px]')
    expect(html).toContain('max-md:min-h-11')
    expect(html).toContain('max-md:min-w-11')
  })

  it('can be named by a visible label instead of an aria-label', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl, {
        'aria-labelledby': 'print-side-label',
        value: 'front',
        onValueChange: () => undefined,
        options: [{ value: 'front', label: 'Front' }],
      }),
    )

    expect(html).toContain('aria-labelledby="print-side-label"')
    expect(html).not.toContain('aria-label=')
  })
})
