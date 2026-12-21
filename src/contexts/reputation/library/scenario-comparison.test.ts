import { describe, expect, it } from 'vitest'
import {
  BUILTIN_REPLY_VOICE,
  resolveVoice,
  type ReplyVoiceOverride,
} from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  voiceDetailSchema,
  type ScenarioRow,
} from '#/shared/reply-library/scenario-settings'
import {
  compareScenarioVoices,
  effectiveScenarioChoices,
} from './scenario-comparison.server'

function compare(rows: ScenarioRow[], override: ReplyVoiceOverride | null = null) {
  const voice = resolveVoice(BUILTIN_REPLY_VOICE, override, null)
  return compareScenarioVoices({
    before: EMPTY_SCENARIO_STATE,
    after: { ...EMPTY_SCENARIO_STATE, rows },
    changed: true,
    facts: { propertyName: 'Pier House', languageTag: 'en-Latn' },
    voice,
  })
}
const money: ScenarioRow = {
  scenario: 'money',
  topic: 'base',
  language: 'en-Latn',
  settings: { register: 'conversational' },
}
describe('manual review with the real local wording', () => {
  it('lets managers inspect the effective defaults even before the first property change', () => {
    const voice = resolveVoice(BUILTIN_REPLY_VOICE, null, null)
    const defaults = effectiveScenarioChoices(EMPTY_SCENARIO_STATE, voice, 'Pier House')
    const choices = defaults.filter(
      ({ scope, rating }) => scope.language === 'en-Latn' && rating === 5,
    )
    expect(choices.find(({ scope }) => scope.scenario === 'money')).toMatchObject({
      style: { register: 'formal', opening: 'regret' },
      parts: { contact: null, emoji: null },
    })
    expect(choices.find(({ scope }) => scope.scenario === 'praise')).toMatchObject({
      style: { register: 'neutral', opening: 'thanks' },
      namePlacement: 'greeting',
    })
    expect(choices.every(({ scope }) => scope.topic === 'base')).toBe(true)
  })

  it('never tells managers that a guest name will appear under privacy mode', () => {
    const privacy = resolveVoice(BUILTIN_REPLY_VOICE, null, {
      overriddenFields: ['privacyMode'],
      privacyMode: true,
    })
    const choices = effectiveScenarioChoices(
      {
        ...EMPTY_SCENARIO_STATE,
        rows: [{ ...money, scenario: 'praise', settings: { useFirstName: true } }],
      },
      privacy,
      'Pier House',
    )
    expect(choices.length).toBeGreaterThan(0)
    expect(choices.every((choice) => choice.namePlacement === null)).toBe(true)
  })

  it('shows a direct all-language assignment even when every language has its own omission', () => {
    const detail = voiceDetailSchema.parse({
      id: 'new-gm',
      kind: 'signer',
      revision: 1,
      label: 'Duty manager',
      forms: { all: { title: 'Manager' } },
    })
    const rows: ScenarioRow[] = (['en-Latn', 'es-Latn', 'bg-Cyrl'] as const).map(
      (language) => ({ ...money, language, settings: { signature: { action: 'omit' } } }),
    )
    const before = { ...EMPTY_SCENARIO_STATE, details: [detail], rows }
    const result = compareScenarioVoices({
      before,
      after: {
        ...before,
        rows: [
          ...rows,
          {
            ...money,
            language: 'all',
            settings: { signature: { action: 'use', value: detail.id } },
          },
        ],
      },
      changed: true,
      facts: { propertyName: 'Pier House', languageTag: null },
      voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    })
    expect(result).toMatchObject({
      status: 'ready',
      comparison: {
        impacts: [
          {
            storedOnly: true,
            scope: { language: 'all' },
            fields: [
              { field: 'signature', after: expect.stringContaining('Duty manager') },
            ],
          },
        ],
        examples: [],
      },
    })
  })
  it('treats a quiet contact as a value, even if the domain contains the word next', () => {
    const value = 'returns@next.com'
    const detail = voiceDetailSchema.parse({
      id: 'new-office',
      kind: 'contact',
      revision: 1,
      label: 'Office',
      forms: { all: value },
    })
    const result = compareScenarioVoices({
      before: EMPTY_SCENARIO_STATE,
      after: {
        ...EMPTY_SCENARIO_STATE,
        details: [detail],
        rows: [{ ...money, settings: { contact: { action: 'use', value: detail.id } } }],
      },
      changed: true,
      facts: { propertyName: 'Pier House', languageTag: null },
      voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    })
    if (result.status !== 'ready') throw new Error(result.message)
    expect(
      result.comparison.examples.find((e) => e.scope.topic === 'base' && e.rating === 5)
        ?.reply,
    ).toContain(value)
  })
  it('keeps the approved invitation when a property has no legacy closing', () => {
    const result = compare(
      [
        {
          ...money,
          scenario: 'praise',
          settings: { closing: { action: 'use', value: 'return' } },
        },
      ],
      {
        overriddenFields: [],
        localized: { 'en-Latn': { closings: { positiveText: [] } } },
      },
    )
    if (result.status !== 'ready') throw new Error('Expected the setting to be available')
    expect(
      result.comparison.examples.find((e) => e.scope.topic === 'base' && e.rating === 5)
        ?.reply,
    ).toContain('see you again')
  })
  it('requires an approved contact line for a written reply without a clear issue', () => {
    const detail = voiceDetailSchema.parse({
      id: 'new-office',
      kind: 'contact',
      revision: 1,
      label: 'Office',
      forms: { all: 'desk@example.com' },
    })
    const check = (language: ScenarioRow['language'], scenario: 'money' | 'praise') =>
      compareScenarioVoices({
        before: EMPTY_SCENARIO_STATE,
        after: {
          ...EMPTY_SCENARIO_STATE,
          details: [detail],
          rows: [
            {
              ...money,
              language,
              scenario,
              settings: { contact: { action: 'use', value: detail.id } },
            },
          ],
        },
        changed: true,
        facts: { propertyName: 'Pier House', languageTag: 'es-Latn-MX' },
        voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
      })
    expect(check('es-Latn', 'praise')).toMatchObject({
      status: 'invalid',
      message: expect.stringMatching(/approved contact.*Spanish/iu),
    })
    expect(check('en-Latn', 'praise').status).toBe('ready')
    expect(check('es-Latn', 'money').status).toBe('ready')
  })
  it('requires an answer without a guest name, even when the named sample happens to fit', () => {
    expect(
      compare([
        {
          scenario: 'stars_4_5',
          topic: 'base',
          language: 'en-Latn',
          settings: {
            register: 'conversational',
            useFirstName: true,
            namePlacement: 'in_sentence',
            length: { min: 2, max: 2 },
          },
        },
      ]),
    ).toMatchObject({ status: 'invalid' })
  })
  it('does not confirm a rating rule with only provisional local copy, even when a manual example can be shown', () => {
    const row: ScenarioRow = {
      scenario: 'stars_1_2',
      topic: 'base',
      language: 'en-Latn',
      settings: { opening: 'regret' },
    }
    expect(compare([row])).toMatchObject({
      status: 'invalid',
      message: expect.stringMatching(/approved.*1 star.*English/iu),
    })
    expect(
      compare([{ ...row, settings: { closing: { action: 'use', value: 'neutral' } } }]),
    ).toMatchObject({ status: 'invalid', message: expect.stringMatching(/closing/iu) })
    expect(
      compare([{ ...row, language: 'all', settings: { register: 'formal' } }]),
    ).toMatchObject({ status: 'invalid', message: expect.stringMatching(/Bulgarian/iu) })
    expect(compare([{ ...row, settings: { register: 'formal' } }])).toMatchObject({
      status: 'ready',
    })
  })
  it('shows the five-star dispute and the property language first, without dropping other affected uses', () => {
    const result = compareScenarioVoices({
      before: EMPTY_SCENARIO_STATE,
      after: { ...EMPTY_SCENARIO_STATE, rows: [{ ...money, language: 'all' }] },
      changed: true,
      facts: { propertyName: 'Pier House', languageTag: 'es-Latn-MX' },
      voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    })
    if (result.status !== 'ready') throw new Error(result.message)
    const { examples, impacts } = result.comparison
    expect(examples[0]).toMatchObject({
      scope: { scenario: 'money', language: 'es-Latn', topic: 'base' },
      rating: 5,
    })
    expect(examples).toContainEqual(
      expect.objectContaining({
        scope: { scenario: 'money', language: 'bg-Cyrl', topic: 'parking' },
        rating: 1,
      }),
    )
    expect(impacts).toHaveLength(60)
  })
  it('discloses a missing written example without broadening the selected range', () => {
    const result = compare([{ ...money, settings: { length: { min: 23, max: 23 } } }])
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') return
    expect(
      result.comparison.examples.find((e) => e.scope.topic === 'base' && e.rating === 5),
    ).toMatchObject({ reply: null, message: expect.stringMatching(/length|23/u) })
  })
  it('catches a conflict between a topic opening and a wider language order', () => {
    expect(
      compare([
        {
          ...money,
          scenario: 'mixed',
          language: 'all',
          settings: { order: 'issue_first' },
        },
        {
          ...money,
          scenario: 'mixed',
          topic: 'parking',
          settings: { opening: 'thanks' },
        },
      ]),
    ).toMatchObject({
      status: 'invalid',
      message: expect.stringMatching(/opening and order/iu),
    })
  })
  it.each([
    'We will refund your stay.',
    'See you again!',
    'We accept responsibility.',
    'Contact me at private@example.com',
    'Call +1 202 555 0198',
  ])('does not insert %s as a legacy closing or sign-off', (line) => {
    const result = compare(
      [
        money,
        {
          scenario: 'stars_1_2',
          topic: 'base',
          language: 'en-Latn',
          settings: { greeting: { action: 'omit' } },
        },
      ],
      {
        overriddenFields: [],
        localized: {
          'en-Latn': {
            signOffWords: { negative: [line] },
            closings: { negative: [line] },
          },
        },
      },
    )
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') return
    const samples = result.comparison.examples.filter(({ reply }) => reply !== null)
    expect(samples.some((x) => x.scope.scenario === 'money')).toBe(true)
    expect(samples.some((x) => x.scope.scenario === 'stars_1_2')).toBe(true)
    for (const sample of samples) expect(sample.reply).not.toContain(line)
  })
  it.each([
    'We will refund your stay.',
    'We accept responsibility',
    'Le devolveremos su dinero',
    'Ще ви върнем парите',
    'Please visit us again',
    'We will investigate',
    'Nuestro error',
    'Вината е наша',
  ])('keeps prose out of public names and titles, including %s', (title) => {
    expect(
      voiceDetailSchema.safeParse({
        id: 'new-person',
        kind: 'signer',
        revision: 1,
        label: 'Manager',
        forms: { all: { title } },
      }).success,
    ).toBe(false)
  })
})
