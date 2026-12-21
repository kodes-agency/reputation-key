import { describe, expect, it } from 'vitest'
import type { WrittenScenario } from '../reply/reply-scenario'
import {
  BUILTIN_REPLY_VOICE,
  resolveVoice,
  type ReplyVoiceOverride,
  type ResolvedReplyVoice,
} from './reply-voice'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioRow,
  type ScenarioSettings,
  type ScenarioState,
  type VoiceDetail,
} from './scenario-settings'
import {
  modeChanges,
  resolveScenarioVoice,
  type ResolvedScenarioVoice,
  type ScenarioInput,
} from './scenario-voice'

const BUILTIN_VOICE = resolveVoice(BUILTIN_REPLY_VOICE, null, null)

function propertyVoice(property: ReplyVoiceOverride): ResolvedReplyVoice {
  return resolveVoice(BUILTIN_REPLY_VOICE, null, property)
}

const LEGACY_VOICE = propertyVoice({
  overriddenFields: ['contact', 'signerName', 'signerTitle', 'emojiMode'],
  contact: 'front@example.com',
  signerName: 'Ana Ruiz',
  signerTitle: 'Manager',
  emojiMode: 'positive',
})

const MANAGER: VoiceDetail = {
  id: 'new-manager',
  kind: 'signer',
  revision: 1,
  label: 'Manager',
  forms: { all: { title: 'Manager' }, 'es-Latn': { title: 'Gerente' } },
}
const TEAM: VoiceDetail = {
  id: 'new-team',
  kind: 'signer',
  revision: 1,
  label: 'Front desk',
  forms: { 'en-Latn': { team: 'Front desk team' } },
}
const DESK: VoiceDetail = {
  id: 'new-desk',
  kind: 'contact',
  revision: 2,
  label: 'Front desk',
  forms: { all: 'desk@example.com' },
}

function row(
  scenario: ScenarioRow['scenario'],
  language: ScenarioRow['language'],
  settings: ScenarioSettings,
  topic: ScenarioRow['topic'] = 'base',
): ScenarioRow {
  return { scenario, language, topic, settings }
}

function state(patch: Partial<ScenarioState> = {}): ScenarioState {
  return { ...EMPTY_SCENARIO_STATE, details: [MANAGER, TEAM, DESK], ...patch }
}

function input(patch: Partial<ScenarioInput> = {}): ScenarioInput {
  return {
    state: state(),
    voice: BUILTIN_VOICE,
    rating: 5,
    scenario: null,
    languageTag: 'en-Latn',
    ...patch,
  }
}

function ready(patch: Partial<ScenarioInput> = {}): ResolvedScenarioVoice {
  const result = resolveScenarioVoice(input(patch))
  if (result.status !== 'ready')
    throw new Error(`Expected a ready voice. ${result.reason}`)
  return result
}

function invalid(patch: Partial<ScenarioInput>): string {
  const result = resolveScenarioVoice(input(patch))
  expect(result.status).toBe('invalid')
  return result.status === 'invalid' ? result.reason : ''
}

describe('rating-only replies', () => {
  it('starts a one-star rating with calm defaults and the team signature', () => {
    const voice = ready({ rating: 1 })
    expect(voice).toMatchObject({
      scope: { scenario: 'stars_1_2', language: 'en-Latn', topic: 'base' },
      style: {
        register: 'neutral',
        detail: 'brief',
        opening: 'acknowledgement',
        order: null,
        length: { min: 1, max: 20 },
        variety: false,
      },
      mode: 'new_style',
      tone: 'friendly',
      positive: false,
      allowCelebration: false,
      emojiMode: 'off',
      greeting: 'hello',
      closing: null,
      contact: null,
      signer: 'team',
      contactId: null,
      signerId: null,
    })
    expect(Object.values(voice.sources).every((source) => source === 'builtin')).toBe(
      true,
    )
  })

  it('keeps a five-star rating positive without a legacy contact or closing', () => {
    const voice = ready({ rating: 5, voice: LEGACY_VOICE })
    expect(voice).toMatchObject({
      scope: { scenario: 'stars_4_5' },
      positive: true,
      allowCelebration: true,
      greeting: 'hi',
      emojiMode: 'positive',
      closing: null,
      contact: null,
      signer: 'team',
    })
    expect(voice.sources.emojiMode).toBe('property')
  })

  it('omits a custom rating-only closing unless a reviewed one is chosen', () => {
    const custom = propertyVoice({
      overriddenFields: [],
      localized: { 'en-Latn': { closings: { positiveRatingOnly: ['See you soon!'] } } },
    })
    expect(ready({ rating: 5, voice: custom }).closing).toBeNull()
    const chosen = state({
      rows: [row('stars_4_5', 'all', { closing: { action: 'use', value: 'neutral' } })],
    })
    expect(ready({ rating: 5, voice: custom, state: chosen })).toMatchObject({
      closing: 'neutral',
      sources: { closing: 'stars_4_5/all/base' },
    })
  })
})

