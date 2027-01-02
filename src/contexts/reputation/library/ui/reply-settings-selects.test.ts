// The selects of the reply settings as the server sends them: each names its saved
// choice before any code has loaded.
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import { EMPTY_SCENARIO_STATE } from '#/shared/reply-library/scenario-settings'
import { selectValues } from '#/shared/testing/select-values'
import type { EffectiveScenarioChoice } from '../scenario-voice.contracts'
import { AccountVoiceFields } from './account-voice-fields'
import { ReplyScenarioSummary } from './reply-scenario-summary'
import { ScenarioSelector } from './reply-scenario-selector'
import { ReplyVoiceFields } from './reply-voice-fields'
import { initialVoiceDraft } from './reply-voice-model'

const draft = {
  ...initialVoiceDraft(resolveVoice(BUILTIN_REPLY_VOICE, null, null)),
  positiveGreeting: 'hi',
  negativeGreeting: 'dear',
  visitWordKey: 'meal',
} as const

const choice = (rating: number): EffectiveScenarioChoice => ({
  rating,
  scope: { scenario: 'money', language: 'en-Latn', topic: 'base' },
  namePlacement: null,
  mode: 'refine',
  style: {
    register: 'formal',
    detail: 'specific',
    opening: 'regret',
    order: 'issue_first',
    length: { min: 15, max: 40 },
    variety: true,
  },
  parts: { greeting: null, contact: null, signature: null, closing: null, emoji: null },
})

const situation = (marks: ComponentProps<typeof ScenarioSelector>['marks']) =>
  selectValues(
    renderToStaticMarkup(
      createElement(ScenarioSelector, {
        scope: { scenario: 'complaint', language: 'all', topic: 'parking' },
        prospective: EMPTY_SCENARIO_STATE,
        marks,
        exampleLanguage: null,
        disabled: false,
        onSelect: vi.fn(),
      }),
    ),
  )

describe('the reply settings in server markup', () => {
  it('names the two greetings of the account voice', () => {
    const html = renderToStaticMarkup(
      createElement(AccountVoiceFields, {
        state: { draft, saved: draft, setDraft: vi.fn(), markSaved: vi.fn() },
        pending: false,
      }),
    )
    expect(selectValues(html)).toEqual(['Hi', 'Dear'])
  })

  it('names the visit word of a property once its options are open', () => {
    const html = renderToStaticMarkup(
      createElement(ReplyVoiceFields, {
        draft,
        saved: draft,
        signingName: 'Harbor Hotel',
        pending: false,
        change: vi.fn(),
        // A refused emoji set keeps "More options" open.
        emojiInvalid: true,
        wording: null,
      }),
    )
    expect(selectValues(html)).toEqual(['meal'])
  })

  it('names the situation with its mark, and the subject', () => {
    const none = new Set<never>()
    expect(situation({ customised: none, changed: none })).toEqual([
      'Complaint',
      'Parking',
    ])
    expect(situation({ customised: new Set(['complaint']), changed: none })).toEqual([
      'Complaint · customized',
      'Parking',
    ])
  })

  it('names what a manager looks at', () => {
    const html = renderToStaticMarkup(
      createElement(ReplyScenarioSummary, { choices: [choice(5), choice(1)] }),
    )
    expect(selectValues(html)).toEqual(['Billing dispute', 'English', '5 stars'])
  })
})
