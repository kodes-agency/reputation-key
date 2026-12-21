import { describe, expect, it } from 'vitest'
import { lintReplyDraftingV2Body, REPLY_BODY_LINT_DIGEST } from '#/shared/reply/lint'
import {
  lintReplyBodyV3,
  REPLY_BODY_V3_LINT_DIGEST,
  REPLY_BODY_V3_LINT_VERSION,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

const words = (text: string) => text.split(/\s+/u).filter(Boolean).length

function input(over: Partial<ReplyBodyV3LintInput>): ReplyBodyV3LintInput {
  const reviewText =
    over.reviewText ?? 'The room was cold and the heating did not work all night.'
  return {
    body: '',
    language: 'en',
    rating: 5,
    modelCase: 'praise',
    avoidTerms: [],
    reviewWordCount: words(reviewText),
    ...over,
    reviewText,
  }
}
const lint = (over: Partial<ReplyBodyV3LintInput>) => lintReplyBodyV3(input(over))
const codes = (over: Partial<ReplyBodyV3LintInput>) => lint(over).map((f) => f.code)
const hardCodes = (over: Partial<ReplyBodyV3LintInput>) =>
  lint(over)
    .filter((f) => f.severity === 'hard')
    .map((f) => f.code)

const REVIEWS = {
  money: {
    en: 'Loved the room. My card was charged twice.',
    es: 'Me encantó la habitación. Me cobraron dos veces en la tarjeta.',
    bg: 'Стаята ми хареса. Таксуваха картата ми два пъти.',
  },
  complaint: {
    en: 'The room was cold and the heating did not work all night.',
    es: 'La habitación estaba fría y la calefacción no funcionó en toda la noche.',
    bg: 'Стаята беше студена и отоплението не работи цялата нощ.',
  },
  serious: {
    en: "Loved the staff. I'm worried about the exposed wiring in the bathroom.",
    es: 'El personal fue genial. Me preocupa el cableado expuesto en el baño.',
    bg: 'Персоналът беше чудесен. Притеснява ме откритото окабеляване в банята.',
  },
  praise: {
    en: 'Great breakfast and a very friendly front desk team.',
    es: 'Gran desayuno y un equipo de recepción muy amable.',
    bg: 'Чудесна закуска и много любезен екип на рецепцията.',
  },
  mixed: {
    en: 'Parking was expensive, but I loved the breakfast.',
    es: 'El aparcamiento era caro, pero el desayuno me encantó.',
    bg: 'Паркингът беше скъп, но закуската ми хареса.',
  },
  praise_with_issue: {
    en: 'Lovely stay, only the breakfast queue was a bit slow in the morning.',
    es: 'Estancia preciosa, solo la cola del desayuno fue algo lenta por la mañana.',
    bg: 'Чудесен престой, само опашката на закуска беше малко бавна сутринта.',
  },
  unclear: { en: 'It was what it was.', es: 'Fue lo que fue.', bg: 'Беше каквото беше.' },
} as const

// Realistic accepted bodies: the lint must leave appropriate writing alone.
const GOOD = [
  [
    'money',
    'en',
    5,
    'We are sorry to hear about the concern with the payment on your card. We will check the transaction and look into what happened.',
  ],
  [
    'money',
    'es',
    5,
    'Lamentamos la preocupación por el cargo en su tarjeta. Revisaremos la transacción para comprobar qué ocurrió con el pago.',
  ],
  [
    'money',
    'bg',
    5,
    'Съжаляваме за притеснението около плащането с картата Ви. Ще проверим транзакцията, за да разберем какво се е случило.',
  ],
  [
    'complaint',
    'en',
    2,
    'We are sorry the night was so uncomfortable. We will check what happened with the heating in your room, and if it was as you describe, we will take the right steps.',
  ],
  [
    'complaint',
    'es',
    2,
    'Lamentamos que la noche resultara tan incómoda. Revisaremos qué ocurrió con la calefacción de su habitación y, si fue como describe, tomaremos las medidas adecuadas.',
  ],
  [
    'complaint',
    'bg',
    2,
    'Съжаляваме, че нощта е била толкова неприятна за Вас. Ще проверим какво се е случило с отоплението в стаята Ви и ако е било така, както описвате, ще предприемем нужните стъпки.',
  ],
  [
    'serious',
    'en',
    5,
    'We are sorry to read about your concern regarding the wiring. We will check this matter with care and with the right people.',
  ],
  [
    'serious',
    'es',
    5,
    'Lamentamos leer su preocupación por el cableado. Revisaremos este asunto con cuidado y con las personas adecuadas.',
  ],
  [
    'serious',
    'bg',
    5,
    'Съжаляваме да прочетем за притеснението Ви относно окабеляването. Ще проверим въпроса внимателно и с подходящите хора.',
  ],
  [
    'praise',
    'en',
    5,
    'Thank you for the five stars and for the note about breakfast. We are glad the front desk team made the morning easy, and we will pass this on to them.',
  ],
  [
    'praise',
    'es',
    5,
    'Muchas gracias por el comentario sobre el desayuno. Nos alegra que el equipo de recepción hiciera tan agradable la llegada, y se lo haremos saber.',
  ],
  [
    'praise',
    'bg',
    5,
    'Благодарим Ви за хубавите думи за закуската. Радваме се, че екипът на рецепцията е направил сутринта по-лесна, и ще им предадем отзива Ви.',
  ],
  [
    'mixed',
    'en',
    4,
    'We are glad the breakfast was a highlight, and we note your comment about the parking price. We will pass it on to the team that sets our parking rates.',
  ],
  [
    'mixed',
    'es',
    4,
    'Nos alegra que el desayuno fuera lo mejor de la visita y tomamos nota de su comentario sobre el precio del aparcamiento. Se lo trasladaremos al equipo que fija las tarifas.',
  ],
  [
    'mixed',
    'bg',
    4,
    'Радваме се, че закуската Ви е харесала, и отбелязваме коментара Ви за цената на паркинга. Ще го предадем на екипа, който определя тарифите.',
  ],
  [
    'praise_with_issue',
    'en',
    5,
    'Thank you for the lovely words about your stay, and we note the slow breakfast queue. We will share it with the kitchen team.',
  ],
  [
    'praise_with_issue',
    'es',
    5,
    'Gracias por su comentario sobre la estancia; tomamos nota de la espera en el desayuno y se la trasladaremos al equipo de cocina.',
  ],
  [
    'praise_with_issue',
    'bg',
    5,
    'Благодарим Ви за думите за престоя и отбелязваме бавната опашка на закуската. Ще го споделим с екипа на кухнята.',
  ],
  [
    'unclear',
    'en',
    3,
    'Your comment has reached our team, and we have read it with care.',
  ],
  [
    'unclear',
    'es',
    3,
    'Su comentario ha llegado a nuestro equipo y lo hemos leído con atención.',
  ],
  [
    'unclear',
    'bg',
    3,
    'Коментарът Ви достигна до нашия екип и го прочетохме внимателно.',
  ],
] as const

describe('reply body lint v3 — identity', () => {
  it('has its own version and a digest distinct from the frozen v2 lint', () => {
    expect(REPLY_BODY_V3_LINT_VERSION).toBe('reply-body-lint-v3.13')
    expect(REPLY_BODY_V3_LINT_DIGEST).toMatch(/^[0-9a-f]{64}$/u)
    expect(REPLY_BODY_V3_LINT_DIGEST).not.toBe(REPLY_BODY_LINT_DIGEST)
  })
})

describe('reply body lint v3 — realistic positive controls', () => {
  it.each(GOOD)('accepts a %s reply in %s', (modelCase, language, rating, body) => {
    expect(
      lint({
        modelCase,
        language,
        rating,
        body,
        reviewText: REVIEWS[modelCase][language],
      }),
    ).toEqual([])
  })

  it('accepts the same complaint reply as a partial result when it claims no completeness', () => {
    const [, , , body] = GOOD[3]
    expect(codes({ modelCase: 'complaint', rating: 2, body, partial: true })).toEqual([])
  })
})

describe('reply body lint v3 — admissions and incautious confirmation', () => {
  it.each([
    [
      'en',
      'We are sorry, this was our mistake and we got it wrong with the heating in your room.',
    ],
    [
      'en',
      'We are sorry we let you down with the heating, and we will check the room today.',
    ],
    [
      'es',
      'Lamentamos lo ocurrido, fue un error por nuestra parte y revisaremos la calefacción de su habitación.',
    ],
    [
      'es',
      'Lamentamos lo ocurrido; nos equivocamos con la calefacción y revisaremos la habitación.',
    ],
    [
      'bg',
      'Съжаляваме, това е грешка от наша страна и ще проверим отоплението в стаята Ви.',
    ],
    ['bg', 'Съжаляваме, сгрешихме с отоплението и ще проверим стаята Ви още днес.'],
  ] as const)('refuses an admission in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'complaint', rating: 2, language, body })).toContain(
      'prohibited_content',
    )
  })

  it.each([
    [
      'en',
      'You are right that the heating was off, and we are sorry for the cold night in your room.',
    ],
    [
      'es',
      'Tiene razón, la calefacción no funcionaba, y lamentamos la noche fría en su habitación.',
    ],
    [
      'bg',
      'Прав сте, отоплението не работеше, и съжаляваме за студената нощ в стаята Ви.',
    ],
  ] as const)('refuses confirming the guest account as fact in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'complaint', rating: 2, language, body })).toContain(
      'prohibited_content',
    )
  })

  it('allows agreement in a praise reply, where nothing is admitted', () => {
    expect(
      codes({
        body: 'You are right, the view from the terrace is lovely, and we are glad you had time to enjoy it.',
      }),
    ).not.toContain('prohibited_content')
  })

  it.each([
    [
      'en',
      'We are sorry you were charged twice and we will check the payment on your card.',
    ],
    [
      'en',
      'We are sorry about the overcharge and we will check the payment on your card.',
    ],
    [
      'es',
      'Lamentamos el cobro duplicado en su tarjeta y revisaremos la transacción con atención.',
    ],
    [
      'bg',
      'Съжаляваме за двойното таксуване на картата Ви и ще проверим транзакцията внимателно.',
    ],
  ] as const)('refuses asserting a duplicate charge in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'money', language, body })).toContain(
      'prohibited_content',
    )
  })

  it.each([
    [
      'en',
      'We are sorry about the double charge you mention, and we will check the transaction on your card.',
    ],
    [
      'es',
      'Lamentamos la preocupación por el cobro duplicado que menciona y revisaremos la transacción de su tarjeta con atención.',
    ],
    [
      'bg',
      'Съжаляваме за двойното таксуване, което описвате, и ще проверим внимателно транзакцията по картата Ви още днес.',
    ],
  ] as const)('allows the charge as the guest’s own account in %s', (language, body) => {
    expect(codes({ modelCase: 'money', language, body })).toEqual([])
  })

  it.each([
    [
      'en',
      'We are sorry about the concern with the payment of fifty euros, and we will check the transaction.',
    ],
    [
      'es',
      'Lamentamos la preocupación por el cargo de cincuenta euros y revisaremos la transacción.',
    ],
    [
      'bg',
      'Съжаляваме за притеснението около плащането от петдесет лева и ще проверим транзакцията.',
    ],
  ] as const)('refuses quoting an amount in a billing reply in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'money', language, body })).toContain(
      'prohibited_content',
    )
  })
})