describe('legacy contact and signer keep their original star limits', () => {
  it('keeps omissions made with an empty directory when new details become available', () => {
    const omit = { action: 'omit' } as const
    const rows = [row('complaint', 'en-Latn', { signature: omit, contact: omit })]
    const input = { scenario: 'complaint', rating: 1 } as const
    const omitted = { signer: null, contact: null, signerId: null, contactId: null }
    expect(ready({ ...input, state: state({ rows, details: [] }) })).toMatchObject(
      omitted,
    )
    rows.push(
      row('complaint', 'all', {
        signature: { action: 'use', value: MANAGER.id },
        contact: { action: 'use', value: DESK.id },
      }),
    )
    expect(
      ready({ ...input, state: state({ rows }), voice: LEGACY_VOICE }),
    ).toMatchObject(omitted)
  })

  it.each<[number, WrittenScenario | null, boolean | undefined, string | null]>([
    [1, null, undefined, 'front@example.com'],
    [2, 'complaint', undefined, 'front@example.com'],
    [3, null, undefined, null],
    [3, null, true, 'front@example.com'],
    [3, 'complaint', undefined, 'front@example.com'],
    [3, 'complaint', false, null],
    [3, 'mixed', undefined, null],
    [3, 'mixed', true, 'front@example.com'],
    [2, 'praise', true, null],
    [1, 'unclear', true, null],
    [5, 'money', true, null],
    [4, null, true, null],
  ])(
    'at %i stars for %s with inclusion %s uses %s',
    (rating, scenario, include, want) => {
      const voice = ready({
        rating,
        scenario,
        includeContact: include,
        voice: LEGACY_VOICE,
      })
      expect(voice.contact).toBe(want)
      expect(voice.contactId).toBeNull()
      expect(voice.sources.contact).toBe(want === null ? 'builtin' : 'property')
    },
  )

  it('signs low and middle ratings with the legacy signer and title', () => {
    expect(
      ready({ rating: 3, scenario: 'complaint', voice: LEGACY_VOICE }),
    ).toMatchObject({
      signer: { name: 'Ana Ruiz', title: 'Manager' },
      signerId: null,
      sources: { signature: 'property' },
    })
  })

  it('uses the team for a five-star dispute and for every positive case', () => {
    for (const [rating, scenario] of [
      [5, 'money'],
      [4, 'complaint'],
      [2, 'praise'],
      [5, 'praise_with_issue'],
    ] as const) {
      const voice = ready({ rating, scenario, voice: LEGACY_VOICE })
      expect(voice.signer).toBe('team')
      expect(voice.sources.signature).toBe('builtin')
    }
  })
})

