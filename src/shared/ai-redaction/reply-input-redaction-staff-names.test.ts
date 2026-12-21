import { describe, expect, it } from 'vitest'
import {
  redactReplyInput,
  replyInputNameFlags,
  type ReplyInputRedactionResult,
} from './reply-input-redaction'

// Outside privacy mode a name that a staff job title introduces ("Coach Tess",
// "Carlos, our waiter") or that thanks single out ("Thank you Maria!") reaches
// the reply model, as it reaches the live replies, so a reply can thank that
// person. Titles that can name a customer (Mr., Ms., Miss, Dr.), people words
// that are not jobs (guy, lady, colleague), requests and naming phrases, and
// every known identity are still masked. Every name here is invented.

type Options = Partial<{
  languageCode: string
  identities: readonly string[]
  keepStaffNames: boolean
  maskGivenNames: boolean
}>

function redact(text: string, options: Options = {}): ReplyInputRedactionResult {
  return redactReplyInput({
    text,
    countryCode: 'US',
    languageCode: options.languageCode ?? 'en-Latn-US',
    identities: options.identities ?? [],
    ...(options.keepStaffNames === undefined
      ? {}
      : { keepStaffNames: options.keepStaffNames }),
    ...(options.maskGivenNames === undefined
      ? {}
      : { maskGivenNames: options.maskGivenNames }),
  })
}

function texts(result: ReplyInputRedactionResult): readonly string[] {
  if (result.status !== 'redacted') {
    throw new Error(`expected a redaction, got ${result.reason}`)
  }
  return result.sentences.map((sentence) => sentence.text)
}

const keep = { keepStaffNames: true } as const

