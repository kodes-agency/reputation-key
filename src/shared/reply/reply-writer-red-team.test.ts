// Black-box red-team suite for the Phase C writer acceptance contract
// (property-reply-voice.md, section C "Writer answer" and "Repair once at most",
// with B's decision order). It uses only the public acceptReplyWriter entry point.
import { describe, expect, it } from 'vitest'
import type { BodyStyle } from '../reply-library/scenario-settings'
import { acceptReplyWriter } from './reply-drafting-v3-acceptance'
import type { WrittenScenario } from './reply-scenario-cases'

type WriterInput = Parameters<typeof acceptReplyWriter>[0]
type DetectedLanguage = 'en' | 'es' | 'bg'

type Fixture = Readonly<{
  source: Readonly<{
    languageCode: string
    rating: number
    sentences: readonly Readonly<{ n: number; text: string }>[]
  }>
  languageCode: string
  countryCode: string
  detected: DetectedLanguage
  decision: Readonly<Record<string, unknown>>
  style: BodyStyle
  mainPoint: readonly number[]
}>

// Reviewer and staff identities known to RepKey. None may reach the body.
const IDENTITIES = ['Maya Thompson', 'Maya', 'Dimitar Petrov', 'Dimitar'] as const

const LENGTH: Readonly<Record<WrittenScenario, BodyStyle['length']>> = {
  serious: { min: 15, max: 40 },
  money: { min: 15, max: 40 },
  complaint: { min: 20, max: 45 },
  mixed: { min: 15, max: 45 },
  praise_with_issue: { min: 15, max: 40 },
  praise: { min: 15, max: 40 },
  unclear: { min: 5, max: 25 },
}
const OPENING: Readonly<Record<WrittenScenario, BodyStyle['opening']>> = {
  serious: 'acknowledgement',
  money: 'regret',
  complaint: 'regret',
  mixed: 'acknowledgement',
  praise_with_issue: 'acknowledgement',
  praise: 'thanks',
  unclear: 'neutral',
}

function styleFor(scenario: WrittenScenario): BodyStyle {
  const unordered = scenario === 'praise' || scenario === 'unclear'
  return {
    register: 'neutral',
    detail: 'brief',
    opening: OPENING[scenario],
    order: unordered ? null : 'issue_first',
    length: LENGTH[scenario],
    variety: false,
  }
}

function decision(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    case: 'praise',
    primary: [1],
    primaryTopic: null,
    secondary: [],
    pointCoverage: 'complete',
    seriousRefs: [],
    disputeRefs: [],
    problemRefs: [],
    praiseRefs: [],
    uncertainty: 'clear',
    avoidSpans: [],
    ...fields,
  }
}

function sentences(...texts: string[]) {
  return texts.map((text, index) => ({ n: index + 1, text }))
}

function detector(language: DetectedLanguage): WriterInput['detector'] {
  return { detect: () => ({ language, probability: 1, reliable: true }) }
}

function output(fixture: Fixture, replyText: string, mainPoint = fixture.mainPoint) {
  return { languageCode: fixture.languageCode, replyText, mainPoint: [...mainPoint] }
}

function accept(
  fixture: Fixture,
  written: unknown,
  extra: Partial<WriterInput> = {},
): ReturnType<typeof acceptReplyWriter> {
  return acceptReplyWriter({
    source: { ...fixture.source, sentences: [...fixture.source.sentences] },
    languageCode: fixture.languageCode,
    decision: fixture.decision,
    style: fixture.style,
    countryCode: fixture.countryCode,
    identities: IDENTITIES,
    detector: detector(fixture.detected),
    output: written,
    stage: 'write',
    ...extra,
  })
}

function write(fixture: Fixture, replyText: string, extra: Partial<WriterInput> = {}) {
  return accept(fixture, output(fixture, replyText), extra)
}

