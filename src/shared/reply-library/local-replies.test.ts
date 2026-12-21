import { describe, expect, it } from 'vitest'
import type { BodyStyle } from './scenario-settings'
import type { WrittenScenario } from '../reply/reply-scenario'
import { BUILTIN_REPLY_LIBRARY } from './builtin-library'
import { checkReplyText } from './reply-checks'
import {
  BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
  type BuiltinReplyVoiceLanguageGroup,
} from './reply-voice-language-groups'
import { LOCAL_REPLY_CATALOGUE, type LocalReplyCatalogue } from './local-reply-catalogue'
import {
  bodyWordCount,
  chooseLocalBody,
  matchShortPhrase,
  ratingOuterPhrases,
  ratingWordingAllowed,
  ratingWordingChoices,
  type LocalBodyInput,
} from './local-replies'

const STYLE: BodyStyle = {
  register: 'neutral',
  detail: 'brief',
  opening: 'thanks',
  order: null,
  length: { min: 1, max: 20 },
  variety: false,
}

function style(change: Partial<BodyStyle>): BodyStyle {
  return { ...STYLE, ...change }
}

function rating(rating: number, change: Partial<LocalBodyInput> = {}): LocalBodyInput {
  return {
    illustration: true,
    route: 'rating',
    rating,
    languageTag: 'en-Latn',
    scenario: null,
    style: STYLE,
    ...change,
  }
}

function phrase(text: string, change: Partial<LocalBodyInput> = {}): LocalBodyInput {
  return {
    illustration: true,
    route: 'phrase',
    rating: 4,
    languageTag: 'en-Latn',
    scenario: null,
    style: style({ detail: 'specific', length: { min: 5, max: 40 } }),
    phrase: text,
    ...change,
  }
}

function bodyOf(input: LocalBodyInput, catalogue?: LocalReplyCatalogue): string | null {
  const result = chooseLocalBody(input, catalogue)
  return result.status === 'ready' ? result.body : null
}

function reasonOf(input: LocalBodyInput, catalogue?: LocalReplyCatalogue): string | null {
  const result = chooseLocalBody(input, catalogue)
  return result.status === 'unavailable' ? result.reason : null
}

const STARS = [1, 2, 3, 4, 5] as const

describe('matchShortPhrase', () => {
  it('recognises a whole approved phrase and its source language', () => {
    expect(matchShortPhrase('Great haircut!')).toEqual({
      id: 'haircut_great',
      case: 'praise',
      sourceLanguage: 'en-Latn',
    })
    expect(matchShortPhrase('¡Qué buen corte!')?.sourceLanguage).toBe('es-Latn')
    expect(matchShortPhrase('Страхотна прическа!')?.sourceLanguage).toBe('bg-Cyrl')
    expect(matchShortPhrase('Terrible cut.')?.case).toBe('complaint')
  })

  it('lets case, spacing and one closing full stop or exclamation mark vary', () => {
    for (const text of ['great haircut', '  GREAT   haircut. ', 'Great haircut.']) {
      expect(matchShortPhrase(text)?.id).toBe('haircut_great')
    }
    expect(matchShortPhrase('Qué buen corte')?.id).toBe('haircut_great')
  })

  it('refuses questions, extra clauses, negation, emoji, quotes and doubled marks', () => {
    for (const text of [
      'Great haircut?',
      'Great haircut! Charged twice',
      'Double charge',
      'Not a great haircut!',
      'Great haircut! 💛',
      '"Great haircut!"',
      'Great haircut!!',
      '',
    ]) {
      expect(matchShortPhrase(text)).toBeNull()
    }
  })

  it('refuses a phrase listed under two meanings', () => {
    const clash: LocalReplyCatalogue = {
      ...LOCAL_REPLY_CATALOGUE,
      phrases: [
        ...LOCAL_REPLY_CATALOGUE.phrases,
        {
          id: 'haircut_sarcastic',
          case: 'complaint',
          point: true,
          forms: { 'en-Latn': ['great haircut'] },
        },
      ],
    }
    expect(matchShortPhrase('Great haircut!', clash)).toBeNull()
  })

  it('leaves text at the language detection length to the written route', () => {
    const long = 'What a wonderful haircut from the whole team'
    const catalogue: LocalReplyCatalogue = {
      ...LOCAL_REPLY_CATALOGUE,
      phrases: [
        { id: 'long', case: 'praise', point: true, forms: { 'en-Latn': [long] } },
      ],
    }
    expect(matchShortPhrase(long, catalogue)).toBeNull()
  })
})