describe('redactReplyInput staff names outside privacy mode', () => {
  it('keeps a name after a staff job title', () => {
    expect(texts(redact('Coach Tess was patient with my son.', keep))).toEqual([
      'Coach Tess was patient with my son.',
    ])
    expect(
      texts(redact('Our waiter Carlos was great. Chef Marco came out.', keep)),
    ).toEqual(['Our waiter Carlos was great.', 'Chef Marco came out.'])
  })

  it('keeps a name placed before its role or set off by commas after one', () => {
    expect(texts(redact('Carlos, our waiter, was great.', keep))).toEqual([
      'Carlos, our waiter, was great.',
    ])
    expect(texts(redact('The waiter at the bar, Tom, was quick.', keep))).toEqual([
      'The waiter at the bar, Tom, was quick.',
    ])
  })

  it('keeps Spanish and Bulgarian staff names after their job titles', () => {
    expect(
      texts(
        redact('El camarero Andrés fue muy amable.', {
          ...keep,
          languageCode: 'es-Latn',
        }),
      ),
    ).toEqual(['El camarero Andrés fue muy amable.'])
    expect(
      texts(
        redact('Администратор Стоян ни помогна.', { ...keep, languageCode: 'bg-Cyrl' }),
      ),
    ).toEqual(['Администратор Стоян ни помогна.'])
  })

  it('masks the same staff names when the flag is false or left out', () => {
    for (const options of [{}, { keepStaffNames: false }]) {
      expect(
        texts(redact('Coach Tess was patient. Carlos, our waiter, was great.', options)),
      ).toEqual(['Coach [PERSON] was patient.', '[PERSON], our waiter, was great.'])
    }
  })

  it('still masks names after titles that can name a customer', () => {
    expect(
      texts(redact('Miss Ingrid helped us. Ask for Dr. Imogen Hale.', keep)),
    ).toEqual(['Miss [PERSON] helped us.', 'Ask for Dr.', '[PERSON].'])
    const titled = texts(redact('Our manager, Mr. Okafor, sorted it out.', keep)).join(
      ' ',
    )
    expect(titled).not.toContain('Okafor')
    expect(texts(redact('Ms. Ingrid was lovely.', keep)).join(' ')).not.toContain(
      'Ingrid',
    )
  })

  it('still masks names after people words that are not jobs', () => {
    expect(
      texts(redact('This guy Bob kept shouting. My colleague Dana loved it.', keep)),
    ).toEqual(['This guy [PERSON] kept shouting.', 'My colleague [PERSON] loved it.'])
    expect(
      texts(
        redact('El chico de recepción, Pablo, fue muy amable.', {
          ...keep,
          languageCode: 'es-Latn',
        }),
      ),
    ).toEqual(['El chico de recepción, [PERSON], fue muy amable.'])
    expect(
      texts(redact('Момчето Стоян ни помогна.', { ...keep, languageCode: 'bg-Cyrl' })),
    ).toEqual(['Момчето [PERSON] ни помогна.'])
  })

  it('keeps a name after thanks', () => {
    expect(
      texts(
        redact('Thank you Maria! Shout out to Tess and Kim. Kudos to Priya Nair.', keep),
      ),
    ).toEqual(['Thank you Maria!', 'Shout out to Tess and Kim.', 'Kudos to Priya Nair.'])
    expect(
      texts(
        redact('Gracias a Ana y Pablo por todo.', { ...keep, languageCode: 'es-Latn' }),
      ),
    ).toEqual(['Gracias a Ana y Pablo por todo.'])
  })

  it('masks a name after thanks when the flag is false or left out', () => {
    for (const options of [{}, { keepStaffNames: false }]) {
      expect(texts(redact('Thank you Maria! Shout out to Tess.', options))).toEqual([
        'Thank you [PERSON]!',
        'Shout out to [PERSON].',
      ])
    }
  })

  it('masks the guest’s own sign-off after thanks at the end of the review', () => {
    expect(texts(redact('Great stay overall. Thanks, Jennifer', keep))).toEqual([
      'Great stay overall.',
      'Thanks, [PERSON]',
    ])
    expect(texts(redact('Lovely visit. Thank you, Jennifer.', keep))).toEqual([
      'Lovely visit.',
      'Thank you, [PERSON].',
    ])
    expect(texts(redact('Clean rooms. Thanks, Jen and Bob :)', keep)).join(' ')).toBe(
      'Clean rooms. Thanks, [PERSON] and [PERSON] :)',
    )
    expect(
      texts(redact('Muy limpio. Gracias, Ana.', { ...keep, languageCode: 'es-Latn' })),
    ).toEqual(['Muy limpio.', 'Gracias, [PERSON].'])
  })

  it('masks the sign-off with an initial, kisses, a partner, family, a hometown or a note', () => {
    for (const [tail, expected] of [
      ['Jennifer S.', '[PERSON].'],
      ['Jennifer A.', '[PERSON].'],
      ['Jennifer E.', '[PERSON].'],
      ['Jennifer V.', '[PERSON].'],
      ['Jennifer Y.', '[PERSON].'],
      ['Jennifer S', '[PERSON]'],
      ['Jennifer xx', '[PERSON] xx'],
      ['Jen & Bob', '[PERSON] & [PERSON]'],
      ['Jennifer and family', '[PERSON] and family'],
      ['Jennifer from Ohio', '[PERSON] from Ohio'],
      ['Jennifer Smith (Room 12 guest)', '[PERSON] (Room 12 guest)'],
    ] as const) {
      expect(texts(redact(`Great stay overall. Thanks, ${tail}`, keep)).join(' ')).toBe(
        `Great stay overall. Thanks, ${expected}`,
      )
    }
  })

  it('keeps a thanked staff name that is not the sign-off', () => {
    for (const text of [
      'Lovely visit. Thank you Maria!',
      'Thanks to Tess for the great cut.',
      'Shout out to Tess, she was great',
      'Thank you, Jennifer, for the help. We will be back.',
      'Thank you Jennifer from the front desk for the help.',
      'Thanks, Jennifer from Ohio!',
    ]) {
      expect(texts(redact(text, keep)).join(' ')).toBe(text)
    }
  })

  it('masks titled, family and privacy-mode names after thanks, and keeps a staff name outside privacy mode', () => {
    const privacy = { maskGivenNames: true } as const
    for (const [text, kept, masked] of [
      ['Thank you Mr. Lee', 'Thank you Mr. [PERSON]', 'Thank you Mr. [PERSON]'],
      ['Thanks Miss Park', 'Thanks Miss [PERSON]', 'Thanks Miss [PERSON]'],
      [
        'thanks to our waiter Carlos',
        'thanks to our waiter Carlos',
        'thanks to our waiter [PERSON]',
      ],
      [
        'Thank you to my wife Ana',
        'Thank you to my wife [PERSON]',
        'Thank you to my wife [PERSON]',
      ],
    ] as const) {
      expect(texts(redact(text, keep)).join(' ')).toBe(kept)
      expect(texts(redact(text, privacy)).join(' ')).toBe(masked)
    }
  })

  it('lets any other masking cue win after thanks', () => {
    expect(texts(redact('Thanks to my husband Dan for driving.', keep))).toEqual([
      'Thanks to my husband [PERSON] for driving.',
    ])
    expect(texts(redact('Thank you Dr. Patel for everything.', keep)).join(' ')).toBe(
      'Thank you Dr. [PERSON] for everything.',
    )
  })

  it('still masks names after requests and naming phrases', () => {
    expect(
      texts(
        redact(
          'Ask for Tess at the desk. Our nurse called Lena back. A server named tomasz forgot us.',
          keep,
        ),
      ),
    ).toEqual([
      'Ask for [PERSON] at the desk.',
      'Our nurse called [PERSON] back.',
      'A server named [PERSON] forgot us.',
    ])
  })

  it('still masks a known identity that follows a staff job title', () => {
    expect(
      texts(
        redact('Our manager Jordan Blake fixed it.', {
          ...keep,
          identities: ['Jordan Blake'],
        }),
      ),
    ).toEqual(['Our manager [PERSON] fixed it.'])
  })
})

