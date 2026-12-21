import { describe, expect, it } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice } from '#/shared/reply-library/reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioRow,
  type ScenarioScope,
  type ScenarioSettings,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import type { ScenarioInput } from '#/shared/reply-library/scenario-voice'
import { compareManualExamples } from './reply-voice-examples'

const ALL_MONEY: ScenarioScope = { scenario: 'money', language: 'all', topic: 'base' }

function base(overrides: Partial<ScenarioInput> = {}): ScenarioInput {
  return {
    state: EMPTY_SCENARIO_STATE,
    voice: resolveVoice(BUILTIN_REPLY_VOICE, null, null),
    rating: 3,
    scenario: 'money',
    languageTag: 'en-Latn',
    ...overrides,
  }
}

function withRows(rows: readonly ScenarioRow[], extra: Partial<ScenarioState> = {}) {
  return { ...EMPTY_SCENARIO_STATE, ...extra, rows }
}

function moneyRow(settings: ScenarioSettings, scope: ScenarioScope = ALL_MONEY) {
  return { ...scope, settings }
}

function compare(
  input: Partial<Parameters<typeof compareManualExamples>[0]> & {
    base?: ScenarioInput
  } = {},
) {
  return compareManualExamples({
    base: base(),
    propertyName: 'Harbour House',
    scope: ALL_MONEY,
    explicit: {},
    ...input,
  })
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) deepFreeze(item)
    Object.freeze(value)
  }
  return value
}

const modeIds = (result: ReturnType<typeof compare>) =>
  result.modes.map((entry) => [entry.mode, entry.example?.id ?? null])

describe('compareManualExamples without history', () => {
  it('shows one shared formal deposit answer for all three choices', () => {
    const result = compare()
    expect(modeIds(result)).toEqual([
      ['close_match', 'en-money-1a'],
      ['refine', 'en-money-1a'],
      ['new_style', 'en-money-1a'],
    ])
    expect(result.answers).toHaveLength(1)
    expect(result.answers[0]?.modes).toEqual(['close_match', 'refine', 'new_style'])
    expect(result.answers[0]?.example.body).toBe(
      'We’re sorry to hear of your concern about the deposit. We can check its current status for you.',
    )
    expect(result.modes.map((entry) => entry.error)).toEqual([null, null, null])
  })

  it('names the only real difference and leaves identical instructions empty', () => {
    const [close, refine, fresh] = compare().modes
    expect(close?.differences).toEqual([])
    expect(fresh?.differences).toEqual([])
    expect(refine?.differences).toEqual([
      'Varies the opening between replies. This affects later replies.',
    ])
  })

  it('stages only the mode when it proposes no other change', () => {
    const [close, refine, fresh] = compare().modes
    expect(close?.set).toEqual({ mode: 'close_match' })
    expect(refine?.set).toEqual({ mode: 'refine', variety: true })
    expect(fresh?.set).toEqual({ mode: 'new_style' })
  })

  it('offers the conversational 15-word answer as a trial beside the shared answer', () => {
    const { trials } = compare()
    expect(trials.map((trial) => trial.mode)).toEqual([
      'close_match',
      'refine',
      'new_style',
    ])
    for (const trial of trials) {
      expect(trial).toMatchObject({
        field: 'register',
        from: 'formal',
        to: 'conversational',
      })
      expect(trial.example).toMatchObject({ id: 'en-money-1b', exact: true })
      expect(trial.example.body).toBe(
        'We’re sorry for the uncertainty about your deposit. We can check on it for you.',
      )
    }
  })

  it('shows the second guest when asked', () => {
    const result = compare({ second: true })
    expect(result.answers[0]?.example.id).toBe('en-money-2a')
    expect(result.answers[0]?.example.guest).toContain('charged twice')
  })

  it.each([
    ['es-Latn-MX', 'es-Latn', 'es-money-1a', 'es-money-1b'],
    ['bg-Cyrl', 'bg-Cyrl', 'bg-money-1a', 'bg-money-1b'],
  ] as const)('compares %s deposits the same way', (tag, group, shared, trial) => {
    const result = compare({
      base: base({ languageTag: tag }),
      scope: { ...ALL_MONEY, language: group },
    })
    expect(result.answers).toHaveLength(1)
    expect(result.answers[0]?.example.id).toBe(shared)
    expect(result.trials[0]?.example.id).toBe(trial)
  })
})