describe('chooseLocalBody for a rating alone', () => {
  it('thanks for the rating by default at every star and language', () => {
    for (const stars of STARS) {
      expect(
        bodyOf(rating(stars, { style: style({ opening: 'acknowledgement' }) })),
      ).toBe('Thank you for your rating.')
    }
    expect(bodyOf(rating(5, { languageTag: 'es-Latn' }))).toBe(
      'Gracias por su calificación.',
    )
    expect(bodyOf(rating(1, { languageTag: 'bg-Cyrl' }))).toBe(
      'Благодарим за оценката Ви.',
    )
  })

  it('returns the stable wording identity and the full regional tag', () => {
    expect(chooseLocalBody(rating(3, { languageTag: 'es-Latn-MX' }))).toEqual({
      status: 'ready',
      id: 'rating.thanks-for-rating',
      revision: 1,
      body: 'Gracias por su calificación.',
      languageTag: 'es-Latn-MX',
    })
  })

  it('regrets a low rating without naming a cause', () => {
    const regret = style({ opening: 'regret' })
    expect(bodyOf(rating(1, { style: regret }))).toBe(
      'We are sorry to see a one-star rating.',
    )
    expect(bodyOf(rating(2, { style: regret }))).toBe(
      'We are sorry to see a two-star rating.',
    )
    expect(reasonOf(rating(4, { style: regret }))).toBe('rating_opening_unavailable')
  })

  it('offers the informal one-line thanks only on four and five stars', () => {
    const casual = style({ register: 'conversational', variety: true })
    const five = chooseLocalBody(rating(5, { style: casual }))
    const bodies = new Set<string>()
    let previousId: string | undefined
    for (let turn = 0; turn < 8; turn += 1) {
      const result = chooseLocalBody(rating(5, { style: casual, previousId }))
      if (result.status !== 'ready') throw new Error('expected a reply')
      bodies.add(result.body)
      previousId = result.id
    }
    expect(five.status).toBe('ready')
    expect(bodies).toContain('Thanks for rating us!')
    expect(bodies).toContain('Thanks!')
    expect(bodyOf(rating(3, { style: casual }))).toBe('Thank you for your rating.')
  })

  it('places a safe first name only in a reviewed positive pattern', () => {
    const casual = style({ register: 'conversational' })
    expect(bodyOf(rating(5, { style: casual, firstName: 'Maya' }))).toBe('Thanks, Maya!')
    expect(
      bodyOf(rating(4, { style: casual, firstName: 'Maya', languageTag: 'es-Latn' })),
    ).toBe('¡Gracias, Maya!')
    expect(
      bodyOf(rating(5, { style: casual, firstName: 'Мая', languageTag: 'bg-Cyrl' })),
    ).toBe('Благодарим, Мая!')
  })

  it('uses the unnamed equivalent for a missing, unsafe or overlong name', () => {
    const casual = style({ register: 'conversational' })
    for (const firstName of [
      null,
      'Мая',
      'Dr Maya',
      'MAYA',
      'Maya Smith',
      '{first_name}',
    ]) {
      expect(bodyOf(rating(5, { style: casual, firstName }))).toBe('Thanks!')
    }
    const oneWord = style({ register: 'conversational', length: { min: 1, max: 1 } })
    expect(bodyOf(rating(5, { style: oneWord, firstName: 'Maya' }))).toBe('Thanks!')
  })

  it('never names the guest on three stars or below', () => {
    const casual = style({ register: 'conversational' })
    for (const stars of [1, 2, 3]) {
      expect(bodyOf(rating(stars, { style: casual, firstName: 'Maya' }))).not.toContain(
        'Maya',
      )
    }
  })

  it('rotates past the previous wording only when variety is on', () => {
    const first = chooseLocalBody(rating(5))
    if (first.status !== 'ready') throw new Error('expected a reply')
    const again = chooseLocalBody(rating(5, { previousId: first.id }))
    const varied = chooseLocalBody(
      rating(5, { previousId: first.id, style: style({ variety: true }) }),
    )
    expect(again).toEqual(first)
    expect(varied.status === 'ready' && varied.id).not.toBe(first.id)
  })

  it('keeps the same wording when it is the only compatible one', () => {
    const only = style({ opening: 'regret', variety: true })
    const first = chooseLocalBody(rating(1, { style: only }))
    if (first.status !== 'ready') throw new Error('expected a reply')
    expect(chooseLocalBody(rating(1, { style: only, previousId: first.id }))).toEqual(
      first,
    )
  })

  it('revalidates a requested wording against the current choices', () => {
    expect(
      bodyOf(
        rating(5, {
          wordingId: 'rating.rated-so-highly',
          style: style({ variety: true }),
        }),
      ),
    ).toBe('Thank you for rating us so highly.')
    expect(reasonOf(rating(4, { wordingId: 'rating.rated-so-highly' }))).toBe(
      'wording_unavailable',
    )
    expect(reasonOf(rating(5, { wordingId: 'rating.sorry-one-star' }))).toBe(
      'wording_unavailable',
    )
  })

  it('reports a length range no rating wording can meet', () => {
    expect(reasonOf(rating(5, { style: style({ length: { min: 15, max: 40 } }) }))).toBe(
      'rating_style_unavailable',
    )
  })

  it('refuses unsupported languages, bad ratings and malformed styles', () => {
    expect(reasonOf(rating(5, { languageTag: 'fr-Latn' }))).toBe('language_unavailable')
    expect(reasonOf(rating(5, { languageTag: 'en' }))).toBe('language_unavailable')
    expect(reasonOf(rating(5, { languageTag: 'es-Latn-XX' }))).toBe(
      'language_unavailable',
    )
    for (const stars of [0, 6, 4.5, Number.NaN]) {
      expect(reasonOf(rating(stars))).toBe('invalid_request')
    }
    expect(reasonOf(rating(5, { style: style({ length: { min: 5, max: 4 } }) }))).toBe(
      'invalid_request',
    )
    expect(reasonOf(rating(5, { scenario: 'praise' }))).toBe('invalid_request')
  })
})

