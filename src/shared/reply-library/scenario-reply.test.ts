import { describe, expect, it, vi } from 'vitest'
import { BUILTIN_REPLY_VOICE, resolveVoice, type ReplyVoiceOverride } from './reply-voice'
import type { BuiltinReplyVoiceLanguageGroup } from './reply-voice-language-groups'
import { chooseLocalBody } from './local-replies'
import {
  renderScenarioReply,
  scenarioParts,
  type ScenarioRenderInput,
} from './scenario-reply'
import type { ScenarioField, ScenarioScope } from './scenario-settings'
import type { ResolvedScenarioVoice } from './scenario-voice'

// The local catalogue has its own tests; this stand-in keeps assembly results exact.
vi.mock('./local-replies', () => {
  const lines = {
    'en-Latn': {
      rating: ['Thank you for your rating.', 'Thanks, {first_name}!'],
      low: 'We’re sorry to see a one-star rating.',
      invite: 'If you’d like to share more, you can reach us at {contact}.',
      closing: 'Thank you for taking the time to rate us.',
    },
    'es-Latn': {
      rating: ['Gracias por su valoración.', '¡Gracias, {first_name}!'],
      low: 'Lamentamos ver una valoración de una estrella.',
      invite: 'Si desea contarnos más, puede escribirnos a {contact}.',
      closing: 'Gracias por dedicarnos su tiempo.',
    },
    'bg-Cyrl': {
      rating: ['Благодарим Ви за оценката.', 'Благодарим Ви, {first_name}!'],
      low: 'Съжаляваме да видим оценка от една звезда.',
      invite: 'Ако желаете да споделите повече, можете да ни пишете на {contact}.',
      closing: 'Благодарим Ви, че отделихте време да ни оцените.',
    },
  } as const
  type Group = keyof typeof lines
  const groupOf = (tag: string): Group | null =>
    tag.startsWith('en-Latn')
      ? 'en-Latn'
      : tag.startsWith('es-Latn')
        ? 'es-Latn'
        : tag.startsWith('bg-Cyrl')
          ? 'bg-Cyrl'
          : null
  return {
    bodyWordCount: (text: string) =>
      (text.match(/\p{Letter}[\p{Letter}\p{Mark}'’-]*/gu) ?? []).length,
    ratingWordingAllowed: (body: string, group: string) =>
      Object.values(lines).some(
        (entry) => entry.rating[0] === body && groupOf(group) !== null,
      ),
    ratingOuterPhrases: (group: Group) => ({
      invitations: [lines[group].invite],
      closings: [lines[group].closing],
    }),
    chooseLocalBody: vi.fn(
      (input: {
        route: string
        rating: number
        languageTag: string
        firstName?: string | null
        wordingId?: string
      }) => {
        const group = groupOf(input.languageTag)
        if (group === null || input.route === 'fallback')
          return { status: 'unavailable', reason: 'no_wording' }
        if (input.route === 'phrase')
          return { status: 'unavailable', reason: 'phrase_not_recognised' }
        if (input.rating <= 2)
          return {
            status: 'ready',
            id: 'low-1',
            revision: 1,
            body: lines[group].low,
            languageTag: input.languageTag,
          }
        const named = input.firstName
          ? lines[group].rating[1].replace('{first_name}', input.firstName)
          : null
        return {
          status: 'ready',
          id: named ? 'thanks-named' : 'thanks',
          revision: 1,
          body: named ?? lines[group].rating[0],
          languageTag: input.languageTag,
        }
      },
    ),
  }
})

const FIELDS: readonly ScenarioField[] = [
  'mode',
  'register',
  'detail',
  'opening',
  'order',
  'length',
  'variety',
  'emojiMode',
  'useFirstName',
  'namePlacement',
  'greeting',
  'contact',
  'closing',
  'signature',
]

function resolved(
  scope: Pick<ScenarioScope, 'scenario'> & Partial<ScenarioScope>,
  changes: Partial<ResolvedScenarioVoice> = {},
): ResolvedScenarioVoice {
  const languageGroup = changes.languageGroup ?? 'en-Latn'
  return {
    status: 'ready',
    scope: { language: languageGroup, topic: 'base', ...scope },
    languageTag: languageGroup,
    languageGroup,
    rating: 5,
    style: {
      register: 'neutral',
      detail: 'brief',
      opening: 'thanks',
      order: null,
      length: { min: 1, max: 20 },
      variety: false,
    },
    mode: 'new_style',
    tone: 'friendly',
    positive: true,
    allowCelebration: true,
    useFirstName: true,
    namePlacement: 'greeting',
    emojiMode: 'off',
    greeting: 'hi',
    closing: null,
    contact: null,
    signer: 'team',
    contactId: null,
    signerId: null,
    sources: Object.fromEntries(FIELDS.map((field) => [field, 'builtin'])) as Record<
      ScenarioField,
      string
    >,
    ...changes,
  }
}

const NO_OVERRIDE: ReplyVoiceOverride = { overriddenFields: [] }

function voice(property: ReplyVoiceOverride = NO_OVERRIDE) {
  return resolveVoice(BUILTIN_REPLY_VOICE, null, property)
}

function input(
  resolvedVoice: ResolvedScenarioVoice,
  changes: Partial<ScenarioRenderInput> = {},
): ScenarioRenderInput {
  return {
    resolved: resolvedVoice,
    voice: voice(),
    propertyName: 'Casa Azul',
    reviewerDisplayName: 'Maya Lopez',
    ...changes,
  }
}

const emojiVoice = voice({
  overriddenFields: ['emojiMode', 'emojiSet'],
  emojiMode: 'positive',
  emojiSet: ['💛'],
})

function text(result: ReturnType<typeof renderScenarioReply>): string {
  if (result.status !== 'ready') throw new Error(result.reason)
  return result.text
}

describe('renderScenarioReply for a rating without a review', () => {
  it('greets by name and signs as the team at five stars', () => {
    const result = renderScenarioReply({
      ...input(resolved({ scenario: 'stars_4_5' })),
      route: 'rating',
    })
    expect(text(result)).toBe(
      'Hi Maya,\n\nThank you for your rating.\n\nWarm regards,\nCasa Azul Team',
    )
    expect(result).toMatchObject({ wordingId: 'thanks', languageTag: 'en-Latn' })
  })

  it('writes the named one-liner with an emoji and no outer parts', () => {
    const result = renderScenarioReply({
      ...input(
        resolved(
          { scenario: 'star_5' },
          {
            namePlacement: 'in_sentence',
            greeting: null,
            signer: null,
            emojiMode: 'positive',
          },
        ),
        { voice: emojiVoice },
      ),
      route: 'rating',
    })
    expect(text(result)).toBe('Thanks, Maya! 💛')
  })

  it('keeps the greeting unnamed when the name sits in the sentence', () => {
    const reply = text(
      renderScenarioReply({
        ...input(resolved({ scenario: 'stars_4_5' }, { namePlacement: 'in_sentence' })),
        route: 'rating',
      }),
    )
    expect(reply.startsWith('Hello,\n\nThanks, Maya!')).toBe(true)
    expect(reply.match(/Maya/gu)).toHaveLength(1)
  })

  it.each([
    ['an unsafe name', { reviewerDisplayName: 'A Google User' }, {}],
    [
      'privacy mode',
      { voice: voice({ overriddenFields: ['privacyMode'], privacyMode: true }) },
      {},
    ],
    ['names turned off', {}, { useFirstName: false }],
    ['a three-star rating', {}, { rating: 3, positive: false, allowCelebration: false }],
  ] as const)('uses the unnamed line under %s', (_label, change, resolvedChange) => {
    const reply = text(
      renderScenarioReply({
        ...input(
          resolved(
            { scenario: 'stars_4_5' },
            {
              namePlacement: 'in_sentence',
              greeting: null,
              signer: null,
              ...resolvedChange,
            },
          ),
          change,
        ),
        route: 'rating',
      }),
    )
    expect(reply).toBe('Thank you for your rating.')
  })

  it('invites feedback at one star with the management signature and no emoji', () => {
    const reply = text(
      renderScenarioReply({
        ...input(
          resolved(
            { scenario: 'star_1', language: 'es-Latn' },
            {
              languageGroup: 'es-Latn',
              languageTag: 'es-Latn-MX',
              rating: 1,
              positive: false,
              allowCelebration: false,
              greeting: 'hello',
              emojiMode: 'positive',
              contact: 'hola@casa-azul.mx',
            },
          ),
          { voice: emojiVoice },
        ),
        route: 'rating',
      }),
    )
    expect(reply).toBe(
      [
        'Hola Maya,',
        'Lamentamos ver una valoración de una estrella.',
        'Si desea contarnos más, puede escribirnos a hola@casa-azul.mx.',
        'Atentamente,\nGerencia de Casa Azul',
      ].join('\n\n'),
    )
  })

  it('does not thank the guest twice when the body already acknowledges the rating', () => {
    const reply = text(
      renderScenarioReply({
        ...input(
          resolved({ scenario: 'stars_4_5' }, { closing: 'legacy', greeting: null }),
        ),
        route: 'rating',
      }),
    )
    expect(reply.match(/thank you/giu)).toEqual(['Thank you'])
    expect(reply).toContain('Thank you for your rating.')
    expect(reply).not.toMatch(/again|welcome you back|next/iu)
  })

  it('can add a neutral rating closing after regret about the rating alone', () => {
    const reply = text(
      renderScenarioReply({
        ...input(
          resolved(
            { scenario: 'stars_1_2' },
            {
              rating: 1,
              closing: 'legacy',
              greeting: null,
              positive: false,
              allowCelebration: false,
            },
          ),
        ),
        route: 'rating',
      }),
    )
    expect(reply).toContain(
      'We’re sorry to see a one-star rating.\n\nThank you for taking the time to rate us.',
    )
    expect(reply).not.toMatch(/again|welcome you back|next/iu)
  })

  it('renders Bulgarian with a Cyrillic name and the team signature', () => {
    expect(
      text(
        renderScenarioReply({
          ...input(
            resolved(
              { scenario: 'stars_4_5', language: 'bg-Cyrl' },
              { languageGroup: 'bg-Cyrl', languageTag: 'bg-Cyrl' },
            ),
            { reviewerDisplayName: 'мария петрова' },
          ),
          route: 'rating',
        }),
      ),
    ).toBe(
      'Здравейте, Мария,\n\nБлагодарим Ви за оценката.\n\nПоздрави,\nЕкипът на Casa Azul',
    )
  })

  it('refuses a rating reply for a written review and a forced wording that changed', () => {
    expect(
      renderScenarioReply({
        ...input(resolved({ scenario: 'praise' })),
        route: 'rating',
      }),
    ).toMatchObject({ status: 'unavailable' })
    expect(
      renderScenarioReply({
        ...input(resolved({ scenario: 'stars_4_5' })),
        route: 'rating',
        wordingId: 'retired-7',
      }),
    ).toEqual({
      status: 'unavailable',
      reason: 'The chosen wording is no longer available.',
    })
  })

  it('asks for a named line only under an in-sentence placement', () => {
    const named = resolved({ scenario: 'stars_4_5' }, { namePlacement: 'in_sentence' })
    renderScenarioReply({
      ...input(resolved({ scenario: 'stars_4_5' })),
      route: 'rating',
    })
    expect(vi.mocked(chooseLocalBody).mock.lastCall?.[0]).not.toHaveProperty('firstName')
    renderScenarioReply({
      ...input(named, { reviewerDisplayName: 'Google User' }),
      route: 'rating',
    })
    expect(vi.mocked(chooseLocalBody).mock.lastCall?.[0]).toHaveProperty(
      'firstName',
      null,
    )
    renderScenarioReply({ ...input(named), route: 'rating' })
    expect(vi.mocked(chooseLocalBody).mock.lastCall?.[0]).toHaveProperty(
      'firstName',
      'Maya',
    )
  })

  it('explains an unrecognised short phrase in plain words', () => {
    expect(
      renderScenarioReply({
        ...input(resolved({ scenario: 'praise' })),
        route: 'phrase',
        phrase: 'Nice place, but the parking was a mess',
      }),
    ).toEqual({
      status: 'unavailable',
      reason: 'The customer’s words do not match a reviewed short reply.',
    })
  })

  it('passes on a missing local wording', () => {
    expect(
      renderScenarioReply({
        ...input(resolved({ scenario: 'complaint' })),
        route: 'fallback',
      }),
    ).toEqual({ status: 'unavailable', reason: 'No reviewed wording fits this reply.' })
  })
})

describe('renderScenarioReply for a written review', () => {
  const complaint = resolved(
    { scenario: 'complaint' },
    {
      rating: 2,
      positive: false,
      allowCelebration: false,
      greeting: 'hello',
      closing: 'legacy',
      contact: 'manager@casa-azul.test',
      signer: { name: 'Ana Ruiz', title: 'Manager' },
      style: {
        register: 'neutral',
        detail: 'specific',
        opening: 'regret',
        order: 'issue_first',
        length: { min: 8, max: 45 },
        variety: false,
      },
    },
  )
  const body = 'We are sorry the room was not ready when you arrived after a long trip.'

  it('wraps a checked body in the negative frame and leaves out the built-in closing', () => {
    expect(
      text(renderScenarioReply({ ...input(complaint), route: 'written', body })),
    ).toBe(
      [
        'Hello Maya,',
        body,
        "If you're open to it, please get in touch at manager@casa-azul.test.",
        'Sincerely,\nAna Ruiz, Manager',
      ].join('\n\n'),
    )
  })

  it.each([
    [
      'en-Latn',
      "If you're open to it, please get in touch at manager@casa-azul.test.",
      ['Sincerely,', 'Kind regards,', 'Best regards,'],
    ],
    [
      'es-Latn',
      'Si le parece bien, comuníquese con nosotros en manager@casa-azul.test.',
      ['Atentamente,', 'Saludos cordiales,', 'Un cordial saludo,'],
    ],
    [
      'bg-Cyrl',
      'Ако желаете, свържете се с нас на manager@casa-azul.test.',
      ['С уважение,'],
    ],
  ] as const)(
    'leaves the offer to check the issue in the body and keeps a formal sign-off in %s',
    (languageGroup, invitation, signOff) => {
      const current = {
        ...complaint,
        languageGroup,
        languageTag: languageGroup,
        style: { ...complaint.style, register: 'formal' as const },
      }
      for (const choice of [0, 1, 2]) {
        const parts = scenarioParts(
          input(current, { choices: { contactSentence: choice, signOff: choice } }),
        )
        expect(parts.contact).toBe(invitation)
        expect(parts.signature).toBe(
          signOff[choice % signOff.length]! + '\nAna Ruiz, Manager',
        )
      }
    },
  )

  it('keeps the property’s own approved invitation and signing rotation', () => {
    const custom = voice({
      overriddenFields: [],
      localized: {
        'en-Latn': {
          contactSentences: [
            'We’re here to help at {contact}.',
            'Please write to {contact}.',
          ],
          signOffWords: { negative: ['Sincerely,', 'Yours truly,'] },
        },
      },
    })
    expect(
      scenarioParts(
        input(
          { ...complaint, style: { ...complaint.style, register: 'formal' } },
          { voice: custom, choices: { contactSentence: 1, signOff: 1 } },
        ),
      ),
    ).toMatchObject({
      contact: 'Please write to manager@casa-azul.test.',
      signature: 'Yours truly,\nAna Ruiz, Manager',
    })
  })

  it('keeps a deliberately saved closing for the band', () => {
    const custom = voice({
      overriddenFields: [],
      localized: {
        'en-Latn': { closings: { negative: ['Thank you for raising this with us.'] } },
      },
    })
    expect(
      text(
        renderScenarioReply({
          ...input(complaint, { voice: custom }),
          route: 'written',
          body,
        }),
      ),
    ).toContain(`${body}\n\nIf you're open to it`)
    expect(
      text(
        renderScenarioReply({
          ...input(complaint, { voice: custom }),
          route: 'written',
          body,
        }),
      ),
    ).toContain('Thank you for raising this with us.\n\nSincerely,')
  })

  it.each([
    'We look forward to hosting you in the future.',
    'Come visit us soon.',
    'We hope you will give us another chance.',
    'We appreciate your kind words about our team.',
    'Please stay with us on a future trip.',
    'We are delighted you enjoyed the view.',
    'Thank you for the five-star rating.',
  ])(
    'keeps a five-star billing reply free of a saved promotional closing, %s',
    (closing) => {
      const saved = voice({
        overriddenFields: [],
        localized: { 'en-Latn': { closings: { negative: [closing] } } },
      })
      const money = {
        ...complaint,
        rating: 5,
        scope: { ...complaint.scope, scenario: 'money' as const },
      }
      const parts = scenarioParts(input(money, { voice: saved }))
      expect(parts.closing).toBeNull()
      expect(parts.emoji).toBeNull()
      expect(parts.contact).toContain('manager@casa-azul.test')
      expect(parts.signature).toContain('Ana Ruiz, Manager')
    },
  )

  it('keeps real property and manager names containing ordinary invitation words', () => {
    const team = { ...complaint, signer: 'team' as const }
    expect(
      scenarioParts(input(team, { propertyName: 'Back Bay Inn' })).signature,
    ).toContain('Back Bay Inn Management')
    expect(
      scenarioParts(input(team, { propertyName: 'Next Door Cafe' })).signature,
    ).toContain('Next Door Cafe Management')
    const named = { ...complaint, signer: { name: 'Jean Back', title: 'Manager' } }
    expect(scenarioParts(input(named)).signature).toContain('Jean Back, Manager')
  })

  it('rejects a return invitation saved as a team name', () => {
    const saved = { ...complaint, signer: { team: 'Join us next time' } }
    expect(scenarioParts(input(saved)).signature).toBeNull()
  })

  it('enforces the body length for the case', () => {
    expect(
      renderScenarioReply({
        ...input(complaint),
        route: 'written',
        body: 'Sorry about that.',
      }),
    ).toEqual({
      status: 'unavailable',
      reason: 'Use between 8 and 45 words for this kind of review.',
    })
  })

  it('never names the guest in a serious concern', () => {
    const serious = resolved(
      { scenario: 'serious' },
      { ...complaint, scope: { ...complaint.scope, scenario: 'serious' } },
    )
    expect(scenarioParts(input(serious)).greeting).toBe('Hello,')
  })

  it('omits legacy wording with an unsupported field, a custom return invitation and an unsafe contact', () => {
    const legacy = voice({
      overriddenFields: [],
      localized: {
        'en-Latn': {
          contactSentences: ['Call {manager_phone} today.'],
          closings: { positiveText: ['We would love to welcome you back!'] },
        },
      },
    })
    const parts = scenarioParts(
      input(
        resolved(
          { scenario: 'praise_with_issue' },
          {
            allowCelebration: false,
            closing: 'legacy',
            contact: 'manager@casa-azul.test',
          },
        ),
        { voice: legacy },
      ),
    )
    expect(parts.closing).toBeNull()
    expect(parts.contact).toBe(
      'If you’d like to share more, you can reach us at manager@casa-azul.test.',
    )
    expect(
      scenarioParts(
        input(resolved({ scenario: 'complaint' }, { contact: 'see www.casa.test' })),
      ).contact,
    ).toBeNull()
    expect(
      scenarioParts(
        input(
          resolved({ scenario: 'complaint' }, { contact: 'manager@casa-azul.test' }),
          {
            voice: legacy,
          },
        ),
      ).contact,
    ).toBeNull()
  })

  it('celebrates written praise with a return invitation and the emoji on the closing', () => {
    const praise = resolved(
      { scenario: 'praise' },
      { closing: 'return', emojiMode: 'positive', signer: null },
    )
    expect(
      text(
        renderScenarioReply({
          ...input(praise, { voice: emojiVoice }),
          route: 'written',
          body: 'Thank you for the lovely words about breakfast.',
        }),
      ),
    ).toBe(
      'Hi Maya,\n\nThank you for the lovely words about breakfast.\n\nWe hope to see you again soon. 💛',
    )
  })

  it('drops a closing the body already says', () => {
    const neutral = resolved(
      { scenario: 'unclear' },
      { greeting: null, signer: null, closing: 'neutral', allowCelebration: false },
    )
    expect(
      text(
        renderScenarioReply({
          ...input(neutral),
          route: 'written',
          body: 'Thank you for letting us know.',
        }),
      ),
    ).toBe('Thank you for letting us know.')
  })

  it('leaves the signature out when the business name is unsafe', () => {
    expect(
      scenarioParts(
        input(resolved({ scenario: 'praise' }), { propertyName: 'Casa {first_name}' }),
      ).signature,
    ).toBeNull()
    expect(
      scenarioParts(
        input(resolved({ scenario: 'praise' }, { signer: { name: 'Ana {x}' } })),
      ).signature,
    ).toBeNull()
  })

  it('refuses a body that fails the reply checks', () => {
    expect(
      renderScenarioReply({
        ...input(complaint),
        route: 'written',
        body: 'We are sorry about the room. Book now and enjoy a free night with us.',
      }),
    ).toMatchObject({ status: 'unavailable' })
  })
})

describe('renderScenarioReply for a library choice', () => {
  it('loads just a written body with the visit word and manual fields', () => {
    const result = renderScenarioReply({
      ...input(resolved({ scenario: 'praise' }, { contact: 'manager@casa-azul.test' })),
      route: 'library',
      body: 'Thank you for your {visit_word}; {staff_name} enjoyed meeting you.',
    })
    expect(result).toEqual({
      status: 'ready',
      text: 'Thank you for your visit; {staff_name} enjoyed meeting you.',
      body: 'Thank you for your visit; {staff_name} enjoyed meeting you.',
      languageTag: 'en-Latn',
      parts: {
        greeting: null,
        contact: null,
        closing: null,
        signature: null,
        emoji: null,
      },
      wordingId: null,
    })
  })

  it('frames only approved rating wording', () => {
    const rating = resolved(
      { scenario: 'stars_3', language: 'es-Latn' },
      {
        languageGroup: 'es-Latn',
        languageTag: 'es-Latn',
        rating: 3,
        positive: false,
        allowCelebration: false,
        greeting: 'hello',
      },
    )
    expect(
      text(
        renderScenarioReply({
          ...input(rating, { reviewerDisplayName: null }),
          route: 'library',
          body: 'Gracias por su valoración.',
        }),
      ),
    ).toBe('Hola,\n\nGracias por su valoración.\n\nAtentamente,\nGerencia de Casa Azul')
    expect(
      renderScenarioReply({
        ...input(rating),
        route: 'library',
        body: 'Esperamos verle de nuevo pronto.',
      }),
    ).toEqual({
      status: 'unavailable',
      reason: 'This saved reply does not suit a rating without a written review.',
    })
  })
})

describe('scenarioParts', () => {
  it.each<[BuiltinReplyVoiceLanguageGroup, string]>([
    ['en-Latn', 'Warm regards,\nCasa Azul Team'],
    ['es-Latn', 'Saludos cordiales,\nEquipo de Casa Azul'],
    ['bg-Cyrl', 'Поздрави,\nЕкипът на Casa Azul'],
  ])('signs positive %s replies as the team', (languageGroup, signature) => {
    expect(
      scenarioParts(
        input(
          resolved({ scenario: 'stars_4_5', language: languageGroup }, { languageGroup }),
        ),
      ).signature,
    ).toBe(signature)
  })

  it('rotates past an unsafe sign-off word and keeps the signer', () => {
    const custom = voice({
      overriddenFields: [],
      localized: { 'en-Latn': { signOffWords: { positive: ['Cheers {first_name},'] } } },
    })
    expect(
      scenarioParts(input(resolved({ scenario: 'praise' }), { voice: custom })).signature,
    ).toBe('Casa Azul Team')
  })

  it('omits every part the resolved case leaves out', () => {
    expect(
      scenarioParts(
        input(resolved({ scenario: 'praise' }, { greeting: null, signer: null }), {
          voice: emojiVoice,
        }),
      ),
    ).toEqual({
      greeting: null,
      contact: null,
      closing: null,
      signature: null,
      emoji: null,
    })
  })
})
