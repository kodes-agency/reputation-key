import { describe, expect, it } from 'vitest'
import { splitReviewSentences } from '../ai-review-source/review-sentences'
import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  type WrittenScenario,
} from '../reply/reply-scenario'
import { findScenarioCues, findTopicCues } from '../reply/reply-scenario-cues'
import { bodyWordCount } from './local-replies'
import { renderScenarioReply } from './scenario-reply'
import { checkReplyText } from './reply-checks'
import { BUILTIN_REPLY_VOICE, resolveVoice, type ReplyVoiceOverride } from './reply-voice'
import {
  BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
  type BuiltinReplyVoiceLanguageGroup,
} from './reply-voice-language-groups'
import {
  SCENARIO_EXAMPLE_CATALOGUE,
  SCENARIO_EXAMPLES_VERSION,
  manualExample,
  type ExampleGuest,
} from './scenario-examples'
import {
  EMPTY_SCENARIO_STATE,
  incompatibleOrder,
  scenarioOptions,
  type ScenarioRow,
  type ScenarioSettings,
  type ScenarioState,
  type VoiceDetail,
} from './scenario-settings'
import {
  resolveScenarioVoice,
  type ResolvedScenarioVoice,
  type ScenarioInput,
} from './scenario-voice'

const PROPERTY = 'Harbour House'
const NO_OVERRIDE: ReplyVoiceOverride = { overriddenFields: [] }

function voice(property: ReplyVoiceOverride = NO_OVERRIDE) {
  return resolveVoice(BUILTIN_REPLY_VOICE, null, property)
}

function row(
  scenario: ScenarioRow['scenario'],
  settings: ScenarioSettings,
  topic: ScenarioRow['topic'] = 'base',
): ScenarioRow {
  return { scenario, language: 'all', topic, settings }
}

function resolve(
  overrides: Partial<ScenarioInput> & Pick<ScenarioInput, 'scenario'>,
): ResolvedScenarioVoice {
  const resolved = resolveScenarioVoice({
    state: EMPTY_SCENARIO_STATE,
    voice: voice(),
    rating: overrides.scenario === null ? 5 : 3,
    languageTag: 'en-Latn',
    ...overrides,
  })
  if (resolved.status !== 'ready') throw new Error(resolved.reason)
  return resolved
}

function example(
  resolved: ResolvedScenarioVoice,
  options: { second?: boolean; property?: ReplyVoiceOverride } = {},
) {
  return manualExample({
    resolved,
    voice: voice(options.property),
    propertyName: PROPERTY,
    ...(options.second === undefined ? {} : { second: options.second }),
  })
}

function state(rows: readonly ScenarioRow[], details: readonly VoiceDetail[] = []) {
  return { ...EMPTY_SCENARIO_STATE, rows, details } satisfies ScenarioState
}

const allGuests: readonly ExampleGuest[] = BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.flatMap(
  (group) => SCENARIO_EXAMPLE_CATALOGUE[group].guests,
)