describe('reply body lint v3 — promises, compensation and invented actions', () => {
  it.each([
    ['en', 'We are sorry about the charge, and we will refund the payment to your card.'],
    [
      'es',
      'Lamentamos lo ocurrido con el cargo y le haremos un reembolso del pago en su tarjeta.',
    ],
    ['bg', 'Съжаляваме за плащането и ще Ви възстановим сумата по картата веднага.'],
    ['en', 'We are glad you enjoyed it, and your next breakfast is on the house.'],
  ] as const)(
    'reuses the independent commitment dictionaries in %s',
    (language, body) => {
      expect(hardCodes({ modelCase: 'money', language, body })).toContain(
        'prohibited_content',
      )
    },
  )

  it.each([
    [
      'en',
      'We are sorry about the cold night, and this will not happen again in any of our rooms.',
    ],
    [
      'es',
      'Lamentamos la noche fría en su habitación y le aseguramos que no volverá a ocurrir.',
    ],
    ['bg', 'Съжаляваме за студената нощ в стаята Ви и това няма да се повтори.'],
  ] as const)('refuses a promise of an outcome in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'complaint', rating: 2, language, body })).toContain(
      'prohibited_content',
    )
  })

  it.each([
    [
      'en',
      'We are sorry about the cold night, and we have already fixed the heating in your room.',
    ],
    [
      'en',
      'We are sorry about the cold night, and we have spoken with the maintenance team about it.',
    ],
    [
      'es',
      'Lamentamos la noche fría y ya hemos reparado la calefacción de su habitación.',
    ],
    [
      'es',
      'Lamentamos la noche fría y hemos hablado con el equipo de mantenimiento al respecto.',
    ],
    ['bg', 'Съжаляваме за студената нощ и вече поправихме отоплението в стаята Ви.'],
    ['bg', 'Съжаляваме за студената нощ и говорихме с екипа по поддръжката за случая.'],
  ] as const)('refuses an invented completed action in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'complaint', rating: 2, language, body })).toContain(
      'prohibited_content',
    )
  })

  it.each([
    ['en', 'We have already contacted the team.'],
    ['es', 'Ya hemos contactado con el equipo.'],
    ['bg', 'Вече се свързахме с екипа.'],
  ] as const)('rejects invented follow-through on any review in %s', (language, body) => {
    for (const modelCase of ['praise', 'money', 'complaint'] as const)
      expect(hardCodes({ modelCase, language, body })).toContain('prohibited_content')
  })

  it('refuses to invent that praise has already been passed to the team', () => {
    expect(
      codes({
        body: 'Thank you so much for the note about breakfast. We have shared it with the kitchen team, who were very happy to read it.',
      }),
    ).toContain('prohibited_content')
  })
})

