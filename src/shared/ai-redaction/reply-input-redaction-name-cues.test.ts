import { describe, expect, it } from 'vitest'
import { redactReplyInput } from './reply-input-redaction'

// The second round of the owner-approved name rules (2026-12-19): a family word
// introduces a name only after a possessive, towns and everyday words stay
// unless a name reading follows them, and the guest's sign-off is masked in
// the forms reviews use. Every name and review here is invented.

type Mode = Readonly<{ keepStaffNames?: true; maskGivenNames?: true }>

const PLAIN: Mode = {}
const KEEP: Mode = { keepStaffNames: true }
const PRIVACY: Mode = { maskGivenNames: true }
const EVERY_MODE = [PLAIN, KEEP, PRIVACY, { ...KEEP, ...PRIVACY }] as const
const OUTSIDE_PRIVACY = [PLAIN, KEEP] as const

/** The redacted sentences joined by one space, so a sentence split does not matter. */
function joined(text: string, mode: Mode = PRIVACY, languageCode = 'en-Latn-US'): string {
  const result = redactReplyInput({
    text,
    countryCode: 'US',
    languageCode,
    identities: [],
    ...mode,
  })
  if (result.status !== 'redacted') {
    throw new Error(`expected a redaction, got ${result.reason}`)
  }
  return result.sentences.map((sentence) => sentence.text).join(' ')
}