describe('the reviewed example catalogue', () => {
  it('is versioned and gives every body a unique stable id', () => {
    expect(SCENARIO_EXAMPLES_VERSION).toBe('scenario-examples-v1')
    const ids = allGuests.flatMap((guest) => [
      guest.id,
      ...guest.bodies.map((body) => body.id),
    ])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it.each(BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS)(
    'has two guest examples for every written situation in %s',
    (group) => {
      for (const scenario of WRITTEN_SCENARIOS) {
        const slots = SCENARIO_EXAMPLE_CATALOGUE[group].guests
          .filter((guest) => guest.scenario === scenario && guest.topic === 'base')
          .map((guest) => guest.slot)
        expect(slots, scenario).toEqual([1, 2])
      }
    },
  )

  it('uses guest texts longer than eight words so the short-review range never applies', () => {
    for (const guest of allGuests)
      expect(bodyWordCount(guest.text), guest.id).toBeGreaterThan(8)
  })

  it('guards the billing and serious examples against missed issues in the original guest sentences', () => {
    for (const guest of allGuests) {
      const evidence = splitReviewSentences(guest.text).flatMap((sentence) =>
        findScenarioCues(sentence)
          .filter((cue) => !cue.attributed && cue.status !== 'negated')
          .map(({ kind }) => ({ kind, topics: findTopicCues(sentence) })),
      )
      const expected =
        guest.scenario === 'money'
          ? 'dispute'
          : guest.scenario === 'serious'
            ? 'serious'
            : null
      expect([...new Set(evidence.map(({ kind }) => kind))], guest.id).toEqual(
        expected ? [expected] : [],
      )
      const { topic } = guest
      if (expected && topic !== 'base') {
        expect(
          evidence.some(({ topics }) => topics.has(topic)),
          guest.id,
        ).toBe(true)
      }
    }
  })

  it('keeps every body inside the choices and word range of its situation', () => {
    for (const guest of allGuests) {
      const options = scenarioOptions(guest.scenario)
      for (const body of guest.bodies) {
        expect(options.registers, body.id).toContain(body.register)
        expect(options.openings, body.id).toContain(body.opening)
        expect(options.details, body.id).toContain(body.detail)
        if (options.orders.length === 0) expect(body.order, body.id).toBeNull()
        else expect(options.orders, body.id).toContain(body.order)
        expect(incompatibleOrder(body.opening, body.order), body.id).toBe(false)
        expect(body.words, body.id).toBe(bodyWordCount(body.text))
        expect(body.words, body.id).toBeGreaterThanOrEqual(options.length.min)
        expect(body.words, body.id).toBeLessThanOrEqual(options.length.max)
      }
    }
  })

  it('passes every body through the reply checks without a block', () => {
    for (const group of BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS) {
      for (const guest of SCENARIO_EXAMPLE_CATALOGUE[group].guests) {
        for (const body of guest.bodies) {
          const { blocks } = checkReplyText({
            text: body.text,
            kind: 'template_body',
            languageGroup: group,
            privacyMode: true,
            emojiAllowed: false,
          })
          expect(blocks, body.id).toEqual([])
        }
      }
    }
  })

  it('covers the default writing choices of every situation for both guests', () => {
    for (const guest of allGuests) {
      const options = scenarioOptions(guest.scenario)
      const match = guest.bodies.some(
        (body) =>
          body.register === options.registers[0] &&
          body.opening === options.openings[0] &&
          body.detail === options.details[0] &&
          body.order === (options.orders[0] ?? null),
      )
      expect(match, guest.id).toBe(true)
    }
  })

  it('keeps the formal and conversational deposit answers', () => {
    const deposit = SCENARIO_EXAMPLE_CATALOGUE['en-Latn'].guests.find(
      (guest) => guest.id === 'en-money-1',
    )
    expect(deposit?.text).toBe(
      'I liked the room, but the deposit still shows on my card.',
    )
    const formal = deposit?.bodies.find((body) => body.register === 'formal')
    const conversational = deposit?.bodies.find(
      (body) => body.register === 'conversational',
    )
    expect(formal?.text).toBe(
      'We’re sorry to hear of your concern about the deposit. We can check its current status for you.',
    )
    expect(formal?.words).toBe(18)
    expect(conversational?.text).toBe(
      'We’re sorry for the uncertainty about your deposit. We can check on it for you.',
    )
    expect(conversational?.words).toBe(15)
    for (const group of ['es-Latn', 'bg-Cyrl'] as const) {
      const counterpart = SCENARIO_EXAMPLE_CATALOGUE[group].guests.find(
        (guest) =>
          guest.scenario === 'money' && guest.slot === 1 && guest.topic === 'base',
      )
      const registers = counterpart?.bodies.map((body) => body.register)
      expect(registers, group).toEqual(
        expect.arrayContaining(['formal', 'conversational']),
      )
    }
  })

  it('never asks why a deposit still appears or quotes an amount', () => {
    for (const guest of allGuests.filter((item) => item.scenario === 'money')) {
      for (const body of guest.bodies) {
        expect(body.text, body.id).not.toMatch(/\?|¿|\d|refund|reembolso/iu)
      }
    }
  })

  it('does not teach an automatic promise to pass on feedback a property has never agreed to', () => {
    const commitment =
      /\bwe(?:[’']ll| will)\s+(?:share|pass|ask|make|let|mention)\b|(?:compartiremos|trasladaremos|pasaremos|comentaremos|pediremos|aseguraremos)\b|(?<!\p{L})ще\s+(?:(?:я|го|им|ги|се)\s+)?(?:предадем|споделим|кажем|помолим|уведомим|проверим)/iu
    for (const guest of allGuests) {
      for (const body of guest.bodies) expect(body.text, body.id).not.toMatch(commitment)
    }
  })
})

describe('manualExample for written reviews', () => {
  const groups: readonly BuiltinReplyVoiceLanguageGroup[] =
    BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS
  const cases = groups.flatMap((group) =>
    WRITTEN_SCENARIOS.flatMap((scenario) =>
      [false, true].map((second) => [group, scenario, second] as const),
    ),
  )

  it.each(cases)(
    'renders a complete exact %s %s example (second guest: %s)',
    (group, scenario: WrittenScenario, second) => {
      const resolved = resolve({ scenario, languageTag: group })
      const result = example(resolved, { second })
      expect(result.exact).toBe(true)
      expect(result.message).toBeNull()
      expect(result.body).not.toBeNull()
      expect(result.reply).toContain(result.body)
      expect(result.guest.length).toBeGreaterThan(0)
      const words = bodyWordCount(result.body ?? '')
      expect(words).toBeGreaterThanOrEqual(resolved.style.length.min)
      expect(words).toBeLessThanOrEqual(resolved.style.length.max)
    },
  )

  it('shows the formal 18-word deposit answer under the billing defaults', () => {
    const result = example(resolve({ scenario: 'money' }))
    expect(result).toMatchObject({
      id: 'en-money-1a',
      guest: 'I liked the room, but the deposit still shows on my card.',
      body: 'We’re sorry to hear of your concern about the deposit. We can check its current status for you.',
      exact: true,
      message: null,
    })
  })

  it('shows the conversational 15-word answer for a conversational register', () => {
    const resolved = resolve({
      scenario: 'money',
      state: state([row('money', { register: 'conversational' })]),
    })
    expect(example(resolved)).toMatchObject({ id: 'en-money-1b', exact: true })
  })

  it('selects the same 18-word answer for 15–39 and 15–40 words', () => {
    const narrower = resolve({
      scenario: 'money',
      state: state([row('money', { length: { min: 15, max: 39 } })]),
    })
    expect(example(narrower).id).toBe(example(resolve({ scenario: 'money' })).id)
  })

  it('keeps an exact 23-word range and discloses the missing example', () => {
    const resolved = resolve({
      scenario: 'money',
      state: state([row('money', { length: { min: 23, max: 23 } })]),
    })
    const result = example(resolved)
    expect(result.exact).toBe(false)
    expect(result.reply).toBeNull()
    expect(result.message).toMatch(/^No reviewed example at this length\./u)
    expect(result.message).toContain('exactly 23 words')
    expect(result.body).not.toBeNull()
    expect(bodyWordCount(result.body ?? '')).not.toBe(23)
    expect(result.message).toContain(`${bodyWordCount(result.body ?? '')} words`)
  })

  it('discloses writing choices that no reviewed example covers', () => {
    const resolved = resolve({
      scenario: 'mixed',
      state: state([row('mixed', { opening: 'thanks', order: 'praise_first' })]),
    })
    const result = example(resolved)
    expect(result).toMatchObject({ exact: false, reply: null, body: null })
    expect(result.message).toBe('No reviewed example matches these writing choices yet.')
  })

  it('uses a reviewed topic example when there is one', () => {
    const result = example(resolve({ scenario: 'money', topic: 'parking' }))
    expect(result).toMatchObject({ id: 'en-money-parking-1a', exact: true })
    expect(result.guest).toContain('parking')
  })

  it('never substitutes the general example when only it has the selected opening', () => {
    const options = state([row('complaint', { opening: 'acknowledgement' })])
    expect(example(resolve({ scenario: 'complaint', state: options })).exact).toBe(true)
    const result = example(
      resolve({ scenario: 'complaint', topic: 'waiting_time', state: options }),
    )
    expect(result).toMatchObject({ exact: false, reply: null, body: null })
    expect(result.guest).not.toBe('')
    expect(result.message).toBe('No reviewed example matches these writing choices yet.')
  })

  it.each(groups)('renders both guests under every written topic in %s', (group) => {
    for (const scenario of WRITTEN_SCENARIOS) {
      for (const topic of SCENARIO_TOPICS) {
        const guests = SCENARIO_EXAMPLE_CATALOGUE[group].guests.filter(
          (guest) => guest.scenario === scenario && guest.topic === topic,
        )
        expect(
          guests.map((guest) => guest.slot),
          [group, scenario, topic].join('/'),
        ).toEqual([1, 2])
        expect(new Set(guests.map((guest) => guest.text)).size).toBe(2)
        for (const guest of guests) {
          expect([...findTopicCues(guest.text)], guest.id).toEqual([topic])
          for (const register of scenarioOptions(scenario).registers) {
            const resolved = resolve({
              scenario,
              topic,
              languageTag: group,
              state: state([row(scenario, { register }, topic)]),
            })
            const result = example(resolved, { second: guest.slot === 2 })
            expect(result, guest.id).toMatchObject({
              exact: true,
              guest: guest.text,
              message: null,
            })
            expect(result.reply, guest.id).toContain(result.body)
            expect(guest.bodies.find((body) => body.id === result.id)?.register).toBe(
              register,
            )
          }
        }
      }
    }
  })

  it('uses a different guest for the second example', () => {
    const resolved = resolve({ scenario: 'complaint' })
    expect(example(resolved, { second: true }).guest).not.toBe(example(resolved).guest)
  })

  it('does not change the example for a different mode label alone', () => {
    const resolved = resolve({ scenario: 'praise', rating: 5 })
    for (const mode of ['close_match', 'refine', 'new_style'] as const) {
      expect(example({ ...resolved, mode })).toEqual(example(resolved))
    }
  })

  it('is deterministic and leaves its input unchanged', () => {
    const resolved = resolve({ scenario: 'mixed' })
    const before = JSON.stringify(resolved)
    expect(example(resolved)).toEqual(example(resolved))
    expect(JSON.stringify(resolved)).toBe(before)
  })

  it('greets five-star praise by the illustrated first name', () => {
    const result = example(resolve({ scenario: 'praise', rating: 5 }))
    expect(result.reply).toMatch(/^Hi Maya,/u)
  })

  it('leaves the name out in privacy mode', () => {
    const privacy = { overriddenFields: ['privacyMode'], privacyMode: true } as const
    const result = example(resolve({ scenario: 'praise', rating: 5 }), {
      property: privacy,
    })
    expect(result.exact).toBe(true)
    expect(result.reply).not.toContain('Maya')
  })

  it('names nobody in a serious concern', () => {
    const result = example(resolve({ scenario: 'serious', rating: 1 }))
    expect(result.reply).not.toContain('Maya')
  })

  it('signs billing and complaints with one shared title-only directory entry', () => {
    const id = '00000000-0000-4000-8000-000000000001'
    const detail: VoiceDetail = {
      id,
      revision: 1,
      kind: 'signer',
      label: 'Guest relations',
      forms: { all: { title: 'Guest relations manager' } },
    }
    const signature = { action: 'use', value: id } as const
    const shared = state(
      [row('money', { signature }), row('complaint', { signature })],
      [detail],
    )
    for (const scenario of ['money', 'complaint'] as const) {
      const result = example(resolve({ scenario, state: shared }))
      expect(result.exact, scenario).toBe(true)
      expect(result.reply?.split('\n').at(-1), scenario).toBe('Guest relations manager')
    }
    const praise = example(resolve({ scenario: 'praise', rating: 5, state: shared }))
    expect(praise.reply).not.toContain('Guest relations manager')
  })

  it('renders Spanish and Bulgarian deposit answers in their own language', () => {
    const spanish = example(resolve({ scenario: 'money', languageTag: 'es-Latn-MX' }))
    expect(spanish).toMatchObject({ id: 'es-money-1a', exact: true })
    const bulgarian = example(resolve({ scenario: 'money', languageTag: 'bg-Cyrl' }))
    expect(bulgarian).toMatchObject({ id: 'bg-money-1a', exact: true })
    expect(bulgarian.reply).toMatch(/\p{Script=Cyrillic}/u)
  })
})

describe('manualExample for a rating without a review', () => {
  const cases = BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.flatMap((group) =>
    [1, 2, 3, 4, 5].map((rating) => [group, rating] as const),
  )

  it.each(cases)(
    'renders a complete %s %i-star reply or a plain gap',
    (group, rating) => {
      const result = example(resolve({ scenario: null, rating, languageTag: group }))
      expect(result.guest).toBe(SCENARIO_EXAMPLE_CATALOGUE[group].ratings[rating - 1])
      if (result.exact) {
        expect(result.message).toBeNull()
        expect(result.reply).toContain(result.body)
      } else {
        expect(result.reply).toBeNull()
        expect(result.message).toMatch(/^No reviewed reply/u)
      }
    },
  )

  it('renders the default five-star reply in all three languages', () => {
    for (const group of BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS) {
      const result = example(resolve({ scenario: null, rating: 5, languageTag: group }))
      expect(result.exact, group).toBe(true)
      expect(result.id, group).toMatch(new RegExp(`^rating-${group}-5-`, 'u'))
    }
  })

  it('previews the approved answer when only the named alternative is awaiting review', () => {
    const resolved = resolve({
      scenario: null,
      rating: 5,
      languageTag: 'en-Latn-GB',
      state: state([
        row('stars_4_5', {
          register: 'conversational',
          useFirstName: true,
          namePlacement: 'in_sentence',
        }),
      ]),
    })
    const sample = example(resolved)
    const delivered = renderScenarioReply({
      resolved,
      voice: voice(),
      propertyName: PROPERTY,
      reviewerDisplayName: 'Maya',
      route: 'rating',
    })
    if (delivered.status !== 'ready') throw new Error(delivered.reason)
    expect(delivered.languageTag).toBe('en-Latn-GB')
    expect(sample.reply).toBe(delivered.text)
    expect(sample.reply).not.toContain('Maya')
    expect(sample.previewOnly).toBeUndefined()
  })

  it.each([
    ['en-Latn', 'Thanks, Maya! 💛', 'Thanks! 💛'],
    ['es-Latn', '¡Gracias, Lucía! 💛', '¡Gracias! 💛'],
    ['bg-Cyrl', 'Благодарим, Мария! 💛', 'Благодарим! 💛'],
  ] as const)(
    'shows a clearly marked short illustration in %s, omitting the name under privacy',
    (languageTag, named, anonymous) => {
      for (const privacyMode of [false, true]) {
        const property: ReplyVoiceOverride = {
          overriddenFields: ['emojiSet', 'privacyMode'],
          emojiSet: ['💛'],
          privacyMode,
        }
        const omit = { action: 'omit' } as const
        const resolved = resolve({
          scenario: null,
          rating: 5,
          languageTag,
          voice: voice(property),
          state: state([
            row('stars_4_5', {
              greeting: omit,
              contact: omit,
              closing: omit,
              signature: omit,
              register: 'conversational',
              namePlacement: 'in_sentence',
              useFirstName: true,
              length: { min: 1, max: 2 },
              emojiMode: 'positive',
            }),
          ]),
        })
        expect(example(resolved, { property })).toMatchObject({
          previewOnly: true,
          exact: true,
          reply: privacyMode ? anonymous : named,
        })
        expect(
          renderScenarioReply({
            resolved,
            voice: voice(property),
            propertyName: PROPERTY,
            reviewerDisplayName: SCENARIO_EXAMPLE_CATALOGUE[languageTag].ratingName,
            route: 'rating',
          }).status,
        ).toBe('unavailable')
      }
    },
  )

  it('discloses a rating choice without reviewed wording', () => {
    const resolved = resolve({
      scenario: null,
      rating: 1,
      state: state([row('stars_1_2', { length: { min: 1, max: 1 } })]),
    })
    const result = example(resolved)
    expect(result).toMatchObject({ exact: false, reply: null, body: null })
    expect(result.message).toMatch(/^No reviewed reply/u)
  })
})
