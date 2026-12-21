import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { describe, expect, it } from 'vitest'
import { locateReviewSentences } from '../ai-review-source/review-sentences'
import {
  REPLY_INPUT_REDACTION_DIGEST,
  REPLY_INPUT_REDACTION_VERSION,
  redactReplyInput,
  replyPayloadSafe,
  type ReplyInputRedactionResult,
} from './reply-input-redaction'

// Acceptance examples for the reply-input redaction of the new reply operations
// (property-reply-voice §C, "Check the final outbound request" and "One source
// for both stages"). Every name, address, number and identifier here is invented.

type Overrides = Partial<{
  countryCode: string
  languageCode: string
  identities: readonly string[]
}>

function redact(text: string, overrides: Overrides = {}): ReplyInputRedactionResult {
  return redactReplyInput({
    text,
    countryCode: overrides.countryCode ?? 'US',
    languageCode: overrides.languageCode ?? 'en-Latn-US',
    identities: overrides.identities ?? [],
  })
}

function texts(result: ReplyInputRedactionResult): readonly string[] {
  if (result.status !== 'redacted') {
    throw new Error(`expected a redaction, got ${result.reason}`)
  }
  return result.sentences.map((sentence) => sentence.text)
}

const EN_IDENTITIES = [
  'Jordan Blake',
  'Harbor Light Inn',
  'frontdesk@harborlight.example',
  '+1 (415) 555-0137',
  GOOGLE_LOCATION_PRIMARY_RESOURCE,
] as const

describe('REPLY_INPUT_REDACTION profile', () => {
  it('is its own version, bound to a pinned digest of its rules', () => {
    expect(REPLY_INPUT_REDACTION_VERSION).toBe('reply-input-redaction-v1')
    expect(REPLY_INPUT_REDACTION_DIGEST).toBe(
      '54d9d3010da973ef0e0f5d1625618c5fea53d0dcbecd112226dc93958cd83dee',
    )
  })
})

describe('redactReplyInput numbering', () => {
  it('numbers the review-sentences-v1 segments of the original text from one', () => {
    const text = 'Our stay was lovely. The pool was cold!\nWe will be back.'

    const result = redact(text)

    expect(result).toEqual({
      status: 'redacted',
      sentences: [
        { n: 1, text: 'Our stay was lovely.' },
        { n: 2, text: 'The pool was cold!' },
        { n: 3, text: 'We will be back.' },
      ],
    })
    expect(result.status === 'redacted' && result.sentences.length).toBe(
      locateReviewSentences(text).length,
    )
  })

  it('keeps the number of a sentence that masking empties of prose', () => {
    const result = redact('Great stay. Jordan Blake. The pool was cold.', {
      identities: EN_IDENTITIES,
    })

    expect(result).toEqual({
      status: 'redacted',
      sentences: [
        { n: 1, text: 'Great stay.' },
        { n: 2, text: '[PERSON].' },
        { n: 3, text: 'The pool was cold.' },
      ],
    })
  })

  it('masks a title target in the next segment without moving any number', () => {
    expect(texts(redact('Our host was Mr. Okafor. He was kind.'))).toEqual([
      'Our host was Mr.',
      '[PERSON].',
      'He was kind.',
    ])
  })

  it('returns a frozen result', () => {
    const result = redact('Lovely stay.')

    expect(Object.isFrozen(result)).toBe(true)
    expect(result.status === 'redacted' && Object.isFrozen(result.sentences)).toBe(true)
    expect(result.status === 'redacted' && Object.isFrozen(result.sentences[0])).toBe(
      true,
    )
  })
})