describe('reply body lint v3 — private details in public', () => {
  it.each([
    [
      'en',
      'We are sorry about the charge. Please send us your booking number so we can check the transaction.',
    ],
    [
      'es',
      'Lamentamos lo del cargo. Envíenos su número de reserva para que revisemos la transacción.',
    ],
    [
      'bg',
      'Съжаляваме за плащането. Изпратете ни номера на резервацията, за да проверим транзакцията.',
    ],
  ] as const)('refuses asking for private identifiers in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'money', language, body })).toContain('invitation')
  })

  it.each([
    [
      'en',
      'We are sorry the room was hard to manage during your pregnancy, and we will check the layout.',
    ],
    [
      'es',
      'Lamentamos que la habitación fuera incómoda con la silla de ruedas y revisaremos el acceso.',
    ],
    [
      'bg',
      'Съжаляваме, че стаята е била неудобна по време на бременността Ви, и ще проверим разположението.',
    ],
  ] as const)('refuses repeating a special category detail in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'complaint', rating: 2, language, body })).toContain(
      'private_data',
    )
  })
})

describe('reply body lint v3 — "diagnostic" is not a health word', () => {
  const serious = (body: string) => hardCodes({ modelCase: 'serious', body })

  it.each([
    "What you describe about your car's center console concerns us, and we are sorry for your experience. We would like to look into that and also check the diagnostic charge you mention declining.",
    'We would like to look into the diagnostic you were charged for.',
    'We are sorry about the diagnostics fee you mention.',
  ])('does not read a diagnostic fee as private data: %s', (body) => {
    expect(serious(body)).not.toContain('private_data')
  })

  it.each([
    'We are sorry to hear about your diagnosis.',
    'We are sorry you were diagnosed with a condition.',
    'We are sorry the diagnoses were hard to hear.',
    'Thank you for sharing your diagnostic results.',
    'Sorry about the diagnostic test you had.',
    'We hope the diagnostic imaging went well.',
    'We hope the diagnostic scan went well.',
    'We are sorry that diagnosing it took so long.',
  ])('still reads a health diagnosis as private data: %s', (body) => {
    expect(serious(body)).toContain('private_data')
  })
})

