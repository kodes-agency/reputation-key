import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    className,
    ...rest
  }: {
    children: ReactNode
    className?: string
    'aria-label'?: string
  }) =>
    createElement(
      'a',
      { className, 'aria-label': rest['aria-label'], href: '#' },
      children,
    ),
}))

const { SetupValue } = await import('./property-list-cells')

type Props = Parameters<typeof SetupValue>[0]

function render(props: Partial<Props>): string {
  return renderToStaticMarkup(
    createElement(SetupValue, {
      setup: undefined,
      state: 'ready',
      propertyId: 'prop-1',
      propertyName: 'Hotel Elmwood',
      ...props,
    }),
  )
}

const STEP_IN_PROGRESS: NonNullable<Props['setup']> = {
  completedCount: 5,
  stepCount: 7,
  nextStep: {
    key: 'portal_published',
    section: 'portals',
    status: 'pending',
    asked: false,
  },
  // A portal is optional, so no required step is left here.
  nextRequiredStep: null,
}

describe('setup cell', () => {
  it('keeps the count on one line beside its bar', () => {
    const html = render({ setup: { ...STEP_IN_PROGRESS, stepCount: 8 } })
    expect(html).toMatch(/class="[^"]*whitespace-nowrap[^"]*">5 of 8</)
  })

  it('draws nothing when setup is not read and not being read', () => {
    expect(render({ setup: undefined, state: 'unavailable' })).toBe('')
  })

  it('reserves the two lines the loaded cell has while setup is being read', () => {
    const html = render({ setup: undefined, state: 'loading' })

    // A 20px progress line and a 16px next-step line.
    expect(html).toContain('h-5')
    expect(html).toContain('h-4')
    expect(html).toContain('aria-hidden="true"')
    expect(html.match(/data-slot="skeleton"/g)).toHaveLength(2)
  })

  it('draws the progress line and the next step once it has arrived', () => {
    const html = render({ setup: STEP_IN_PROGRESS })

    expect(html).toContain('5 of 7')
    expect(html).toContain('Next: Publish a portal')
  })

  it('keeps the next step on one line and the whole step in the title and the label', () => {
    const html = render({ setup: STEP_IN_PROGRESS })

    expect(html).toContain('truncate')
    expect(html).toContain('title="Next: Publish a portal"')
    expect(html).toContain('aria-label="Setup 5 of 7 at Hotel Elmwood. Next:')
  })

  it('names the required step that is open, not the optional one', () => {
    const html = render({
      setup: {
        ...STEP_IN_PROGRESS,
        nextRequiredStep: {
          key: 'responsible_manager',
          section: 'people',
          status: 'pending',
          asked: true,
        },
      },
    })

    expect(html).toContain('5 of 7')
    expect(html).toContain('Next: Choose who gets review alerts')
    expect(html).not.toContain('Publish a portal')
  })

  it('is one line when setup is done', () => {
    const html = render({
      setup: { ...STEP_IN_PROGRESS, nextStep: null, nextRequiredStep: null },
    })

    expect(html).toContain('Done')
    expect(html).not.toContain('Next:')
  })
})