describe('redactReplyInput family words introduce a name only after a possessive', () => {
  it('leaves brands, dishes, events, days and holidays after a family word outside privacy mode', () => {
    for (const text of [
      'We signed up for the kids Saturday class.',
      'Better than Papa John’s, and Uncle Bob’s Diner is close.',
      'Brother Jimmy’s BBQ and Mama Rosa’s down the street are fine.',
      'We had Tío Pepe with the Papa Rellena.',
      'The Baby Back Ribs were amazing. We hosted a Baby Shower here.',
      'Kids Eat Free on Tuesdays. Teen Night was fun.',
      'The Father Daughter Dance was lovely. Mother Nature did not help.',
      'We booked through their partner Expedia. Our partner Hilton gave us points.',
      'I brought my son Friday. It was my wife Saturday night.',
      'We took my mom Thanksgiving Day and my dad Christmas Eve.',
      'We came with my kids Easter Sunday and my son Halloween night.',
      'I took my son Monday for a cleaning. My daughter January visit was quick.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('reads Spanish "son" as "they are", not as a family word', () => {
    for (const mode of OUTSIDE_PRIVACY) {
      const text = 'Los dueños son Ana y Pablo. Las meseras son Ana y Lucía.'
      expect(joined(text, mode, 'es-Latn')).toBe(text)
    }
  })

  it('masks a name after a possessive family word, and the next one through "and"', () => {
    for (const [text, expected, language] of [
      ['My son and daughter Mia came.', 'My son and daughter [PERSON] came.'],
      [
        'Her son Eli and their daughter Mia came.',
        'Her son [PERSON] and their daughter [PERSON] came.',
      ],
      ['Your mom Sue called.', 'Your mom [PERSON] called.'],
      ['My partner Sam loved it.', 'My partner [PERSON] loved it.'],
      [
        'Mis hijos Ana y Pablo vinieron.',
        'Mis hijos [PERSON] y [PERSON] vinieron.',
        'es-Latn',
      ],
      ['Su esposo Pablo nos trajo.', 'Su esposo [PERSON] nos trajo.', 'es-Latn'],
      [
        'Моята дъщеря Нора беше спокойна.',
        'Моята дъщеря [PERSON] беше спокойна.',
        'bg-Cyrl',
      ],
    ] as const) {
      for (const mode of EVERY_MODE) {
        expect(joined(text, mode, language ?? 'en-Latn-US')).toBe(expected)
      }
    }
  })

  it('masks a name after the other personal words', () => {
    for (const [text, expected] of [
      [
        'My granny Ruth and my grandmom Joan came.',
        'My granny [PERSON] and my grandmom [PERSON] came.',
      ],
      [
        'My bestie Kayla and my BFF Jen came.',
        'My bestie [PERSON] and my BFF [PERSON] came.',
      ],
      [
        'My roommate Kayla and my grandbaby Ava came.',
        'My roommate [PERSON] and my grandbaby [PERSON] came.',
      ],
      [
        'My friend Rick, my neighbor Ted and my neighbour Ann came.',
        'My friend [PERSON], my neighbor [PERSON] and my neighbour [PERSON] came.',
      ],
      [
        'My coworker Rick and my co-worker Dana came.',
        'My coworker [PERSON] and my co-worker [PERSON] came.',
      ],
      [
        'My significant other Rick and my other half Dana came.',
        'My significant other [PERSON] and my other half [PERSON] came.',
      ],
      ['My ex Rick drove.', 'My ex [PERSON] drove.'],
      [
        'Took my boy Ava, my girl Mia and my little one Leo here.',
        'Took my boy [PERSON], my girl [PERSON] and my little one [PERSON] here.',
      ],
    ] as const) {
      for (const mode of EVERY_MODE) expect(joined(text, mode)).toBe(expected)
    }
  })

  it('leaves the personal words without a possessive outside privacy mode', () => {
    const text =
      'Girl Scout troops meet here. Boy George played. The Other Half Brewery is close.'
    for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
  })
})

describe('redactReplyInput towns that are also given names, in privacy mode', () => {
  it('masks a town name a name reading follows', () => {
    for (const [text, expected, language] of [
      [
        'I got a call from Jordan at the front desk.',
        'I got a call from [PERSON] at the front desk.',
      ],
      [
        'Got a reminder text from Madison about my cleaning.',
        'Got a reminder text from [PERSON] about my cleaning.',
      ],
      [
        'Big thanks for the help from Tyler in billing.',
        'Big thanks for the help from [PERSON] in billing.',
      ],
      [
        'A quick call from Logan sorted it out.',
        'A quick call from [PERSON] sorted it out.',
      ],
      [
        'Help from Savannah and Kevin was great.',
        'Help from [PERSON] and [PERSON] was great.',
      ],
      [
        'Получих обаждане от София от рецепцията.',
        'Получих обаждане от [PERSON] от рецепцията.',
        'bg-Cyrl',
      ],
    ] as const) {
      expect(joined(text, PRIVACY, language ?? 'en-Latn-US')).toBe(expected)
    }
  })

  it('leaves a town a place reading follows or precedes', () => {
    for (const text of [
      'We drove in from Austin for this.',
      'The office near Madison is new.',
      'We came from Austin, TX for this.',
      'We came from Charlotte, North Carolina for this.',
      'Patients come from the Denver area.',
      'Worth the drive from Logan area towns.',
      'We drove from Madison to get here.',
      'We drove from Charlotte and back in a day.',
      'Best dentist in Austin.',
    ]) {
      expect(joined(text)).toBe(text)
    }
    expect(joined('Пътувахме от София до Варна.', PRIVACY, 'bg-Cyrl')).toBe(
      'Пътувахме от София до Варна.',
    )
  })
})

describe('redactReplyInput everyday-word names that start a sentence, in privacy mode', () => {
  it('masks the name when a past or present verb, a comma or "and her" follows', () => {
    for (const [text, expected, language] of [
      ['Heather checked us in and was lovely.', '[PERSON] checked us in and was lovely.'],
      ['Dawn cleaned my teeth so gently.', '[PERSON] cleaned my teeth so gently.'],
      ['Amber recommended the salmon.', '[PERSON] recommended the salmon.'],
      ['Holly cut my hair perfectly.', '[PERSON] cut my hair perfectly.'],
      ['Mark fixed our AC in an hour.', '[PERSON] fixed our AC in an hour.'],
      ['Frank showed up on time.', '[PERSON] showed up on time.'],
      ['Chase came out the same day.', '[PERSON] came out the same day.'],
      ['Hunter repaired the garage door.', '[PERSON] repaired the garage door.'],
      ['Grant cleaned my teeth.', '[PERSON] cleaned my teeth.'],
      ['Max knows his stuff.', '[PERSON] knows his stuff.'],
      ['Heather, thank you!', '[PERSON], thank you!'],
      ['Ruby and her team were great.', '[PERSON] and her team were great.'],
      ['Will never fails to make us laugh.', '[PERSON] never fails to make us laugh.'],
      ['Bill was great with my kids.', '[PERSON] was great with my kids.'],
      ['Linda atendió muy bien.', '[PERSON] atendió muy bien.', 'es-Latn'],
      ['Rosa explicó todo.', '[PERSON] explicó todo.', 'es-Latn'],
      ['Надежда обслужи масата.', '[PERSON] обслужи масата.', 'bg-Cyrl'],
    ] as const) {
      expect(joined(text, PRIVACY, language ?? 'en-Latn-US')).toBe(expected)
    }
  })

  it('leaves the everyday senses of those words', () => {
    for (const text of [
      'Will do again. Will be back. Will definitely return. Will come again.',
      'Will recommend to friends. Will visit again. Will never go back.',
      'Hope to come back soon. Hope you get better. Hope this helps.',
      'Hope that changes. Hope we can return. Hope everyone reads this.',
      'Mark your calendars. Mark my words. Mark the date.',
      'Grace and patience from everyone. Frank and honest advice.',
      'May I suggest a bigger room? May we all be so lucky.',
      'Bill was higher than quoted. Bill is reasonable.',
      'Summer days are busy here.',
    ]) {
      expect(joined(text)).toBe(text)
    }
    expect(joined('Linda atención de todos.', PRIVACY, 'es-Latn')).toBe(
      'Linda atención de todos.',
    )
  })
})

describe('redactReplyInput smaller privacy-mode gaps', () => {
  it('masks the common Bulgarian names and short forms', () => {
    expect(joined('Ивета и Гергин бяха любезни.', PRIVACY, 'bg-Cyrl')).toBe(
      '[PERSON] и [PERSON] бяха любезни.',
    )
    expect(joined('Жана беше любезна. Цеци ни изпрати.', PRIVACY, 'bg-Cyrl')).toBe(
      '[PERSON] беше любезна. [PERSON] ни изпрати.',
    )
  })

  it('masks a lower-case given name in a review that capitalises', () => {
    expect(joined('My hygienist was jessica, she was great.')).toBe(
      'My hygienist was [PERSON], she was great.',
    )
    expect(joined('Ask for jessica at the desk.')).toBe('Ask for [PERSON] at the desk.')
  })

  it('leaves lower-case Spanish words that are also given names', () => {
    const text =
      'Nos dan cita rápido y la doctora lee todo. La consulta es cara pero vale la pena. Ida y vuelta en una hora. Dejó la piel lisa.'
    expect(joined(text, PRIVACY, 'es-Latn')).toBe(text)
  })

  it('reads Spanish "llamada" as a call unless a capitalised name follows', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('Hice una llamada para reservar.', mode, 'es-Latn')).toBe(
        'Hice una llamada para reservar.',
      )
      expect(joined('Un chico llamado Pablo nos atendió.', mode, 'es-Latn')).toBe(
        'Un chico llamado [PERSON] nos atendió.',
      )
    }
  })
})