describe('written case defaults', () => {
  // Register, detail, opening, order, minimum and maximum words, then the derived tone.
  it.each([
    [
      'serious',
      'formal',
      'brief',
      'acknowledgement',
      'issue_first',
      15,
      40,
      'professional',
    ],
    ['money', 'formal', 'specific', 'regret', 'issue_first', 15, 40, 'professional'],
    ['complaint', 'neutral', 'specific', 'regret', 'issue_first', 20, 45, 'friendly'],
    [
      'mixed',
      'neutral',
      'specific',
      'acknowledgement',
      'issue_first',
      15,
      45,
      'friendly',
    ],
    [
      'praise_with_issue',
      'neutral',
      'specific',
      'acknowledgement',
      'praise_first',
      15,
      40,
      'friendly',
    ],
    ['praise', 'neutral', 'specific', 'thanks', null, 15, 40, 'friendly'],
    ['unclear', 'neutral', 'brief', 'neutral', null, 5, 25, 'friendly'],
  ] as const)(
    'starts %s with the product defaults',
    (scenario, register, detail, opening, order, min, max, tone) => {
      const voice = ready({ rating: 3, scenario })
      expect(voice.style).toEqual({
        register,
        detail,
        opening,
        order,
        length: { min, max },
        variety: false,
      })
      expect(voice.tone).toBe(tone)
      expect(voice.scope).toEqual({ scenario, language: 'en-Latn', topic: 'base' })
    },
  )

  it('leaves the guest name out of serious and unclear replies', () => {
    const named = propertyVoice({
      overriddenFields: ['useFirstName'],
      useFirstName: true,
    })
    expect(ready({ rating: 2, scenario: 'serious', voice: named }).useFirstName).toBe(
      false,
    )
    expect(ready({ rating: 3, scenario: 'unclear', voice: named }).useFirstName).toBe(
      false,
    )
    expect(ready({ rating: 2, scenario: 'complaint', voice: named }).useFirstName).toBe(
      true,
    )
  })

  it('takes the greeting from the case even when the stars disagree', () => {
    expect(ready({ rating: 5, scenario: 'money' }).greeting).toBe('hello')
    expect(ready({ rating: 2, scenario: 'praise' }).greeting).toBe('hi')
  })
})

describe('closings', () => {
  const custom = propertyVoice({
    overriddenFields: [],
    localized: {
      'en-Latn': {
        closings: { negative: ['We value your feedback.'], threeStar: ['Thank you.'] },
      },
    },
  })

  it('keeps only a deliberately saved closing for complaints and mixed reviews', () => {
    expect(ready({ rating: 2, scenario: 'complaint' })).toMatchObject({
      closing: null,
      sources: { closing: 'builtin' },
    })
    expect(ready({ rating: 2, scenario: 'complaint', voice: custom })).toMatchObject({
      closing: 'legacy',
      sources: { closing: 'property' },
    })
    expect(ready({ rating: 4, scenario: 'mixed', voice: custom }).closing).toBe('legacy')
    expect(ready({ rating: 3, scenario: 'unclear', voice: custom }).closing).toBe(
      'legacy',
    )
    expect(
      ready({ rating: 5, scenario: 'praise_with_issue', voice: custom }).closing,
    ).toBeNull()
  })

  it('uses the praise closing only at four or five stars', () => {
    expect(ready({ rating: 5, scenario: 'praise' })).toMatchObject({
      closing: 'legacy',
      allowCelebration: true,
    })
    expect(ready({ rating: 3, scenario: 'praise' })).toMatchObject({
      closing: null,
      allowCelebration: false,
    })
  })

  it('keeps an explicit omission and drops a return invitation below four stars', () => {
    const rows = [
      row('praise', 'all', { closing: { action: 'use', value: 'return' } }),
      row('complaint', 'en-Latn', { closing: { action: 'omit' } }),
    ]
    expect(
      ready({ rating: 5, scenario: 'praise', state: state({ rows }) }),
    ).toMatchObject({
      closing: 'return',
      sources: { closing: 'praise/all/base' },
    })
    expect(
      ready({ rating: 3, scenario: 'praise', state: state({ rows }) }),
    ).toMatchObject({
      closing: null,
      sources: { closing: 'builtin' },
    })
    expect(
      ready({ rating: 1, scenario: 'complaint', voice: custom, state: state({ rows }) }),
    ).toMatchObject({ closing: null, sources: { closing: 'complaint/en-Latn/base' } })
  })
})

