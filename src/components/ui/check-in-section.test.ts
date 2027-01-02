import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CheckInSection } from './check-in-section'

const band = (children: ReactNode) =>
  renderToStaticMarkup(
    createElement(CheckInSection, { title: 'Reviews', answer: '12 new', children }),
  )

describe('CheckInSection', () => {
  it.each([
    ['nothing', null],
    ['two conditions that both came out empty', [false, null]],
  ])('gives the answer the whole card beside %s', (_, children) => {
    const markup = band(children)
    expect(markup).not.toContain('grid-template-columns')
    expect(markup).not.toContain('px-4 py-2')
  })

  it('splits the card beside evidence', () => {
    const markup = band([null, createElement('p', { key: 'p' }, 'Evidence')])
    expect(markup).toContain('grid-template-columns')
    expect(markup).toContain('<div class="min-w-0 px-4 py-2"><p>Evidence</p></div>')
  })
})