// Round 9 (synthetic WA-01, WA-06 and WA-08 of the round 8 evaluation): a name a
// family word introduced is that person wherever it recurs capitalised in the
// same review, before or after the cue, unless it reads as a place there.
describe('redactReplyInput a family member named again elsewhere in the review', () => {
  it('masks "Aunt Carol" after "my aunt Carol" (WA-06)', () => {
    const text =
      'My aunt Carol has been bringing her poodles here for a decade and nagged me for two years to try it. Fine, Aunt Carol, you win. Quick, friendly and fair.'
    for (const mode of EVERY_MODE) {
      expect(joined(text, mode)).toBe(
        'My aunt [PERSON] has been bringing her poodles here for a decade and nagged me for two years to try it. Fine, Aunt [PERSON], you win. Quick, friendly and fair.',
      )
    }
  })

  it('masks a later standalone son and keeps the pet (WA-08)', () => {
    const text =
      "Shout out to Mr. Alvarez at the front desk, who remembered Bean and my son Theo by name on only our second visit. Theo now calls it Bean's haircut party and asks about it every weekend."
    for (const mode of EVERY_MODE) {
      expect(joined(text, mode)).toBe(
        "Shout out to Mr. [PERSON] at the front desk, who remembered Bean and my son [PERSON] by name on only our second visit. [PERSON] now calls it Bean's haircut party and asks about it every weekend.",
      )
    }
  })

  it('masks it in the numbered sentences a trusted read passes', () => {
    const sentences = [
      { number: 1, text: 'They remembered Bean and my son Theo by name.' },
      { number: 2, text: "Theo now calls it Bean's haircut party." },
    ]
    for (const mode of EVERY_MODE) {
      const result = redactReplyInput({
        text: sentences.map((sentence) => sentence.text).join(' '),
        sentences,
        countryCode: 'US',
        languageCode: 'en-Latn-US',
        identities: [],
        ...mode,
      })
      expect(result).toEqual({
        status: 'redacted',
        sentences: [
          { n: 1, text: 'They remembered Bean and my son [PERSON] by name.' },
          { n: 2, text: "[PERSON] now calls it Bean's haircut party." },
        ],
      })
    }
  })

  it('masks a mention before the family cue too', () => {
    for (const mode of EVERY_MODE) {
      expect(
        joined('Theo could not stop talking about it. My son Theo is five.', mode),
      ).toBe('[PERSON] could not stop talking about it. My son [PERSON] is five.')
      expect(joined('Nora, my daughter, loved it. Nora wants to come back.', mode)).toBe(
        '[PERSON], my daughter, loved it. [PERSON] wants to come back.',
      )
    }
  })

  it('keeps the pet and the groomer of WA-01 outside privacy mode', () => {
    const text =
      "Biscuit came home looking like a show dog and smelling like vanilla. My son Eli wouldn't stop hugging him in the car. Groomer Tasha even trimmed around his eyes without a fuss. Eli says hi to Tasha."
    expect(joined(text, KEEP)).toBe(
      "Biscuit came home looking like a show dog and smelling like vanilla. My son [PERSON] wouldn't stop hugging him in the car. Groomer Tasha even trimmed around his eyes without a fuss. [PERSON] says hi to Tasha.",
    )
  })

  it('masks a kept staff name that is also the family member’s name', () => {
    expect(
      joined('My daughter Tasha came along. Groomer Tasha trimmed his ears.', KEEP),
    ).toBe('My daughter [PERSON] came along. Groomer [PERSON] trimmed his ears.')
  })

  it('masks a full name and its given name alone', () => {
    for (const mode of EVERY_MODE) {
      expect(
        joined(
          'My husband Eli Ray loved it. Eli says thanks, and so does Eli Ray.',
          mode,
        ),
      ).toBe('My husband [PERSON] loved it. [PERSON] says thanks, and so does [PERSON].')
    }
  })

  it('masks a Bulgarian family name named again', () => {
    for (const mode of EVERY_MODE) {
      expect(
        joined('Дъщеря ми Мария беше доволна. Мария пак ще дойде.', mode, 'bg-Cyrl'),
      ).toBe('Дъщеря ми [PERSON] беше доволна. [PERSON] пак ще дойде.')
    }
  })

  it('masks an unlisted name a family word introduced in privacy mode', () => {
    expect(joined('My daughter Zayla loved it. Zayla asked to come back.', PRIVACY)).toBe(
      'My daughter [PERSON] loved it. [PERSON] asked to come back.',
    )
  })

  it('reads an everyday word that starts a sentence as the word', () => {
    for (const mode of EVERY_MODE) {
      expect(
        joined('My son Will loved the slides. Will definitely come back.', mode),
      ).toBe('My son [PERSON] loved the slides. Will definitely come back.')
      expect(joined('My son Will loved the slides. Will says thanks.', mode)).toBe(
        'My son [PERSON] loved the slides. [PERSON] says thanks.',
      )
    }
  })

  it('leaves the same word in lower case and the town of a journey', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('My daughter Joy picked the color. Pure joy all around.', mode)).toBe(
        'My daughter [PERSON] picked the color. Pure joy all around.',
      )
      expect(joined('My son Austin loved it. We drove up from Austin.', mode)).toBe(
        'My son [PERSON] loved it. We drove up from Austin.',
      )
    }
  })

  it('leaves a capitalised name no family word introduced', () => {
    for (const mode of OUTSIDE_PRIVACY) {
      const text = 'Theo at the desk was great. Theo remembered us.'
      expect(joined(text, mode)).toBe(text)
    }
  })

  it('keeps a long review with many mentions within the masking limit', () => {
    const text = `My son Theo loved it. ${'Theo had a great time and so did we. '.repeat(30)}`
    const result = joined(text.trim(), KEEP)
    expect(result).not.toMatch(/\bTheo\b/u)
    expect(result.match(/\[PERSON\]/gu)).toHaveLength(31)
  })
})