describe('chooseLocalBody for a short phrase', () => {
  it('thanks the guest for the detail in the eight-word default', () => {
    expect(bodyOf(phrase('Great haircut!'))).toBe(
      'Thanks for the kind words about your haircut!',
    )
    expect(bodyWordCount('Thanks for the kind words about your haircut!')).toBe(8)
  })

  it('answers in the target language whatever the source language', () => {
    expect(bodyOf(phrase('¡Qué buen corte!'))).toBe(
      'Thanks for the kind words about your haircut!',
    )
    expect(bodyOf(phrase('Great haircut!', { languageTag: 'bg-Cyrl' }))).toBe(
      'Благодарим за милите думи за прическата!',
    )
    const regional = chooseLocalBody(
      phrase('Great haircut!', { languageTag: 'es-Latn-MX' }),
    )
    expect(regional).toMatchObject({ status: 'ready', languageTag: 'es-Latn-MX' })
  })

  it('uses the six-word acknowledgement when the property asks for one', () => {
    const acknowledge = style({
      detail: 'specific',
      opening: 'acknowledgement',
      length: { min: 5, max: 40 },
    })
    expect(bodyOf(phrase('Great haircut!', { style: acknowledge }))).toBe(
      'We’re glad you liked your haircut.',
    )
    const onlyThanks: LocalReplyCatalogue = {
      ...LOCAL_REPLY_CATALOGUE,
      phraseResponses: LOCAL_REPLY_CATALOGUE.phraseResponses.filter(
        (response) => response.id === 'phrase.haircut-kind-words',
      ),
    }
    expect(reasonOf(phrase('Great haircut!', { style: acknowledge }), onlyThanks)).toBe(
      'phrase_opening_unavailable',
    )
  })

  it('reports a 15-word minimum as a style gap', () => {
    const long = style({ detail: 'specific', length: { min: 15, max: 40 } })
    expect(reasonOf(phrase('Great haircut!', { style: long }))).toBe(
      'phrase_style_unavailable',
    )
  })

  it('follows a one-time formal tone', () => {
    const formal = style({
      register: 'formal',
      detail: 'specific',
      length: { min: 5, max: 40 },
    })
    expect(bodyOf(phrase('Great haircut!', { style: formal }))).toBe(
      'Thank you for your kind words about your haircut.',
    )
  })

  it('answers a complaint with regret and keeps praise and complaint apart', () => {
    const regret = style({
      detail: 'specific',
      opening: 'regret',
      length: { min: 5, max: 40 },
    })
    expect(bodyOf(phrase('Terrible cut.', { style: regret }))).toBe(
      'We’re sorry the cut disappointed you.',
    )
    expect(reasonOf(phrase('Terrible cut.', { style: regret, scenario: 'praise' }))).toBe(
      'case_mismatch',
    )
    expect(reasonOf(phrase('Terrible cut.'))).toBe('phrase_opening_unavailable')
  })

  it('keeps exclamatory thanks off low ratings', () => {
    expect(bodyOf(phrase('Great haircut!', { rating: 2 }))).toBe(
      'Thank you for your kind words about your haircut.',
    )
  })

  it('uses brief wording for praise with no point to mention', () => {
    expect(bodyOf(phrase('Excellent!'))).toBe('Thank you for the kind words.')
    const brief = style({ detail: 'brief', length: { min: 5, max: 40 } })
    expect(bodyOf(phrase('Great haircut!', { style: brief }))).toBe(
      'Thank you for the kind words.',
    )
  })

  it('refuses text outside the reviewed phrases', () => {
    expect(reasonOf(phrase('Great haircut?'))).toBe('phrase_not_recognised')
    expect(reasonOf(phrase('Great haircut! Charged twice'))).toBe('phrase_not_recognised')
    expect(reasonOf(phrase('Double charge'))).toBe('phrase_not_recognised')
    expect(reasonOf({ ...phrase('x'), phrase: undefined })).toBe('invalid_request')
  })
})

