import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { selectValues } from '#/shared/testing/select-values'
import { mockAction } from '../../../../../.storybook/mocks/mock-action'
import { PropertyReplyLanguageCard } from './property-reply-language-card'

const chosen = (defaultReplyLanguage: string | null) =>
  selectValues(
    renderToStaticMarkup(
      createElement(PropertyReplyLanguageCard, {
        property: { id: 'property-1', name: 'Harbor Hotel', defaultReplyLanguage },
        updateProperty: mockAction(),
      }),
    ),
  )

describe('the reply language of a property, as the server sends it', () => {
  it('names the saved language', () => {
    expect(chosen('es-Latn')).toEqual(['Spanish (Latin)'])
  })

  it('says when none is configured', () => {
    expect(chosen(null)).toEqual(['Not configured'])
  })
})