// Round 9 review: the privacy-mode masks of the earlier profile are read on
// their own, so a repeated family name never hides the name joined to it.
describe('redactReplyInput repeated family names keep the privacy-mode masks', () => {
  it.each([
    [
      'My son Theo loved his haircut. Theo and Zayla played in the lobby.',
      'My son [PERSON] loved his haircut. [PERSON] and [PERSON] played in the lobby.',
    ],
    [
      'My son Theo loved his haircut. Theo & Kofi played in the lobby.',
      'My son [PERSON] loved his haircut. [PERSON] & [PERSON] played in the lobby.',
    ],
    [
      'My daughter Mia loved her haircut. Mia and June played in the lobby.',
      'My daughter [PERSON] loved her haircut. [PERSON] and [PERSON] played in the lobby.',
    ],
    [
      'My daughter Zayla loved it. Zayla and Kofi both enjoyed the play room.',
      'My daughter [PERSON] loved it. [PERSON] and [PERSON] both enjoyed the play room.',
    ],
    [
      'My daughter Zayla loved her haircut. Zayla & Kofi played in the lobby.',
      'My daughter [PERSON] loved her haircut. [PERSON] & [PERSON] played in the lobby.',
    ],
    [
      'My daughter Zayla loved it. Later Zayla and Oaklyn asked to return.',
      'My daughter [PERSON] loved it. Later [PERSON] and [PERSON] asked to return.',
    ],
  ])('masks the name joined to the repeat in “%s”', (text, expected) => {
    expect(joined(text, PRIVACY)).toBe(expected)
    expect(joined(text, { ...KEEP, ...PRIVACY })).toBe(expected)
  })

  it('masks a name listed between a repeat and a masked name, so the check is stable', () => {
    expect(
      joined('My daughter Zayla loved it. Later Zayla, Oaklyn and Mia played.', PRIVACY),
    ).toBe('My daughter [PERSON] loved it. Later [PERSON], [PERSON] and [PERSON] played.')
  })

  it('does not widen masking outside privacy mode', () => {
    expect(joined('My son Theo loved it. Theo and Zayla played.', KEEP)).toBe(
      'My son [PERSON] loved it. [PERSON] and Zayla played.',
    )
    const text = 'My daughter Zayla loved it. Zayla and Kofi both asked to return.'
    for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
  })

  it('requires a family cue for two unlisted names', () => {
    const text = 'Zayla and Kofi played in the lobby.'
    expect(joined(text, PRIVACY)).toBe(text)
  })

  it.each(['Costco gift cards', 'Lakewood Hospital', 'Brooklyn Park', 'Memorial Day'])(
    'keeps a product, place or occasion after a family repeat in “%s”',
    (detail) => {
      expect(
        joined(`My daughter Zayla loved it. Later Zayla and ${detail} came up.`, PRIVACY),
      ).toBe(`My daughter [PERSON] loved it. Later [PERSON] and ${detail} came up.`)
    },
  )

  // Accepted tradeoffs: outside privacy mode a capitalised product or brand that
  // shares the family member's name is now masked as the person, as privacy mode
  // already masked it; after an article, or with no family cue before it, it stays.
  it('masks a product that shares the family member’s name', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('My son Jordan loved it. He wore his Jordan sneakers.', mode)).toBe(
        'My son [PERSON] loved it. He wore his [PERSON] sneakers.',
      )
      expect(joined('My husband Jack loved it. We had Jack Daniel’s ribs.', mode)).toBe(
        'My husband [PERSON] loved it. We had [PERSON]’s ribs.',
      )
    }
    for (const mode of OUTSIDE_PRIVACY) {
      for (const text of [
        'My husband Jack loved it. We had the Jack Daniel’s ribs.',
        'We had Jack Daniel’s ribs.',
      ]) {
        expect(joined(text, mode)).toBe(text.replace('husband Jack', 'husband [PERSON]'))
      }
      const text = 'Got my son Jordan sneakers cleaned. Jordan sneakers are his favorite.'
      expect(joined(text, mode)).toBe(text)
    }
  })
})