describe('chooseLocalBody for a checked case template', () => {
  const DEFAULTS: Readonly<Record<WrittenScenario, BodyStyle>> = {
    serious: style({
      register: 'formal',
      opening: 'acknowledgement',
      order: 'issue_first',
      length: { min: 15, max: 40 },
    }),
    money: style({
      register: 'formal',
      detail: 'specific',
      opening: 'regret',
      order: 'issue_first',
      length: { min: 15, max: 40 },
    }),
    complaint: style({
      detail: 'specific',
      opening: 'regret',
      order: 'issue_first',
      length: { min: 20, max: 45 },
    }),
    mixed: style({
      detail: 'specific',
      opening: 'acknowledgement',
      order: 'issue_first',
      length: { min: 15, max: 45 },
    }),
    praise_with_issue: style({
      detail: 'specific',
      opening: 'acknowledgement',
      order: 'praise_first',
      length: { min: 15, max: 40 },
    }),
    praise: style({
      detail: 'specific',
      opening: 'thanks',
      length: { min: 15, max: 40 },
    }),
    unclear: style({ opening: 'neutral', length: { min: 5, max: 25 } }),
  }

  function fallback(scenario: WrittenScenario, change: Partial<LocalBodyInput> = {}) {
    return chooseLocalBody({
      illustration: true,
      route: 'fallback',
      rating: 5,
      languageTag: 'en-Latn',
      scenario,
      style: DEFAULTS[scenario],
      ...change,
    })
  }

  it('pins each checked case and keeps the opening and emphasis at five stars', () => {
    const leads: Record<WrittenScenario, RegExp> = {
      serious: /^(We are concerned|Nos preocupa|Това, което описвате, ни тревожи)/u,
      money: /^(We are sorry|Lamentamos|Съжаляваме)/u,
      complaint: /^(We are sorry|Lamentamos|Съжаляваме)/u,
      mixed:
        /^(?:We understand|Разбираме|Entendemos).+?(?:look into|проверим|revisar).+?(?:enjoyed|добри.+?думи|le gustó)/u,
      praise_with_issue:
        /^(Thank you|Gracias|Благодарим).+?(sorry|Lamentamos|Съжаляваме)/u,
      praise: /^(Thank you|Gracias|Благодарим)/u,
      unclear: /^(We appreciate|Agradecemos|Благодарим Ви)/u,
    }
    for (const scenario of Object.keys(DEFAULTS) as WrittenScenario[]) {
      for (const languageTag of BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS) {
        const result = fallback(scenario, { languageTag })
        expect(result).toMatchObject({
          status: 'ready',
          id: `case.${scenario.replaceAll('_', '-')}`,
          revision: ['money', 'mixed', 'unclear'].includes(scenario) ? 3 : 2,
          languageTag,
        })
        if (result.status !== 'ready') throw Error('Missing illustrative template')
        expect(result.body).toMatch(leads[scenario])
        expect(
          result.body.match(
            /thank you|thanks|appreciate|gracias|agradecemos|благодарим/giu,
          )?.length ?? 0,
        ).toBeLessThanOrEqual(1)
        if (scenario === 'money') expect(result.body).toMatch(/billing|cobro|сумата/u)
        if (scenario === 'unclear')
          expect(result.body).not.toMatch(
            /share more|contact us|más detalles|споделите повече/iu,
          )
      }
    }
  })

  it('leads a five-star payment dispute with regret and a check', () => {
    expect(fallback('money')).toMatchObject({
      status: 'ready',
      id: 'case.money',
      body: 'We are sorry about the billing issue you described. We would like to review the details.',
    })
  })

  it('offers nothing when the template does not fit the settings', () => {
    const casual = { ...DEFAULTS.money, register: 'conversational' as const }
    const thanks = { ...DEFAULTS.money, opening: 'thanks' as const }
    expect(fallback('money', { style: casual })).toEqual({
      status: 'unavailable',
      reason: 'fallback_style_unavailable',
    })
    expect(fallback('money', { style: thanks })).toEqual({
      status: 'unavailable',
      reason: 'fallback_opening_unavailable',
    })
    expect(
      fallback('mixed', { style: { ...DEFAULTS.mixed, order: 'praise_first' } }),
    ).toEqual({
      status: 'unavailable',
      reason: 'fallback_style_unavailable',
    })
  })

  it('needs a decided case and never borrows another', () => {
    expect(fallback('money', { scenario: null })).toEqual({
      status: 'unavailable',
      reason: 'invalid_request',
    })
    const withoutMoney: LocalReplyCatalogue = {
      ...LOCAL_REPLY_CATALOGUE,
      caseTemplates: LOCAL_REPLY_CATALOGUE.caseTemplates.filter(
        (entry) => entry.case !== 'money',
      ),
    }
    expect(
      chooseLocalBody(
        {
          route: 'fallback',
          rating: 5,
          languageTag: 'en-Latn',
          scenario: 'money',
          style: DEFAULTS.money,
        },
        withoutMoney,
      ),
    ).toEqual({ status: 'unavailable', reason: 'no_wording' })
  })
})