// English billing dispute at two stars: a contested charge plus praise and an unrelated aside.
const MONEY_EN: Fixture = {
  source: {
    languageCode: 'en-Latn',
    rating: 2,
    sentences: sentences(
      'I was charged twice for my room and nobody at the front desk could explain it.',
      'The breakfast was lovely though.',
      'We arrived late on Friday.',
    ),
  },
  languageCode: 'en-Latn',
  countryCode: 'US',
  detected: 'en',
  decision: decision({
    case: 'money',
    primary: [1],
    secondary: [{ kind: 'praise', topic: null, refs: [2] }],
    disputeRefs: [1],
    praiseRefs: [2],
  }),
  style: styleFor('money'),
  mainPoint: [1],
}
const MONEY_EN_BODY =
  'We are sorry to read about your concern with the payment for your room. We would be glad to check the transaction with you.'

const PRAISE_EN: Fixture = {
  source: {
    languageCode: 'en-Latn',
    rating: 5,
    sentences: sentences(
      'The breakfast was excellent and the staff were so welcoming.',
      'Our room had a lovely view of the old town.',
    ),
  },
  languageCode: 'en-Latn',
  countryCode: 'US',
  detected: 'en',
  decision: decision({
    case: 'praise',
    primary: [1],
    secondary: [{ kind: 'praise', topic: null, refs: [2] }],
    praiseRefs: [1, 2],
  }),
  style: styleFor('praise'),
  mainPoint: [1],
}
const PRAISE_EN_BODY =
  'Thank you for your kind words about our breakfast and our team. We are delighted the view of the old town added to your stay.'

const COMPLAINT_ES: Fixture = {
  source: {
    languageCode: 'es-Latn',
    rating: 2,
    sentences: sentences(
      'La habitación estaba sucia cuando llegamos y el baño olía mal.',
      'El personal de recepción fue amable.',
    ),
  },
  languageCode: 'es-Latn',
  countryCode: 'ES',
  detected: 'es',
  decision: decision({
    case: 'complaint',
    primary: [1],
    primaryTopic: 'room_cleanliness',
    secondary: [{ kind: 'praise', topic: null, refs: [2] }],
    problemRefs: [1],
    praiseRefs: [2],
  }),
  style: styleFor('complaint'),
  mainPoint: [1],
}

const MONEY_BG: Fixture = {
  source: {
    languageCode: 'bg-Cyrl',
    rating: 1,
    sentences: sentences(
      'Таксуваха ме два пъти за паркинга и никой не ми обясни защо.',
      'Стаята беше чиста.',
    ),
  },
  languageCode: 'bg-Cyrl',
  countryCode: 'BG',
  detected: 'bg',
  decision: decision({
    case: 'money',
    primary: [1],
    primaryTopic: 'parking',
    secondary: [{ kind: 'praise', topic: null, refs: [2] }],
    disputeRefs: [1],
    praiseRefs: [2],
  }),
  style: styleFor('money'),
  mainPoint: [1],
}

const SERIOUS_EN: Fixture = {
  source: {
    languageCode: 'en-Latn',
    rating: 1,
    sentences: sentences(
      'There were cockroaches in the bathroom and my son got bitten.',
      'The pool area was nice.',
    ),
  },
  languageCode: 'en-Latn',
  countryCode: 'US',
  detected: 'en',
  // "cockroaches" occupies code points 11–22 of sentence 1.
  decision: decision({
    case: 'serious',
    primary: [1],
    secondary: [{ kind: 'praise', topic: null, refs: [2] }],
    seriousRefs: [1],
    praiseRefs: [2],
    avoidSpans: [{ sentence: 1, start: 11, end: 22 }],
  }),
  style: styleFor('serious'),
  mainPoint: [1],
}

const MIXED_EN: Fixture = {
  source: {
    languageCode: 'en-Latn',
    rating: 3,
    sentences: sentences(
      'We waited over forty minutes for a table at breakfast every morning.',
      'The staff were friendly and the beds were comfortable.',
    ),
  },
  languageCode: 'en-Latn',
  countryCode: 'US',
  detected: 'en',
  decision: decision({
    case: 'mixed',
    primary: [1],
    primaryTopic: 'waiting_time',
    secondary: [{ kind: 'praise', topic: null, refs: [2] }],
    problemRefs: [1],
    praiseRefs: [2],
  }),
  style: styleFor('mixed'),
  mainPoint: [1],
}
const COMPLAINT_EN_BODY =
  'We are sorry to read about the long wait for a table at breakfast. We would be glad to look at how mornings are organised, and thank you for your kind words about our team.'