describe('compareManualExamples with saved choices', () => {
  it('shows a two-way tie when a saved register differs from the defaults', () => {
    const state = withRows([moneyRow({ register: 'conversational' })])
    const result = compare({ base: base({ state }) })
    expect(result.answers.map((answer) => [answer.example.id, answer.modes])).toEqual([
      ['en-money-1b', ['close_match', 'refine']],
      ['en-money-1a', ['new_style']],
    ])
    expect(result.modes[2]?.differences).toEqual([
      'Changes the wording from conversational to formal.',
    ])
    expect(result.trials).toEqual([
      expect.objectContaining({ mode: 'close_match', field: 'register', to: 'formal' }),
      expect.objectContaining({ mode: 'refine', field: 'register', to: 'formal' }),
    ])
  })

  it('names a range difference even when both ranges select the same answer', () => {
    const state = withRows([moneyRow({ length: { min: 15, max: 39 } })])
    const result = compare({ base: base({ state }) })
    expect(result.answers).toHaveLength(1)
    expect(result.answers[0]?.modes).toHaveLength(3)
    expect(result.modes[2]?.differences).toContain(
      'Changes the length from 15 to 39 words to 15 to 40 words.',
    )
  })

  it('keeps an explicit 23-word range in every choice and shows the gap', () => {
    const length = { min: 23, max: 23 }
    const state = withRows([moneyRow({ length })])
    const result = compare({ base: base({ state }), explicit: { length } })
    for (const entry of result.modes) {
      expect(entry.set.length).toEqual(length)
      expect(entry.example).toMatchObject({ exact: false, reply: null })
      expect(entry.example?.message).toMatch(/^No reviewed example at this length\./u)
    }
    expect(result.answers).toEqual([])
    expect(result.trials).toEqual([])
  })

  it('keeps explicit choices and omissions in every proposed change', () => {
    const explicit: ScenarioSettings = {
      register: 'conversational',
      greeting: { action: 'omit' },
      closing: { action: 'omit' },
    }
    const state = withRows([moneyRow(explicit)])
    const result = compare({ base: base({ state }), explicit })
    for (const entry of result.modes) {
      expect(entry.set).toMatchObject(explicit)
      expect(entry.example?.id).toBe('en-money-1b')
      expect(entry.example?.reply?.startsWith('We’re sorry')).toBe(true)
    }
  })

  it('offers no trial when no other reviewed answer fits the unchanged range', () => {
    const explicit: ScenarioSettings = {
      register: 'neutral',
      length: { min: 17, max: 17 },
    }
    const result = compare({
      base: base({ state: withRows([moneyRow(explicit)]) }),
      explicit,
    })
    expect(result.answers).toHaveLength(1)
    expect(result.answers[0]?.example.id).toBe('en-money-1c')
    expect(result.trials).toEqual([])
  })

  it('uses the retained group settings when the scope is a split parent', () => {
    const group: ScenarioScope = { scenario: 'stars_4_5', language: 'all', topic: 'base' }
    const star: ScenarioScope = { scenario: 'star_5', language: 'all', topic: 'base' }
    const state = withRows([{ ...star, settings: { length: { min: 1, max: 1 } } }], {
      splitHigh: true,
    })
    const rating = base({ scenario: null, rating: 5, state })
    const parent = compare({ base: rating, scope: group })
    expect(parent.modes.every((entry) => entry.example?.exact)).toBe(true)
    const child = compare({
      base: rating,
      scope: star,
      explicit: { length: { min: 1, max: 1 } },
    })
    expect(child.modes.every((entry) => entry.example?.exact === false)).toBe(true)
  })

  it('leaves every input unchanged', () => {
    const explicit = deepFreeze<ScenarioSettings>({ register: 'conversational' })
    const state = deepFreeze(withRows([moneyRow({ register: 'conversational' })]))
    const input = deepFreeze({
      base: base({ state }),
      propertyName: 'Harbour House',
      scope: ALL_MONEY,
      explicit,
    })
    expect(() => compareManualExamples(input)).not.toThrow()
    expect(compareManualExamples(input)).toEqual(compareManualExamples(input))
  })
})

describe('compareManualExamples refusals', () => {
  it.each([
    [
      'a different situation',
      { scope: { ...ALL_MONEY, scenario: 'complaint' as const } },
    ],
    ['another language', { scope: { ...ALL_MONEY, language: 'bg-Cyrl' as const } }],
    ['a topic the review lacks', { scope: { ...ALL_MONEY, topic: 'parking' as const } }],
    ['an unknown language', { base: base({ languageTag: 'xx' }) }],
  ])('explains why %s cannot be compared', (_label, input) => {
    const result = compare(input)
    for (const entry of result.modes) {
      expect(entry.example).toBeNull()
      expect(entry.error).toEqual(expect.any(String))
      expect(entry.differences).toEqual([])
    }
    expect(result.answers).toEqual([])
    expect(result.trials).toEqual([])
  })

  it('reports a combination the situation does not allow', () => {
    const result = compare({ explicit: { opening: 'thanks' } })
    for (const entry of result.modes) {
      expect(entry.example).toBeNull()
      expect(entry.error).toBe('Choose a compatible opening.')
    }
  })
})