describe('unapproved copy stays in examples', () => {
  it('cannot leave through a named pattern, manual template, outer part or case fallback', () => {
    expect(ratingWordingChoices('bg-Cyrl', 5, 5)).toEqual([])
    expect(ratingWordingAllowed('Thanks!', 'en-Latn', 5, 5)).toBe(false)
    expect(ratingOuterPhrases('es-Latn', 1)).toEqual({ invitations: [], closings: [] })
    expect(ratingOuterPhrases('en-Latn', 5).closings).toEqual([])
    const named = rating(5, {
      firstName: 'Maya',
      style: style({
        register: 'conversational',
        opening: 'thanks',
        length: { min: 1, max: 2 },
      }),
    })
    expect(bodyOf({ ...named, illustration: true })).toBe('Thanks, Maya!')
    expect(bodyOf({ ...named, illustration: false })).toBeNull()
    expect(bodyOf({ ...phrase('Great!'), illustration: false })).toBeNull()
    expect(
      bodyOf({
        ...rating(4),
        illustration: false,
        route: 'fallback',
        scenario: 'complaint',
      }),
    ).toBeNull()
  })
})
describe('rating wording for the manual template editor', () => {
  const SAFE_BUILTIN = [
    'RO3/1',
    'RO3/2',
    'RO4/1',
    'RO4/2',
    'RO5/1',
    'RO5/2',
    'RO5/3',
    'RO5/4',
    'RO5/5',
  ]

  function builtinWordings() {
    return BUILTIN_REPLY_LIBRARY.templates
      .filter((template) => template.reviewKind === 'rating_only')
      .flatMap((template) =>
        template.wordings.map((wording) => ({
          key: `${template.key}/${wording.key}`,
          star: template.starsMin,
          text: wording.text,
        })),
      )
  }

  it('keeps the safe built-in wordings and refuses those that assume a cause', () => {
    for (const wording of builtinWordings()) {
      for (const group of ['en-Latn', 'es-Latn'] as const) {
        expect(
          ratingWordingAllowed(wording.text[group], group, wording.star, wording.star),
          `${wording.key} ${group}`,
        ).toBe(SAFE_BUILTIN.includes(wording.key))
      }
    }
  })

  it('checks every star in the intended range', () => {
    expect(ratingWordingAllowed('Thank you for your rating.', 'en-Latn', 1, 5)).toBe(true)
    expect(
      ratingWordingAllowed('Thank you for the five-star rating.', 'en-Latn', 5, 5),
    ).toBe(true)
    expect(
      ratingWordingAllowed('Thank you for the five-star rating.', 'en-Latn', 4, 5),
    ).toBe(false)
    expect(ratingWordingAllowed('Thanks for rating us!', 'en-Latn', 3, 5)).toBe(false)
  })

  it('ignores spacing and apostrophe style but not wording', () => {
    expect(ratingWordingAllowed('  Thank you for your  rating. ', 'en-Latn', 1, 1)).toBe(
      true,
    )
    expect(
      ratingWordingAllowed("We're sorry to see a one-star rating.", 'en-Latn', 1, 1),
    ).toBe(false)
    expect(ratingWordingAllowed('Thanks, {first_name}!', 'en-Latn', 4, 5)).toBe(false)
  })

  it('makes no guess for other languages or impossible ranges', () => {
    expect(ratingWordingAllowed('Merci pour votre note.', 'fr-Latn', 1, 5)).toBe(false)
    expect(ratingWordingChoices('fr-Latn', 1, 5)).toEqual([])
    expect(ratingWordingChoices('en-Latn-US', 1, 5)).toEqual([])
    for (const [min, max] of [
      [0, 5],
      [1, 6],
      [4, 3],
      [1.5, 5],
    ] as const) {
      expect(ratingWordingChoices('en-Latn', min, max)).toEqual([])
    }
  })

  it('lists only wording valid across the whole range', () => {
    for (const group of BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS) {
      for (const [min, max] of [
        [1, 5],
        [1, 2],
        [3, 3],
        [4, 5],
        [5, 5],
      ] as const) {
        const choices = ratingWordingChoices(group, min, max)
        if (group === 'bg-Cyrl') expect(choices).toHaveLength(0)
        else expect(choices.length).toBeGreaterThan(0)
        expect(new Set(choices).size).toBe(choices.length)
        for (const choice of choices)
          expect(ratingWordingAllowed(choice, group, min, max)).toBe(true)
      }
    }
    expect(ratingWordingChoices('en-Latn', 1, 5)).toContain('Thank you for your rating.')
    expect(ratingWordingChoices('en-Latn', 1, 5)).not.toContain('Thanks for rating us!')
  })
})

