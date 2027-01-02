import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RatingQuestionField } from './rating-question-field'

const hintOf = (businessFamily: 'lodging' | null) =>
  renderToStaticMarkup(
    createElement(RatingQuestionField, {
      scope: 'property',
      question: null,
      hasLayout: true,
      businessFamily,
      onChange: () => {},
    }),
  )

describe('the question hint of a property that has chosen none', () => {
  it('suggests the question of its kind of business', () => {
    expect(hintOf('lodging')).toContain(
      'Customers see “How was your experience?” now. Suggested for this property: How was your stay?',
    )
  })

  it('suggests nothing when that is the question customers already see', () => {
    const hint = hintOf(null)
    expect(hint).toContain('Customers see “How was your experience?” now.')
    expect(hint).not.toContain('Suggested')
  })
})