// A family member's listed given name repeated in lower case, where it can only
// be the name: never an everyday word, a word after an article or possessive,
// or a word that modifies the noun after it.
describe('redactReplyInput a family member named again in lower case', () => {
  it('masks a lower-case repeat of a listed given name', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('My son Theo loved the haircut. They gave theo a treat.', mode)).toBe(
        'My son [PERSON] loved the haircut. They gave [PERSON] a treat.',
      )
      expect(joined('My son Theo loved it. Later theo’s grin said it all.', mode)).toBe(
        'My son [PERSON] loved it. Later [PERSON]’s grin said it all.',
      )
      expect(
        joined('My son Theo loved it. Next time theo says he wants a mohawk.', mode),
      ).toBe('My son [PERSON] loved it. Next time [PERSON] says he wants a mohawk.')
      expect(
        joined('Mi hija Lucia vino. Vine con lucia otra vez.', mode, 'es-Latn'),
      ).toBe('Mi hija [PERSON] vino. Vine con [PERSON] otra vez.')
    }
  })

  it('keeps everyday words that share the name', () => {
    for (const mode of EVERY_MODE) {
      for (const text of [
        'My son Will loved it. We will be back.',
        'My son Mason loved it. We bought a mason jar.',
        'My daughter Rose loved it. They left a rose on the counter.',
      ]) {
        expect(joined(text, mode)).toBe(
          text.replace(/(son|daughter) \w+/u, '$1 [PERSON]'),
        )
      }
    }
    for (const mode of OUTSIDE_PRIVACY) {
      for (const text of [
        'My son Graham loved it. He ate graham crackers.',
        'My daughter Jean loved it. My jean jacket got wet.',
        'My son Parker loved it. Grab a parker pen at the desk.',
      ]) {
        expect(joined(text, mode)).toBe(
          text.replace(/(son|daughter) \w+/u, '$1 [PERSON]'),
        )
      }
    }
  })

  it('leaves a lower-case name no family word introduced, and an unlisted one', () => {
    for (const mode of OUTSIDE_PRIVACY) {
      expect(joined('They gave theo a treat.', mode)).toBe('They gave theo a treat.')
    }
    expect(joined('My daughter Zayla loved it. We gave zayla a treat.', PRIVACY)).toBe(
      'My daughter [PERSON] loved it. We gave zayla a treat.',
    )
  })
})