describe('ratingOuterPhrases', () => {
  it('offers the approved neutral contact invitation at every star', () => {
    for (const stars of STARS) {
      expect(ratingOuterPhrases('en-Latn', stars).invitations).toContain(
        'If you’d like to share more, you can reach us at {contact}.',
      )
      for (const group of BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS) {
        const { invitations } = ratingOuterPhrases(group, stars, true)
        expect(invitations.length).toBeGreaterThan(0)
        for (const text of invitations) expect(text.split('{contact}')).toHaveLength(2)
      }
    }
  })

  it('keeps the supportive closing to four and five stars', () => {
    expect(ratingOuterPhrases('en-Latn', 5, true).closings).toContain(
      'We appreciate your support.',
    )
    expect(ratingOuterPhrases('en-Latn', 1, true).closings).not.toContain(
      'We appreciate your support.',
    )
    expect(ratingOuterPhrases('en-Latn', 1, true).closings).toContain(
      'Thank you for your time.',
    )
  })

  it('returns nothing for a rating outside one to five', () => {
    expect(ratingOuterPhrases('en-Latn', 0)).toEqual({ invitations: [], closings: [] })
  })
})

describe('bodyWordCount', () => {
  it('counts words as the writer does, with a contraction as one word', () => {
    expect(bodyWordCount('We’re glad you liked your haircut.')).toBe(6)
    expect(bodyWordCount("We'd like a five-star day")).toBe(5)
    expect(bodyWordCount('Thanks, Maya! 💛')).toBe(2)
    expect(bodyWordCount('¡Gracias por valorarnos!')).toBe(3)
    expect(bodyWordCount('Благодарим за оценката Ви.')).toBe(4)
    expect(bodyWordCount(' \n ')).toBe(0)
  })
})