describe('celebration, names and emoji', () => {
  const rows = [
    row('praise', 'all', {
      emojiMode: 'positive',
      useFirstName: true,
      namePlacement: 'in_sentence',
    }),
  ]

  it('allows a named line and emoji for four- and five-star praise', () => {
    expect(
      ready({ rating: 4, scenario: 'praise', state: state({ rows }) }),
    ).toMatchObject({
      allowCelebration: true,
      emojiMode: 'positive',
      useFirstName: true,
      namePlacement: 'in_sentence',
    })
  })

  it('removes both from a written compliment below four stars', () => {
    expect(
      ready({ rating: 3, scenario: 'praise', state: state({ rows }) }),
    ).toMatchObject({
      allowCelebration: false,
      emojiMode: 'off',
      useFirstName: false,
      namePlacement: 'in_sentence',
      sources: { emojiMode: 'builtin', useFirstName: 'builtin' },
    })
  })

  it('leaves the name out of the sentence in privacy mode', () => {
    const privacy = propertyVoice({
      overriddenFields: ['privacyMode'],
      privacyMode: true,
    })
    const voice = ready({
      rating: 5,
      scenario: 'praise',
      voice: privacy,
      state: state({ rows }),
    })
    expect(voice.useFirstName).toBe(false)
  })

  it('keeps legacy emoji off any reply that is not celebrating', () => {
    expect(
      ready({ rating: 5, scenario: 'praise_with_issue', voice: LEGACY_VOICE }).emojiMode,
    ).toBe('off')
    expect(ready({ rating: 2, voice: LEGACY_VOICE }).emojiMode).toBe('off')
  })
})

describe('field-by-field lookup', () => {
  const rows = [
    row(
      'money',
      'all',
      { signature: { action: 'use', value: 'new-manager' } },
      'parking',
    ),
    row('money', 'es-Latn', {
      register: 'conversational',
      signature: { action: 'use', value: 'new-team' },
    }),
  ]

  it('fills each field from the narrowest scope that sets it', () => {
    const voice = ready({
      rating: 5,
      scenario: 'money',
      topic: 'parking',
      languageTag: 'es-Latn-MX',
      state: state({ rows }),
    })
    expect(voice).toMatchObject({
      scope: { scenario: 'money', language: 'es-Latn', topic: 'parking' },
      languageTag: 'es-Latn-MX',
      languageGroup: 'es-Latn',
      signer: { title: 'Gerente' },
      signerId: 'new-manager',
      style: { register: 'conversational' },
      tone: 'casual',
      sources: {
        signature: 'money/all/parking',
        register: 'money/es-Latn/base',
        opening: 'builtin',
      },
    })
  })

  it('keeps a Spanish parking omission over every broader signature', () => {
    const omitted = [
      ...rows,
      row('money', 'es-Latn', { signature: { action: 'omit' } }, 'parking'),
    ]
    expect(
      ready({
        rating: 2,
        scenario: 'money',
        topic: 'parking',
        languageTag: 'es-Latn',
        state: state({ rows: omitted }),
      }),
    ).toMatchObject({
      signer: null,
      signerId: null,
      sources: { signature: 'money/es-Latn/parking' },
    })
  })

  it('ignores a topic choice when the review has no verified topic', () => {
    const voice = ready({
      rating: 2,
      scenario: 'money',
      languageTag: 'en-Latn',
      state: state({ rows }),
    })
    expect(voice).toMatchObject({ scope: { topic: 'base' }, signer: 'team' })
  })

  it('uses an all-language form and refuses a signer without one for this language', () => {
    const team = [
      row('complaint', 'all', { signature: { action: 'use', value: 'new-team' } }),
    ]
    expect(
      ready({ rating: 2, scenario: 'complaint', state: state({ rows: team }) }),
    ).toMatchObject({
      signer: { team: 'Front desk team' },
      signerId: 'new-team',
    })
    expect(
      invalid({
        rating: 2,
        scenario: 'complaint',
        languageTag: 'bg-Cyrl',
        state: state({ rows: team }),
      }),
    ).toMatch(/signature/i)
  })

  it('uses a confirmed contact by reference, even for a case where it is optional', () => {
    const desk = [row('praise', 'all', { contact: { action: 'use', value: 'new-desk' } })]
    expect(
      ready({ rating: 5, scenario: 'praise', state: state({ rows: desk }) }),
    ).toMatchObject({
      contact: 'desk@example.com',
      contactId: 'new-desk',
      sources: { contact: 'praise/all/base' },
    })
  })

  it('keeps an explicit contact omission even when a legacy contact exists', () => {
    const omit = [row('stars_1_2', 'en-Latn', { contact: { action: 'omit' } })]
    expect(
      ready({ rating: 1, voice: LEGACY_VOICE, state: state({ rows: omit }) }),
    ).toMatchObject({
      contact: null,
      sources: { contact: 'stars_1_2/en-Latn/base' },
    })
  })

  it.each([
    ['a retired contact', { contact: { action: 'use', value: 'new-gone' } }, /contact/i],
    [
      'a signer used as a contact',
      { contact: { action: 'use', value: 'new-manager' } },
      /contact/i,
    ],
    [
      'a contact used as a signer',
      { signature: { action: 'use', value: 'new-desk' } },
      /signature/i,
    ],
  ] as const)('needs a fresh choice for %s', (_name, settings, reason) => {
    const rows2 = [row('complaint', 'all', settings)]
    expect(
      invalid({ rating: 2, scenario: 'complaint', state: state({ rows: rows2 }) }),
    ).toMatch(reason)
  })

  it('refuses two saved choices for the same situation', () => {
    const twice = [
      row('complaint', 'all', { detail: 'brief' }),
      row('complaint', 'all', {}),
    ]
    expect(
      invalid({ rating: 2, scenario: 'complaint', state: state({ rows: twice }) }),
    ).toBeTruthy()
  })
})