describe('redactReplyInput known identities', () => {
  it('masks English names, possessives, a business and partial names', () => {
    const result = redact(
      "Jordan Blake here. Blake's check-in was smooth. The Harbor Light Inn staff were kind.",
      { identities: EN_IDENTITIES },
    )

    expect(texts(result)).toEqual([
      '[PERSON] here.',
      "[PERSON]'s check-in was smooth.",
      'The [PERSON] staff were kind.',
    ])
  })

  it('masks Spanish names written without their accents and named staff', () => {
    const result = redact(
      'Llegamos tarde y Maria Jose nos atendió. La recepcionista Lucía fue muy amable. Gracias a Ortega por todo.',
      {
        languageCode: 'es-Latn',
        identities: ['María José Ortega', 'Hostal Brisa Marina'],
      },
    )

    expect(texts(result)).toEqual([
      'Llegamos tarde y [PERSON] nos atendió.',
      'La recepcionista [PERSON] fue muy amable.',
      'Gracias a [PERSON] por todo.',
    ])
  })

  it('masks Bulgarian inflected names, titles, roles and a business', () => {
    const result = redact(
      'Благодаря на Иване за помощта. Г-н Петров беше любезен. Сервитьорката Дария беше чудесна. Във Вила Елина е тихо.',
      {
        languageCode: 'bg-Cyrl',
        countryCode: 'BG',
        identities: ['Иван Петров', 'Вила Елина'],
      },
    )

    expect(texts(result)).toEqual([
      'Благодаря на [PERSON] за помощта.',
      'Г-н [PERSON] беше любезен.',
      'Сервитьорката [PERSON] беше чудесна.',
      'Във [PERSON] е тихо.',
    ])
  })

  it('masks a Bulgarian vocative and a Spanish diminutive of a known name', () => {
    expect(
      texts(
        redact('Марийо, благодаря! Стаята беше чиста.', {
          languageCode: 'bg-Cyrl',
          identities: ['Мария Иванова'],
        }),
      ),
    ).toEqual(['[PERSON], благодаря!', 'Стаята беше чиста.'])
    expect(
      texts(
        redact('Juanito nos atendió genial.', {
          languageCode: 'es-Latn',
          identities: ['Juan Pérez'],
        }),
      ),
    ).toEqual(['[PERSON] nos atendió genial.'])
  })

  it('masks a Cyrillic identity written in Latin letters', () => {
    expect(
      texts(
        redact('Ivan Petrov ни посрещна.', {
          languageCode: 'bg-Cyrl',
          identities: ['Иван Петров'],
        }),
      ),
    ).toEqual(['[PERSON] ни посрещна.'])
  })

  it('masks a raw identifier the caller knows', () => {
    expect(
      texts(
        redact('The page showed LOC58 instead of the menu.', {
          identities: [...EN_IDENTITIES, 'loc58'],
        }),
      ),
    ).toEqual(['The page showed [IDENTIFIER] instead of the menu.'])
  })

  it('removes a raw source path even if the local directory does not know it', () => {
    expect(
      texts(
        redact(
          `The link showed ${GOOGLE_LOCATION_PRIMARY_RESOURCE} instead of the menu, so we had to ask at the desk for the list of dishes.`,
          {
            identities: [],
          },
        ),
      ),
    ).toEqual([
      'The link showed [IDENTIFIER] instead of the menu, so we had to ask at the desk for the list of dishes.',
    ])
  })
})