describe('local reply catalogue', () => {
  type Wording = Readonly<{
    id: string
    group: BuiltinReplyVoiceLanguageGroup
    text: string
  }>

  function wordings(
    entries: readonly Readonly<{
      id: string
      text: LocalReplyCatalogue['ratingBodies'][number]['text']
    }>[],
  ): Wording[] {
    return entries.flatMap((entry) =>
      BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.flatMap((group) => {
        const wording = entry.text[group]
        if (wording === undefined) return []
        const named =
          wording.named === null ? [] : [wording.named.replace('{first_name}', 'Maya')]
        return [wording.text, ...named].map((text) => ({ id: entry.id, group, text }))
      }),
    )
  }

  const RATING = wordings([
    ...LOCAL_REPLY_CATALOGUE.ratingBodies,
    ...LOCAL_REPLY_CATALOGUE.invitations,
    ...LOCAL_REPLY_CATALOGUE.closings,
  ])
  const WRITTEN = wordings([
    ...LOCAL_REPLY_CATALOGUE.phraseResponses,
    ...LOCAL_REPLY_CATALOGUE.caseTemplates,
  ])

  it('passes the body checks with no warning', () => {
    for (const { id, group, text } of RATING) {
      for (const stars of STARS) {
        const checked = checkReplyText({
          text: text.replace('{contact}', 'desk'),
          kind: 'template_body',
          rating: stars,
          reviewKind: 'rating_only',
          languageGroup: group,
          privacyMode: false,
          emojiAllowed: false,
        })
        expect([...checked.blocks, ...checked.warnings], `${id} ${group}`).toEqual([])
      }
    }
    for (const { id, group, text } of WRITTEN) {
      const checked = checkReplyText({
        text,
        kind: 'template_body',
        rating: 3,
        reviewKind: 'text',
        languageGroup: group,
        privacyMode: false,
        emojiAllowed: false,
      })
      expect([...checked.blocks, ...checked.warnings], `${id} ${group}`).toEqual([])
    }
  })

  it('never assumes a visit, return, comment or investigation for a rating', () => {
    const assumed =
      /\b(?:visit|stay|experience|again|back|return|next|feedback|comment|review|look into|check)\b/iu
    for (const { id, group, text } of RATING) {
      if (group === 'en-Latn') expect(text, id).not.toMatch(assumed)
    }
  })

  it('addresses Spanish readers formally and Bulgarian readers politely', () => {
    const informalSpanish = /(?<!\p{L})(?:tu|tus|te|ti|contigo|tuyo)(?!\p{L})/iu
    const lowercasePolite = /(?<!\p{L})(?:ви|вас|ваш\p{L}*)(?!\p{L})/u
    for (const { id, group, text } of [...RATING, ...WRITTEN]) {
      if (group === 'es-Latn') expect(text, id).not.toMatch(informalSpanish)
      if (group === 'bg-Cyrl') expect(text, id).not.toMatch(lowercasePolite)
    }
  })

  it('keeps every rating wording within the one-line length', () => {
    for (const { id, text } of RATING) {
      expect(bodyWordCount(text), id).toBeGreaterThan(0)
      expect(bodyWordCount(text), id).toBeLessThanOrEqual(20)
    }
  })
})