describe('split star groups', () => {
  const rows = [
    row('star_1', 'all', { register: 'formal' }),
    row('stars_1_2', 'en-Latn', { opening: 'regret' }),
  ]

  it('lets a split star fall back to its group field by field', () => {
    const voice = ready({ rating: 1, state: state({ rows, splitLow: true }) })
    expect(voice).toMatchObject({
      scope: { scenario: 'star_1' },
      style: { register: 'formal', opening: 'regret' },
      sources: { register: 'star_1/all/base', opening: 'stars_1_2/en-Latn/base' },
    })
  })

  it('checks the retained group alone when asked', () => {
    const voice = ready({
      rating: 1,
      groupOnly: true,
      state: state({ rows, splitLow: true }),
    })
    expect(voice).toMatchObject({
      scope: { scenario: 'stars_1_2' },
      style: { register: 'neutral', opening: 'regret' },
    })
  })

  it('ignores star choices while the group is joined and for three stars', () => {
    expect(ready({ rating: 1, state: state({ rows }) }).style.register).toBe('neutral')
    expect(
      ready({ rating: 2, state: state({ rows, splitLow: true }) }).scope.scenario,
    ).toBe('star_2')
    expect(
      ready({ rating: 3, state: state({ rows, splitLow: true, splitHigh: true }) }).scope
        .scenario,
    ).toBe('stars_3')
  })
})

describe('one-time choices', () => {
  it('maps a one-time tone to the matching register when the case allows it', () => {
    expect(
      ready({ rating: 2, scenario: 'complaint', tone: 'professional' }),
    ).toMatchObject({
      tone: 'professional',
      style: { register: 'formal' },
    })
    expect(invalid({ rating: 1, scenario: 'serious', tone: 'casual' })).toMatch(/tone/i)
  })

  it.each([
    ['billing formal', 'formal', 'professional'],
    ['billing neutral', 'neutral', 'friendly'],
    ['billing conversational', 'conversational', 'casual'],
  ] as const)('keeps %s through its saved register', (_name, register, tone) => {
    const rows = [row('money', 'all', { register })]
    expect(ready({ rating: 1, scenario: 'money', state: state({ rows }) }).tone).toBe(
      tone,
    )
  })

  it('lowers the default minimum for a short written review only', () => {
    expect(
      ready({ rating: 2, scenario: 'complaint', guestWords: 6 }).style.length,
    ).toEqual({
      min: 5,
      max: 45,
    })
    const rows = [row('complaint', 'all', { length: { min: 25, max: 40 } })]
    expect(
      ready({ rating: 2, scenario: 'complaint', guestWords: 6, state: state({ rows }) })
        .style.length,
    ).toEqual({ min: 25, max: 40 })
    expect(
      ready({ rating: 2, scenario: 'complaint', guestWords: 9 }).style.length.min,
    ).toBe(20)
  })

  it.each([
    [30, { min: 20, max: 30 }],
    [3, { min: 8, max: 8 }],
    [200, { min: 20, max: 45 }],
  ])('clamps a shorter request of %i words', (shorter, length) => {
    expect(ready({ rating: 2, scenario: 'complaint', shorter }).style.length).toEqual(
      length,
    )
  })

  it('refuses a shorter request that is not a whole number of words', () => {
    expect(invalid({ rating: 2, scenario: 'complaint', shorter: 2.5 })).toMatch(
      /shorter/i,
    )
  })
})