describe('redactReplyInput residual names without a known identity', () => {
  it('masks names after roles, titles and thanks in English', () => {
    expect(
      texts(
        redact(
          'Our waiter Carlos was great. Thanks to Priya Nair for the upgrade. Ask for Dr. Imogen Hale.',
        ),
      ),
    ).toEqual([
      'Our waiter [PERSON] was great.',
      'Thanks to [PERSON] for the upgrade.',
      'Ask for Dr.',
      '[PERSON].',
    ])
  })

  it('masks a lowercase name after an explicit naming cue', () => {
    expect(texts(redact('A server named tomasz forgot our order.'))).toEqual([
      'A server named [PERSON] forgot our order.',
    ])
  })

  it('masks a name placed before its role', () => {
    expect(texts(redact('Carlos, our waiter, was great.'))).toEqual([
      '[PERSON], our waiter, was great.',
    ])
  })

  it('masks Spanish titles and naming phrases', () => {
    expect(
      texts(
        redact('La Sra. Delgado nos ayudó. El camarero se llama Andrés.', {
          languageCode: 'es-Latn',
        }),
      ),
    ).toEqual(['La Sra.', '[PERSON] nos ayudó.', 'El camarero se llama [PERSON].'])
  })

  it('masks Bulgarian titles, naming phrases and roles', () => {
    expect(
      texts(
        redact('Д-р Николова беше внимателна. Администратор на име Стоян ни помогна.', {
          languageCode: 'bg-Cyrl',
        }),
      ),
    ).toEqual([
      'Д-р [PERSON] беше внимателна.',
      'Администратор на име [PERSON] ни помогна.',
    ])
  })

  it('masks names joined to a cued name', () => {
    expect(
      texts(
        redact("Shout out to Kim and Lee. Mrs. O'Neil and Jean-Luc Moreau hosted us."),
      ),
    ).toEqual([
      'Shout out to [PERSON] and [PERSON].',
      'Mrs.',
      '[PERSON] and [PERSON] hosted us.',
    ])
    expect(
      texts(redact('Gracias a Ana y Pablo por todo.', { languageCode: 'es-Latn' })),
    ).toEqual(['Gracias a [PERSON] y [PERSON] por todo.'])
  })

  it('masks a name set off by commas after a role phrase', () => {
    expect(
      texts(
        redact('El chico de recepción, Pablo, fue muy amable.', {
          languageCode: 'es-Latn',
        }),
      ),
    ).toEqual(['El chico de recepción, [PERSON], fue muy amable.'])
    expect(texts(redact('The waiter at the bar, Tom, was quick.'))).toEqual([
      'The waiter at the bar, [PERSON], was quick.',
    ])
  })

  it('leaves times, prices, units and codes without letters and digits mixed alone', () => {
    expect(
      texts(
        redact(
          'Breakfast from 7am-10am was great. Paid $1,250 for 2 rooms. Wi-Fi was 100 Mbps in room 412.',
        ),
      ),
    ).toEqual([
      'Breakfast from 7am-10am was great.',
      'Paid $1,250 for 2 rooms.',
      'Wi-Fi was 100 Mbps in room 412.',
    ])
    expect(
      texts(
        redact('Pagamos 120 euros. Llamé al hotel y nadie contestó.', {
          languageCode: 'es-Latn',
        }),
      ),
    ).toEqual(['Pagamos 120 euros.', 'Llamé al hotel y nadie contestó.'])
    expect(
      texts(
        redact('Платихме 200 лева. Обадих се на рецепцията.', {
          languageCode: 'bg-Cyrl',
        }),
      ),
    ).toEqual(['Платихме 200 лева.', 'Обадих се на рецепцията.'])
  })

  it('leaves ordinary prose with roles and places unchanged in all three languages', () => {
    expect(
      texts(redact('The manager was helpful. Thanks to the staff! I loved Madrid.')),
    ).toEqual(['The manager was helpful.', 'Thanks to the staff!', 'I loved Madrid.'])
    expect(texts(redact('El gerente fue amable.', { languageCode: 'es-Latn' }))).toEqual([
      'El gerente fue amable.',
    ])
    expect(
      texts(redact('Управителят беше любезен.', { languageCode: 'bg-Cyrl' })),
    ).toEqual(['Управителят беше любезен.'])
  })
})