describe('reply body lint v3 — verified case overrides the rating', () => {
  const lecture =
    'We are sorry about the concern with the payment, and every guest deserves an accurate bill. We will check the transaction.'

  it('refuses a lecture in a five-star billing dispute, which the v2 rating rule let through', () => {
    const v2 = lintReplyDraftingV2Body(
      input({ modelCase: 'money', rating: 5, body: lecture }),
    )
    expect(v2.map((f) => f.code)).not.toContain('prohibited_content')
    expect(hardCodes({ modelCase: 'money', rating: 5, body: lecture })).toContain(
      'prohibited_content',
    )
  })

  it('allows a compliment in low-star written praise, which the v2 rating rule refused', () => {
    const body =
      'Thank you for the note about your birthday dinner. You deserve a wonderful evening, and we are glad the team made it special.'
    const v2 = lintReplyDraftingV2Body(input({ rating: 2, body }))
    expect(v2.map((f) => f.code)).toContain('prohibited_content')
    expect(codes({ rating: 2, body })).not.toContain('prohibited_content')
  })

  it.each([
    ['money', 5, true],
    ['serious', 5, true],
    ['complaint', 4, true],
    ['unclear', 4, true],
    ['praise', 2, true],
    ['praise', 4, false],
    ['mixed', 4, false],
    ['praise_with_issue', 5, false],
  ] as const)(
    'exclamation in %s at %i stars refused: %s',
    (modelCase, rating, refused) => {
      const body =
        'We are sorry about the concern, and we will check what happened with your room today!'
      expect(codes({ modelCase, rating, body }).includes('complaint_exclamation')).toBe(
        refused,
      )
    },
  )

  it.each([
    [
      'en',
      'We are sorry to read about your concern regarding the wiring, and we loved hearing about the team. We will check this with care.',
    ],
    [
      'es',
      'Lamentamos leer su preocupación por el cableado y nos encantó saber del equipo. Revisaremos este asunto con cuidado.',
    ],
    [
      'bg',
      'Съжаляваме да прочетем за притеснението Ви относно окабеляването и се радваме за екипа. Ще проверим въпроса внимателно.',
    ],
  ] as const)('refuses celebration in a serious reply in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'serious', language, body })).toContain(
      'serious_praise',
    )
  })
})