// Round 9 residuals: the family member's own place ("Mia's school") is the
// person, a place's name ("St. Luke's Hospital") is not; an everyday word after
// a subject pronoun ("We Will be back") is the word outside privacy mode.
describe('redactReplyInput a family member’s place and an everyday word after a pronoun', () => {
  it('masks the family member before a lower-case place they own', () => {
    for (const mode of EVERY_MODE) {
      expect(
        joined('My daughter Mia was excited. I sent it to Mia’s school.', mode),
      ).toBe('My daughter [PERSON] was excited. I sent it to [PERSON]’s school.')
      expect(joined("My son Theo loved it. We passed theo's school.", mode)).toBe(
        "My son [PERSON] loved it. We passed [PERSON]'s school.",
      )
    }
  })

  it('keeps a place name that shares the family member’s name', () => {
    for (const mode of OUTSIDE_PRIVACY) {
      for (const text of [
        'My son Luke loved it. He was born at St. Luke’s Hospital.',
        'My son Theo loved it. We drove past Theo’s Medical Center.',
      ]) {
        expect(joined(text, mode)).toBe(text.replace(/son \w+/u, 'son [PERSON]'))
      }
    }
  })

  it('reads an everyday word after a subject pronoun as the word outside privacy mode', () => {
    for (const mode of OUTSIDE_PRIVACY) {
      expect(joined('My son Will loved the slides. We Will be back.', mode)).toBe(
        'My son [PERSON] loved the slides. We Will be back.',
      )
      expect(joined('My daughter Hope loved it. I Hope to return.', mode)).toBe(
        'My daughter [PERSON] loved it. I Hope to return.',
      )
    }
    // Privacy mode masks a capitalised common given name wherever it stands, as at HEAD.
    expect(joined('My son Will loved the slides. We Will be back.', PRIVACY)).toBe(
      'My son [PERSON] loved the slides. We [PERSON] be back.',
    )
  })

  it('still masks the name where no subject pronoun precedes it', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('My son Will loved it. They gave Will a treat.', mode)).toBe(
        'My son [PERSON] loved it. They gave [PERSON] a treat.',
      )
      expect(joined('My son Will loved it. Thank you Will!', mode)).toBe(
        'My son [PERSON] loved it. Thank you [PERSON]!',
      )
    }
  })
})
