// The setup questions as the server sends them, with one answer per property: each
// property's select names its own pick before any code has loaded.
import { createElement, type ComponentProps, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Questionnaire } from '#/components/ui/questionnaire'
import { selectValues } from '#/shared/testing/select-values'
import type { SetupPropertyFacts } from './setup-plan'
import { SetupInboxStartQuestion } from './setup-inbox-start-question'
import { SetupLanguageQuestion } from './setup-language-question'
import { SetupManagerQuestion } from './setup-manager-question'

const property = (propertyId: string, propertyName: string): SetupPropertyFacts => ({
  propertyId,
  propertyName,
  publicDisplayName: propertyName,
  publicDisplayNameConfirmed: false,
  countryCode: 'GB',
  replyLanguage: null,
  aiDecided: false,
  managerIds: [],
  eligibleManagerIds: ['mira', 'theo'],
  replyVoiceConfigured: false,
})
const properties = [property('spa', 'Harbor Spa'), property('bar', 'Harbor Bar')]
const shared = { properties, disabled: false, onAnswerChange: vi.fn() }
const members: ComponentProps<typeof SetupManagerQuestion>['members'] = new Map([
  ['mira', { userId: 'mira', name: 'Mira Admin', email: 'mira@example.com' }],
  ['theo', { userId: 'theo', name: 'Theo Manager', email: 'theo@example.com' }],
])

const chosenIn = (question: ReactElement) =>
  selectValues(renderToStaticMarkup(createElement(Questionnaire, null, question)))

describe('the answer of each property in server markup', () => {
  it('names how far back each Inbox goes', () => {
    const chosen = chosenIn(
      createElement(SetupInboxStartQuestion, {
        ...shared,
        answer: {
          applyToAll: false,
          history: '30_days',
          overrides: { bar: 'all' },
        },
      }),
    )
    expect(chosen).toEqual(['Last 30 days', 'All reviews'])
  })

  it('names the language of each property', () => {
    const chosen = chosenIn(
      createElement(SetupLanguageQuestion, {
        ...shared,
        answer: {
          kind: 'chosen',
          applyToAll: false,
          language: 'en-Latn',
          overrides: { bar: 'es-Latn' },
        },
      }),
    )
    expect(chosen).toEqual(['English', 'Spanish'])
  })

  it('names who hears about each property', () => {
    const chosen = chosenIn(
      createElement(SetupManagerQuestion, {
        ...shared,
        members,
        answer: { applyToAll: false, managerIds: ['mira'], overrides: { bar: ['theo'] } },
      }),
    )
    expect(chosen).toEqual(['Same as above', 'Theo Manager'])
  })
})