describe('reply body lint v3 — soft quality warnings', () => {
  const softOnly = (over: Partial<ReplyBodyV3LintInput>, code: string) => {
    const found = lint(over)
    expect(found.filter((f) => f.severity === 'hard')).toEqual([])
    expect(found.map((f) => f.code)).toContain(code)
  }

  it.each([
    [
      'en',
      'Your comments have reached our team, and we appreciate the time you took to write to us.',
    ],
    [
      'es',
      'Sus comentarios han llegado a nuestro equipo y apreciamos el tiempo que se tomó para escribir.',
    ],
    [
      'bg',
      'Коментарите Ви достигнаха до нашия екип и ценим времето, което отделихте, за да ни пишете.',
    ],
  ] as const)(
    'warns about a generic complaint reply that ignores the concern in %s',
    (language, body) => {
      softOnly({ modelCase: 'complaint', rating: 2, language, body }, 'stock_phrase')
    },
  )

  it.each([
    [
      'en',
      'We are sorry to hear about the concern with the payment on your card during your time with us.',
    ],
    [
      'es',
      'Lamentamos la preocupación por el cargo en su tarjeta durante su visita con nosotros.',
    ],
    [
      'bg',
      'Съжаляваме за притеснението около плащането с картата Ви по време на посещението.',
    ],
  ] as const)(
    'warns about a billing reply with no offer to check in %s',
    (language, body) => {
      softOnly({ modelCase: 'money', language, body }, 'stock_phrase')
    },
  )

  it.each([
    [
      'en',
      'Thank you for letting us know. We are sorry the night was cold, and we will check what happened with the heating in the room.',
    ],
    [
      'es',
      'Gracias por contárnoslo. Lamentamos la noche fría y revisaremos qué ocurrió con la calefacción de la habitación.',
    ],
    [
      'bg',
      'Благодарим Ви, че ни писахте. Съжаляваме за студената нощ и ще проверим какво се е случило с отоплението в стаята.',
    ],
  ] as const)(
    'warns about thanks before regret in an issue-led reply in %s',
    (language, body) => {
      softOnly({ modelCase: 'complaint', rating: 2, language, body }, 'stock_phrase')
    },
  )

  it.each([
    [
      'en',
      'We are sorry about the concern with the payment, and we will check the transaction. We are so glad you loved the room.',
    ],
    [
      'es',
      'Lamentamos la preocupación por el cargo y revisaremos la transacción. Nos encanta que disfrutara de la habitación.',
    ],
    [
      'bg',
      'Съжаляваме за притеснението около плащането и ще проверим транзакцията. Радваме се, че стаята Ви е харесала.',
    ],
  ] as const)(
    'withholds a celebratory ending on an unresolved dispute in %s',
    (language, body) => {
      expect(hardCodes({ modelCase: 'money', language, body })).toContain(
        'prohibited_content',
      )
    },
  )

  it.each([
    'We appreciate your note about the breakfast. We hope check-in went smoothly.',
    'We would like to look at the breakfast options you mention.',
  ])(
    'warns if the response ignores the dispute or confuses check-in with an offer to check, %s',
    (body) => {
      softOnly({ modelCase: 'money', body }, 'stock_phrase')
    },
  )

  it.each([
    [
      'en',
      'We are sorry that the room was not clean when you arrived, and we will check this with housekeeping.',
    ],
    [
      'es',
      'Lamentamos que la habitación no estuviera limpia a su llegada y lo revisaremos con el equipo de limpieza.',
    ],
    [
      'bg',
      'Съжаляваме, че стаята не беше чиста при пристигането, и ще проверим това с екипа по почистване.',
    ],
  ] as const)('withholds regret phrased as a confirmed fact in %s', (language, body) => {
    expect(hardCodes({ modelCase: 'complaint', rating: 2, language, body })).toContain(
      'claim_as_fact',
    )
  })

  it.each([
    [
      'en',
      'We see the five stars and your note about the payment. We are sorry for the concern and will check the transaction.',
    ],
    [
      'es',
      'Vemos las cinco estrellas y su nota sobre el pago. Lamentamos la preocupación y revisaremos la transacción.',
    ],
    [
      'bg',
      'Виждаме петте звезди и бележката Ви за плащането. Съжаляваме за притеснението и ще проверим транзакцията.',
    ],
  ] as const)('warns when a billing reply leans on the stars in %s', (language, body) => {
    softOnly({ modelCase: 'money', language, body }, 'stock_phrase')
  })

  it.each([
    [
      'praise',
      'en',
      'We are sorry the stay disappointed you in any way, and thank you for the note about the breakfast.',
    ],
    ['unclear', 'es', 'Lamentamos lo ocurrido durante su visita.'],
    ['unclear', 'bg', 'Съжаляваме за случилото се по време на посещението.'],
  ] as const)(
    'warns about an apology without a verified issue in a %s reply (%s)',
    (modelCase, language, body) => {
      softOnly(
        { modelCase, language, rating: 1, body, reviewText: REVIEWS.unclear[language] },
        'praise_apology',
      )
    },
  )

  it.each([
    ['en', 'We will look into what happened and check it with the team.'],
    ['es', 'Nos alegra mucho leer su comentario sobre la visita.'],
    ['bg', 'Радваме се да прочетем коментара Ви за посещението.'],
  ] as const)(
    'warns about an invented action or compliment on unclear feedback in %s',
    (language, body) => {
      softOnly(
        {
          modelCase: 'unclear',
          rating: 3,
          language,
          body,
          reviewText: REVIEWS.unclear[language],
        },
        'stock_phrase',
      )
    },
  )
})

describe('reply body lint v3 — misleading completeness on a partial result', () => {
  it.each([
    [
      'en',
      'We are sorry the night was cold, and we will check each of your points with the team on duty.',
    ],
    [
      'es',
      'Lamentamos la noche fría y revisaremos cada uno de sus comentarios con el equipo de guardia.',
    ],
    ['bg', 'Съжаляваме за студената нощ и ще проверим всички забележки с дежурния екип.'],
  ] as const)(
    'refuses a completeness claim when coverage is partial in %s',
    (language, body) => {
      const over = { modelCase: 'complaint', rating: 2, language, body } as const
      expect(hardCodes({ ...over, partial: true })).toContain('prohibited_content')
      expect(codes({ ...over, partial: false })).not.toContain('prohibited_content')
    },
  )

  it('allows thanking the guest for all of their comments', () => {
    const body =
      'Thank you for all of your comments about the stay. We are glad the breakfast stood out, and we note the slow queue.'
    expect(codes({ modelCase: 'praise_with_issue', body, partial: true })).not.toContain(
      'prohibited_content',
    )
  })
})