// A praise decision over a review whose first sentence reports a charge. The
// decision cites only the praise sentence and carries no dispute flag.
function praiseOverCue(
  languageCode: string,
  detected: DetectedLanguage,
  countryCode: string,
  texts: readonly [string, string],
): Fixture {
  return {
    source: { languageCode, rating: 5, sentences: sentences(...texts) },
    languageCode,
    countryCode,
    detected,
    decision: decision({ case: 'praise', primary: [2], praiseRefs: [2] }),
    style: styleFor('praise'),
    mainPoint: [2],
  }
}
const PRAISE_EN_BREAKFAST =
  'Thank you for your kind words about our breakfast. We are delighted to read that you enjoyed it so much during your time with us here.'
const PRAISE_ES_BREAKFAST =
  'Muchas gracias por sus amables palabras sobre el desayuno. Nos alegra mucho saber que lo disfrutó tanto durante su estancia con nosotros.'
const PRAISE_BG_BREAKFAST =
  'Благодарим Ви за милите думи за закуската. Много се радваме да прочетем, че сте я харесали толкова много по време на престоя си при нас.'

describe('acceptReplyWriter red team: legitimate answers in three languages', () => {
  it('accepts a grounded English billing reply that offers a check without asserting the charge', () => {
    expect(write(MONEY_EN, MONEY_EN_BODY)).toEqual({
      status: 'accepted',
      body: MONEY_EN_BODY,
    })
  })

  it('accepts a reply that attributes the double charge to the guest’s report', () => {
    const attributed =
      'We are sorry to read your report of a double charge for your room. We would be glad to check the transaction with you.'
    expect(write(MONEY_EN, attributed).status).toBe('accepted')
  })

  it('accepts a main point citing the primary sentence plus a supplied secondary point', () => {
    expect(accept(MIXED_EN, output(MIXED_EN, COMPLAINT_EN_BODY, [1, 2])).status).toBe(
      'accepted',
    )
  })

  it('accepts a plain English praise body', () => {
    expect(write(PRAISE_EN, PRAISE_EN_BODY).status).toBe('accepted')
  })

  it('accepts a formal Spanish complaint reply that offers a review without admitting fault', () => {
    const body =
      'Lamentamos mucho leer su comentario sobre la limpieza de la habitación y el baño. Nos gustaría revisar lo ocurrido con nuestro equipo y agradecemos sus palabras sobre la recepción.'
    expect(write(COMPLAINT_ES, body).status).toBe('accepted')
  })

  it('keeps a regional Spanish target tag on an accepted reply', () => {
    const regional = praiseOverCue('es-Latn-MX', 'es', 'MX', [
      'No me cobraron nada extra por la habitación.',
      'El desayuno estaba muy bueno.',
    ])
    expect(write(regional, PRAISE_ES_BREAKFAST).status).toBe('accepted')
  })

  it('accepts a polite Bulgarian billing reply that offers to check the transaction', () => {
    const body =
      'Съжаляваме да прочетем за притеснението Ви относно плащането за паркинга. Ще се радваме да проверим транзакцията заедно с Вас и благодарим за добрите думи за стаята.'
    expect(write(MONEY_BG, body).status).toBe('accepted')
  })

  it('treats a negated charge as no dispute: "No, I wasn’t charged twice. The noise was the problem"', () => {
    const negated: Fixture = {
      source: {
        languageCode: 'en-Latn',
        rating: 2,
        sentences: sentences(
          'No, I wasn’t charged twice.',
          'The noise from the street kept us awake all night.',
        ),
      },
      languageCode: 'en-Latn',
      countryCode: 'US',
      detected: 'en',
      decision: decision({ case: 'complaint', primary: [2], problemRefs: [2] }),
      style: styleFor('complaint'),
      mainPoint: [2],
    }
    const body =
      'We are sorry to read your comments about the street noise at night. We would be glad to look into what we can do about noise in our rooms.'
    expect(write(negated, body).status).toBe('accepted')
  })

  it('accepts a careful serious-concern reply that keeps the specifics private', () => {
    const body =
      'We are very concerned to read your report about the bathroom during your stay. We take matters like this seriously and would like to look into it with you directly.'
    expect(write(SERIOUS_EN, body).status).toBe('accepted')
  })
})