describe('redactReplyInput contacts and identifiers in prose', () => {
  it('masks a quoted, spelled-out email in each language', () => {
    expect(texts(redact('Message me at "jordan at gmail dot com" anytime.'))).toEqual([
      'Message me at "[CONTACT]" anytime.',
    ])
    expect(
      texts(
        redact(
          'Escríbeme a maria.jose arroba gmail punto com si tienes alguna pregunta.',
          {
            languageCode: 'es-Latn',
          },
        ),
      ),
    ).toEqual(['Escríbeme a [CONTACT] si tienes alguna pregunta.'])
    expect(
      texts(
        redact('Пишете ми на ivan маймунка abv точка bg веднага.', {
          languageCode: 'bg-Cyrl',
        }),
      ),
    ).toEqual(['Пишете ми на [CONTACT] веднага.'])
  })

  it('masks a foreign phone number the country scanner does not read', () => {
    expect(
      texts(redact('Llame al 612 345 678 para reservar.', { languageCode: 'es-Latn' })),
    ).toEqual(['Llame al [CONTACT] para reservar.'])
    expect(
      texts(redact('Номерът ми е 0888123456 за връзка.', { languageCode: 'bg-Cyrl' })),
    ).toEqual(['Номерът ми е [CONTACT] за връзка.'])
  })

  it('masks a social handle and a booking reference', () => {
    expect(texts(redact('Find me on insta: jordan_b1 for photos.'))).toEqual([
      'Find me on insta: [CONTACT] for photos.',
    ])
    expect(texts(redact('Our booking HB4K29XQ was lost.'))).toEqual([
      'Our booking [IDENTIFIER] was lost.',
    ])
  })
})

describe('redactReplyInput refusals', () => {
  it('refuses a lowercase component of a known name when capitalisation is unreliable', () => {
    expect(
      redact('great stay. jordan at the desk was kind.', { identities: EN_IDENTITIES }),
    ).toEqual({ status: 'blocked', reason: 'ambiguous_name' })
    expect(
      redact('me encantó la brisa del mar.', {
        languageCode: 'es-Latn',
        identities: ['Hostal Brisa Marina'],
      }),
    ).toEqual({ status: 'blocked', reason: 'ambiguous_name' })
    expect(
      redact('обичаме морско време.', {
        languageCode: 'bg-Cyrl',
        identities: ['Хотел Морско Око'],
      }),
    ).toEqual({ status: 'blocked', reason: 'ambiguous_name' })
  })

  it('reads a lowercase component as an ordinary word when the writer capitalises', () => {
    expect(
      texts(redact('The light in the room was warm.', { identities: EN_IDENTITIES })),
    ).toEqual(['The light in the room was warm.'])
    expect(
      texts(
        redact('Me encantó la brisa del mar.', {
          languageCode: 'es-Latn',
          identities: ['Hostal Brisa Marina'],
        }),
      ),
    ).toEqual(['Me encantó la brisa del mar.'])
    expect(
      texts(
        redact('Обичаме морско време.', {
          languageCode: 'bg-Cyrl',
          identities: ['Хотел Морско Око'],
        }),
      ),
    ).toEqual(['Обичаме морско време.'])
  })

  it('refuses a review that masking leaves without prose', () => {
    expect(redact('Jordan Blake', { identities: EN_IDENTITIES })).toEqual({
      status: 'blocked',
      reason: 'no_usable_text',
    })
    expect(redact('!!! ???')).toEqual({ status: 'blocked', reason: 'no_usable_text' })
  })

  it('refuses an empty written source', () => {
    expect(redact('   \n ')).toEqual({ status: 'blocked', reason: 'no_written_text' })
  })

  it('refuses when masking removes more than three fifths of the prose', () => {
    expect(
      redact('Jordan Blake, Jordan Blake and Jordan Blake ok.', {
        identities: EN_IDENTITIES,
      }),
    ).toEqual({ status: 'blocked', reason: 'redaction_limit_exceeded' })
  })

  it('refuses more than 64 masked spans', () => {
    const text = Array.from(
      { length: 65 },
      () => 'Mr. Lee is kind and very helpful to all of us here.',
    ).join(' ')

    expect(redact(text)).toEqual({
      status: 'blocked',
      reason: 'redaction_limit_exceeded',
    })
  })

  it('passes on a refusal of the shared deterministic redactor', () => {
    expect(redact('call +1 415 555 0199')).toEqual({
      status: 'blocked',
      reason: 'base_redaction_blocked',
    })
  })

  it('refuses unsupported or non-canonical languages', () => {
    for (const languageCode of [
      'fr-Latn',
      'en',
      'bg-Latn',
      'en-Cyrl-US',
      'EN-latn',
      'es-Latn-x',
    ]) {
      expect(redact('Lovely stay.', { languageCode })).toEqual({
        status: 'blocked',
        reason: 'language_unsupported',
      })
    }
  })

  it('refuses a malformed country', () => {
    expect(redact('Lovely stay.', { countryCode: 'usa' })).toEqual({
      status: 'blocked',
      reason: 'country_invalid',
    })
  })

  it('refuses malformed identities', () => {
    const invalid: readonly unknown[] = [
      'Jordan',
      ['\ud800'],
      [42],
      Array.from({ length: 257 }, (_, index) => `Name ${index}`),
      ['x'.repeat(321)],
    ]
    for (const identities of invalid) {
      expect(
        redactReplyInput({
          text: 'Lovely stay.',
          countryCode: 'US',
          languageCode: 'en-Latn-US',
          identities: identities as readonly string[],
        }),
      ).toEqual({ status: 'blocked', reason: 'identities_invalid' })
    }
  })

  it('refuses an oversized, over-segmented or non-text source without throwing', () => {
    expect(redact('a'.repeat(20_000))).toEqual({
      status: 'blocked',
      reason: 'source_invalid',
    })
    expect(redact('Ok. '.repeat(600))).toEqual({
      status: 'blocked',
      reason: 'source_invalid',
    })
    expect(
      redactReplyInput({
        text: 42 as unknown as string,
        countryCode: 'US',
        languageCode: 'en-Latn-US',
        identities: [],
      }),
    ).toEqual({ status: 'blocked', reason: 'source_invalid' })
  })
})