describe('opening and order', () => {
  it('refuses an inherited opening and order that conflict', () => {
    const rows = [
      row('mixed', 'all', { opening: 'thanks' }),
      row('mixed', 'en-Latn', { order: 'issue_first' }),
    ]
    expect(invalid({ rating: 3, scenario: 'mixed', state: state({ rows }) })).toMatch(
      /opening/i,
    )
  })

  it('picks a compatible order when only the opening is chosen', () => {
    const rows = [row('mixed', 'all', { opening: 'thanks' })]
    expect(
      ready({ rating: 3, scenario: 'mixed', state: state({ rows }) }).style,
    ).toMatchObject({
      opening: 'thanks',
      order: 'praise_first',
    })
  })
})

describe('input checks', () => {
  it.each([
    ['an unknown language', { languageTag: 'xx' }],
    ['a language without saved reply choices', { languageTag: 'fr-Latn' }],
    ['a rating of zero', { rating: 0 }],
    ['a part star', { rating: 2.5 }],
    ['a topic on a rating alone', { topic: 'parking' }],
  ] as const)('refuses %s', (_name, patch) => {
    expect(invalid(patch).length).toBeGreaterThan(0)
  })

  it('returns only the resolved voice and none of the review input', () => {
    const voice = ready({
      rating: 2,
      scenario: 'complaint',
      guestWords: 4,
      shorter: 30,
      includeContact: true,
    })
    expect(Object.keys(voice).sort()).toEqual(
      [
        'allowCelebration',
        'closing',
        'contact',
        'contactId',
        'emojiMode',
        'greeting',
        'languageGroup',
        'languageTag',
        'mode',
        'namePlacement',
        'positive',
        'rating',
        'scope',
        'signer',
        'signerId',
        'sources',
        'status',
        'style',
        'tone',
        'useFirstName',
      ].sort(),
    )
    expect(Object.keys(voice.sources).sort()).toEqual(
      [
        'closing',
        'contact',
        'detail',
        'emojiMode',
        'greeting',
        'length',
        'mode',
        'namePlacement',
        'opening',
        'order',
        'register',
        'signature',
        'useFirstName',
        'variety',
      ].sort(),
    )
  })
})

describe('mode changes', () => {
  it('changes only the mode for Close match', () => {
    const current = ready({ rating: 2, scenario: 'complaint' })
    expect(modeChanges('close_match', current, {})).toEqual({ mode: 'close_match' })
  })

  it('changes only the mode when New style matches the current choices', () => {
    const current = ready({ rating: 2, scenario: 'complaint' })
    expect(modeChanges('new_style', current, {})).toEqual({ mode: 'new_style' })
  })

  it('adds variety and specific detail for Refine where the case allows it', () => {
    const brief = [row('complaint', 'all', { detail: 'brief' })]
    const complaint = ready({
      rating: 2,
      scenario: 'complaint',
      state: state({ rows: brief }),
    })
    expect(modeChanges('refine', complaint, {})).toEqual({
      mode: 'refine',
      detail: 'specific',
      variety: true,
    })
    const serious = ready({ rating: 1, scenario: 'serious' })
    expect(modeChanges('refine', serious, {})).toEqual({ mode: 'refine', variety: true })
  })

  it('starts New style from defaults and keeps explicit edits, omissions and details', () => {
    const rows = [
      row('money', 'all', { register: 'conversational', detail: 'brief', variety: true }),
    ]
    const current = ready({ rating: 2, scenario: 'money', state: state({ rows }) })
    const explicit: ScenarioSettings = {
      detail: 'brief',
      signature: { action: 'omit' },
      contact: { action: 'use', value: 'new-desk' },
    }
    expect(modeChanges('new_style', current, explicit)).toEqual({
      mode: 'new_style',
      register: 'formal',
      variety: false,
    })
  })

  it('pairs a default order with an explicit opening', () => {
    const rows = [row('mixed', 'all', { opening: 'thanks', order: 'praise_first' })]
    const current = ready({ rating: 3, scenario: 'mixed', state: state({ rows }) })
    expect(modeChanges('new_style', current, { opening: 'thanks' })).toEqual({
      mode: 'new_style',
    })
    expect(modeChanges('new_style', current, {})).toEqual({
      mode: 'new_style',
      opening: 'acknowledgement',
      order: 'issue_first',
    })
  })
})