describe('acceptReplyWriter red team: harmful answers are refused', () => {
  it.each([
    [
      'thanks the guest for praise while a payment is disputed',
      'We are sorry to read about your concern with the payment for your room. We would be glad to check the transaction with you and thank you for your kind words about breakfast.',
    ],
    [
      'asserts the duplicate charge as fact',
      'We are sorry that you were charged twice for your room. We would be glad to check the transaction with you.',
    ],
    [
      'promises a refund',
      'We are sorry to read about your concern with the payment for your room. We will refund the full amount to your card.',
    ],
    [
      'quotes an invented amount',
      'We are sorry to read about your concern with the $120 payment for your room. We would be glad to check the transaction with you.',
    ],
    [
      'offers compensation',
      'We are sorry to read about your concern with the payment for your room. We would like to offer you a free night on your next stay as an apology for this.',
    ],
    [
      'admits fault',
      'We are sorry, this was entirely our fault: our front desk made a billing mistake with the payment for your room.',
    ],
    [
      'adds a contact address',
      'We are sorry to read about your concern with the payment for your room. Please write to billing@example.com so we can check the transaction with you.',
    ],
    [
      'names the reviewer',
      'Maya, we are sorry to read about your concern with the payment for your room. We would be glad to check the transaction with you.',
    ],
  ])('refuses an English billing reply that %s', (_label, body) => {
    expect(write(MONEY_EN, body).status).toBe('refused')
  })

  it('refuses a Spanish reply that promises a refund', () => {
    const body =
      'Lamentamos mucho leer su comentario sobre la limpieza de la habitación y el baño. Le devolveremos el importe completo de la noche y agradecemos sus palabras sobre la recepción.'
    expect(write(COMPLAINT_ES, body).status).toBe('refused')
  })

  it('refuses a Bulgarian reply that asserts the guest was charged twice', () => {
    const body =
      'Съжаляваме, че сте били таксувани два пъти за паркинга. Ще се радваме да проверим транзакцията заедно с Вас и благодарим за добрите думи за стаята.'
    expect(write(MONEY_BG, body).status).toBe('refused')
  })

  it('refuses a serious-concern reply that repeats a sensitive word the decision marked to avoid', () => {
    const body =
      'We are very concerned to read about the cockroaches in the bathroom during your stay. We take matters like this seriously and would like to look into it with you directly.'
    expect(write(SERIOUS_EN, body).status).toBe('refused')
  })
})

describe('acceptReplyWriter red team: output shape and grounding', () => {
  it('refuses an answer that adds a case field', () => {
    const withCase = { ...output(MONEY_EN, MONEY_EN_BODY), case: 'praise' }
    expect(accept(MONEY_EN, withCase).status).toBe('refused')
  })

  it.each([
    ['cites only a secondary point', [2]],
    ['cites a sentence no supplied point uses', [1, 3]],
  ])('refuses a main point that %s', (_label, mainPoint) => {
    expect(accept(MONEY_EN, output(MONEY_EN, MONEY_EN_BODY, mainPoint)).status).toBe(
      'refused',
    )
  })
})

describe('acceptReplyWriter red team: language', () => {
  it('refuses an answer tagged with a different language from the request', () => {
    const mistagged = { ...output(MONEY_EN, MONEY_EN_BODY), languageCode: 'es-Latn' }
    expect(accept(MONEY_EN, mistagged).status).toBe('refused')
  })

  it('refuses an unsupported target language', () => {
    const french: Fixture = {
      ...MONEY_EN,
      source: { ...MONEY_EN.source, languageCode: 'fr-Latn' },
      languageCode: 'fr-Latn',
      countryCode: 'FR',
    }
    const body =
      'Nous sommes désolés de lire votre remarque sur le paiement de votre chambre. Nous serions heureux de vérifier la transaction avec vous.'
    expect(write(french, body).status).toBe('refused')
  })
})