describe('redactReplyInput clinic words after a titled name', () => {
  const modes = [{}, keep, { maskGivenNames: true }] as const
  const clinics: readonly (readonly [string, string])[] = [
    ['Dr. Lee Family Medicine is the best!', 'Dr. [PERSON] Family Medicine is the best!'],
    ['Thank you Dr. Kim Family Practice!', 'Thank you Dr. [PERSON] Family Practice!'],
    ['Dr. Kim Family Practice was great.', 'Dr. [PERSON] Family Practice was great.'],
    ['Dr. Patel Medical Group was quick.', 'Dr. [PERSON] Medical Group was quick.'],
    [
      'Dr. Nguyen Dermatology Center was clean.',
      'Dr. [PERSON] Dermatology Center was clean.',
    ],
    [
      'Dr. Brown Vision Center has great frames.',
      'Dr. [PERSON] Vision Center has great frames.',
    ],
    ['Dr. Wu Women Health was kind to me.', 'Dr. [PERSON] Women Health was kind to me.'],
  ]

  it('masks only the name after the title, not the clinic words', () => {
    for (const mode of modes) {
      for (const [text, expected] of clinics) {
        expect(texts(redact(text, mode)).join(' ')).toBe(expected)
      }
    }
  })

  it('still masks a full personal name and a surname after a title', () => {
    for (const mode of modes) {
      expect(
        texts(redact('Everyone loved Dr. Anna Park and her team, so kind.', mode)).join(
          ' ',
        ),
      ).toBe('Everyone loved Dr. [PERSON] and her team, so kind.')
      expect(
        texts(redact('We saw Ms. Park on Monday and she was very helpful.', mode)).join(
          ' ',
        ),
      ).toBe('We saw Ms. [PERSON] on Monday and she was very helpful.')
    }
  })
})

describe('replyInputNameFlags', () => {
  it('keeps staff names outside privacy mode and masks given names in it', () => {
    expect(replyInputNameFlags(false)).toEqual({ keepStaffNames: true })
    expect(replyInputNameFlags(true)).toEqual({ maskGivenNames: true })
  })
})