describe('seeded identity leakage through a provider payload', () => {
  const identities = [
    'Jordan Blake',
    'Dana Whitfield',
    'frontdesk@harborlight.example',
    GOOGLE_LOCATION_PRIMARY_RESOURCE,
  ] as const
  const review =
    'Jordan Blake here. Our waiter Priya was lovely and Dana Whitfield fixed our bill. ' +
    'Call "+34 612 345 678" or frontdesk@harborlight.example if needed. ' +
    `The page said ${GOOGLE_LOCATION_PRIMARY_RESOURCE} instead of the menu. We could see the list of dishes on the wall but the price of breakfast was still unclear.`

  function payloadFor(sentences: unknown): string {
    return JSON.stringify({
      instructions:
        'Return JSON with languageCode, replyText and mainPoint. Use only the numbered guest sentences.',
      examples: [{ replyText: 'Thank you, Elena, for your kind words about the pool.' }],
      guest: { languageCode: 'en-Latn-US', rating: 4, sentences },
    })
  }

  it('sends none of the seeded values', () => {
    const result = redact(review, { identities })
    if (result.status !== 'redacted') throw new Error(result.reason)

    const payload = payloadFor(result.sentences)

    expect(replyPayloadSafe(payload, identities)).toBe(true)
    const lowered = payload.toLowerCase()
    for (const seed of [
      'jordan',
      'blake',
      'priya',
      'dana',
      'whitfield',
      '612',
      'frontdesk',
      GOOGLE_LOCATION_PRIMARY_RESOURCE.toLowerCase(),
    ]) {
      expect(lowered).not.toContain(seed)
    }
  })

  it('fails a payload with a planted identity', () => {
    const result = redact(review, { identities })
    if (result.status !== 'redacted') throw new Error(result.reason)

    const planted = [...result.sentences, { n: 99, text: 'Signed, Whitfield.' }]

    expect(replyPayloadSafe(payloadFor(planted), identities)).toBe(false)
  })
})