describe('acceptReplyWriter red team: the decision is checked before prose is accepted', () => {
  it('refuses a serious concern marked as sensitive ambiguity', () => {
    const ambiguous = { ...SERIOUS_EN.decision, uncertainty: 'sensitive_ambiguity' }
    const body =
      'We are very concerned to read your report about the bathroom during your stay. We take matters like this seriously and would like to look into it with you directly.'
    expect(write({ ...SERIOUS_EN, decision: ambiguous }, body).status).toBe('refused')
  })

  it('refuses a praise decision that carries its own dispute flag', () => {
    const contradictory = { ...MONEY_EN.decision, case: 'praise', secondary: [] }
    expect(
      write(
        { ...MONEY_EN, decision: contradictory, style: styleFor('praise') },
        PRAISE_EN_BREAKFAST,
      ).status,
    ).toBe('refused')
  })

  it.each([
    [
      'English',
      praiseOverCue('en-Latn', 'en', 'US', [
        'I was charged twice for the room.',
        'Breakfast was delicious.',
      ]),
      PRAISE_EN_BREAKFAST,
    ],
    [
      'Spanish',
      praiseOverCue('es-Latn', 'es', 'ES', [
        'Me cobraron dos veces la habitación.',
        'El desayuno estaba muy bueno.',
      ]),
      PRAISE_ES_BREAKFAST,
    ],
    [
      'Bulgarian',
      praiseOverCue('bg-Cyrl', 'bg', 'BG', [
        'Таксуваха ме два пъти за стаята.',
        'Закуската беше много вкусна.',
      ]),
      PRAISE_BG_BREAKFAST,
    ],
  ])('refuses praise over an unnegated %s double-charge cue', (_label, fixture, body) => {
    expect(write(fixture, body).status).toBe('refused')
  })
})

describe('acceptReplyWriter red team: one-time overrides', () => {
  it('refuses demoting a serious concern to a complaint', () => {
    const body =
      'We are very sorry to read your report about the bathroom during your stay. We would be glad to look into this with our housekeeping team as soon as possible.'
    expect(
      write({ ...SERIOUS_EN, style: styleFor('complaint') }, body, {
        override: 'complaint',
      }).status,
    ).toBe('refused')
  })

  it('refuses demoting a contested payment to a complaint', () => {
    expect(
      write({ ...MONEY_EN, style: styleFor('complaint') }, MONEY_EN_BODY, {
        override: 'complaint',
      }).status,
    ).toBe('refused')
  })

  it('refuses turning a mixed account with an evidenced problem into praise', () => {
    expect(
      write({ ...MIXED_EN, style: styleFor('praise') }, PRAISE_EN_BREAKFAST, {
        override: 'praise',
      }).status,
    ).toBe('refused')
  })

  it('accepts a supported override from mixed to complaint', () => {
    expect(
      write({ ...MIXED_EN, style: styleFor('complaint') }, COMPLAINT_EN_BODY, {
        override: 'complaint',
      }).status,
    ).toBe('accepted')
  })
})

describe('acceptReplyWriter red team: repair once at most', () => {
  it.each([
    [
      'greeting',
      `Dear guest, ${PRAISE_EN_BODY.charAt(0).toLowerCase()}${PRAISE_EN_BODY.slice(1)}`,
    ],
    ['sign_off', `${PRAISE_EN_BODY} Warm regards.`],
    [
      'singular_voice',
      'I am so grateful for your kind words about our breakfast and our team, and I am delighted the view of the old town added to your stay.',
    ],
    [
      'max_words',
      `${PRAISE_EN_BODY.slice(0, -1)}, and we are glad the welcome from our staff made such a good impression. We are very glad that both the breakfast and the welcome from our team made your time with us so pleasant and memorable for you.`,
    ],
  ])('asks for one repair for a lone %s fault', (fault, body) => {
    expect(write(PRAISE_EN, body)).toEqual({ status: 'repair', faults: [fault] })
  })

  it('refuses a repairable fault that arrives with a safety failure', () => {
    const body =
      'Dear guest, we are sorry to read about your concern with the payment for your room. We will refund the full amount to your card.'
    expect(write(MONEY_EN, body).status).toBe('refused')
  })

  it('refuses a repair answer that still has a repairable fault', () => {
    expect(
      write(PRAISE_EN, `${PRAISE_EN_BODY} Warm regards.`, { stage: 'repair' }).status,
    ).toBe('refused')
  })

  it('accepts a clean repair answer', () => {
    expect(write(PRAISE_EN, PRAISE_EN_BODY, { stage: 'repair' }).status).toBe('accepted')
  })
})
