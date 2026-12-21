import { describe, expect, it } from 'vitest'
import { redactReplyInput } from './reply-input-redaction'

// The fourth round of the owner-approved name rules (2026-12-19): outside
// privacy mode a family or personal word introduces only a listed given name,
// and not one a noun, an organisation word or a business possessive follows;
// in privacy mode a few more given names, and a word listed between two masked
// names. Every name and review here is invented.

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

describe('redactReplyInput repeated family references in one review', () => {
  it.each([
    [
      'My aunt Carol has been bringing her poodles here for a decade. Fine, Aunt Carol, you win.',
      'My aunt [PERSON] has been bringing her poodles here for a decade. Fine, Aunt [PERSON], you win.',
    ],
    [
      "They remembered Bean and my son Theo by name. Theo now calls it Bean's haircut party.",
      "They remembered Bean and my son [PERSON] by name. [PERSON] now calls it Bean's haircut party.",
    ],
    [
      'My daughter Mia loved the cake. We saved Mia’s slice for later.',
      'My daughter [PERSON] loved the cake. We saved [PERSON]’s slice for later.',
    ],
  ])('masks the later reference in “%s”', (text, expected) => {
    for (const mode of EVERY_MODE) expect(joined(text, mode)).toBe(expected)
  })

  it('keeps the pet and groomer visible outside privacy mode', () => {
    expect(
      joined('My son Eli loved hugging Biscuit. Groomer Tasha trimmed his ears.', KEEP),
    ).toBe('My son [PERSON] loved hugging Biscuit. Groomer Tasha trimmed his ears.')
  })

  it.each([
    'Got my son Jordan sneakers cleaned. Jordan sneakers are his favorite.',
    'My daughter Loved the slides. Loved the pool too.',
  ])(
    'does not turn a repeated product or ordinary word into a person in “%s”',
    (text) => {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    },
  )
})

describe('redactReplyInput family words outside privacy mode', () => {
  it('leaves a run that does not start with a listed given name', () => {
    for (const text of [
      'We parked my parents Honda in the back lot and it was fine.',
      'My grandparents Buick barely fit in the garage spot.',
      'My oldest Lego set is still on display in their waiting room.',
      'We took my youngest Amtrak for the first time to get here.',
      'My step-dad Chevy needed new tires and they had them in stock.',
      'My in-laws Golden Retriever was welcome on the patio.',
      'My SO Amazon order arrived at the front desk and they held it for us.',
      'Our parents Costco membership got us the discount.',
      'My kids Peppa Pig cake was perfect.',
      'Our neighbor Ring camera caught the delivery.',
      'My daughter Loved the slides.',
      'Took my mom Mt. Juliet for lunch and found this gem.',
      'Drove my dad Ft. Worth for his appointment and the staff was great.',
      'Brought my kids St. Patrick’s Day and they loved the green pancakes.',
      'Took my mom St. Louis for the weekend and found this place.',
      'We took my kids to the store, Costco, for snacks.',
      'Loved Austin, my husband.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('leaves a listed name a lower-case noun or an organisation word follows', () => {
    for (const text of [
      'We got my daughter Elsa dress and she wore it all through lunch.',
      'Got my husband Ralph Lauren polos in two sizes.',
      'Got my wife Michael Kors sunglasses at the outlet.',
      'Got my kids Mickey waffles and chocolate milk.',
      'Bought my daughter Minnie ears at the gift shop.',
      'Got my son Jordan sneakers cleaned at the shop.',
      'Bought my husband Tommy Bahama shirts for the cruise.',
      'My great-aunt Martha Stewart cookbook recipe was on the menu.',
      'Took my kids Ronald McDonald House volunteering.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('leaves a business possessive and a drink or dish a giving verb gives', () => {
    for (const text of [
      'Got my kids Wendy’s on the way home.',
      'Ordered my husband Jack Daniel’s glazed ribs and he licked the plate.',
      'My husband Jack Daniel’s burger was huge.',
      'Got my mom Marie Callender’s pie for dessert.',
      'Got my grandkids Ben & Jerry’s cones.',
      'Ordered my dad Johnnie Walker on the rocks.',
      'Got my husband Jim Beam and a beer.',
      'Ordered my mom Tom Collins and she loved it.',
      'Got my kids Shirley Temples and my husband an Arnold Palmer.',
      'Ordered my daughter Shirley Temple with extra cherries.',
      'Took my wife Ruth’s Chris for our anniversary.',
      'Got my son Bob’s Burgers merch at the shop next door.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('leaves a run whose later words are not listed given names, or a list joined to one', () => {
    for (const text of [
      'My husband Arnold Palmer was too sweet.',
      'My dad Johnny Walker Black was poured perfectly.',
      'Took my kids Johnny Rockets for burgers but this place wins.',
      'Took my husband Jim Beam tasting at the distillery.',
      'Ordered my husband Jack and Coke and myself a margarita.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('masks a run of listed given names and a name a common verb follows', () => {
    for (const [text, expected] of [
      [
        'Took my mother Ruth Ann for brunch on her birthday.',
        'Took my mother [PERSON] for brunch on her birthday.',
      ],
      [
        'We watched my daughter Mia ride the pony.',
        'We watched my daughter [PERSON] ride the pony.',
      ],
      [
        'Let my son Eli pick his own dessert.',
        'Let my son [PERSON] pick his own dessert.',
      ],
      ['My hubby Dan drove us home.', 'My hubby [PERSON] drove us home.'],
    ] as const) {
      for (const mode of EVERY_MODE) expect(joined(text, mode)).toBe(expected)
    }
  })

  it('still masks a listed name after a family word in every mode', () => {
    for (const [text, expected] of [
      ['My son Eli loved it.', 'My son [PERSON] loved it.'],
      ['My parents Bob and Sue loved it.', 'My parents [PERSON] and [PERSON] loved it.'],
      ['My mother in law Barbara came along.', 'My mother in law [PERSON] came along.'],
      ['My BFF Kayla came too.', 'My BFF [PERSON] came too.'],
      [
        'We held my daughter Mia’s graduation party here.',
        'We held my daughter [PERSON]’s graduation party here.',
      ],
      ['Got my son Jordan a milkshake.', 'Got my son [PERSON] a milkshake.'],
      ['Got my son Eli Thomas a cake.', 'Got my son [PERSON] a cake.'],
      ['My husband Jack loved the burger.', 'My husband [PERSON] loved the burger.'],
      ['My kids Ava and Liam loved it.', 'My kids [PERSON] and [PERSON] loved it.'],
      ['My daughter Mia loves the pancakes.', 'My daughter [PERSON] loves the pancakes.'],
      [
        'The room where my daughter Lucy crawls, was clean.',
        'The room where my daughter [PERSON] crawls, was clean.',
      ],
      ['I brought my son Eli last week.', 'I brought my son [PERSON] last week.'],
      ['Took my son Patrick to see Santa.', 'Took my son [PERSON] to see Santa.'],
      [
        'Took my kids Ronald and Mia to the park.',
        'Took my kids [PERSON] and [PERSON] to the park.',
      ],
      ['Nora, my daughter, loved it.', '[PERSON], my daughter, loved it.'],
      ['My son at camp, Eli, loved it.', 'My son at camp, [PERSON], loved it.'],
    ] as const) {
      for (const mode of EVERY_MODE) expect(joined(text, mode)).toBe(expected)
    }
  })

  it('masks a name no list holds after a family word in privacy mode only', () => {
    expect(joined('My BFF Jo came too.')).toBe('My BFF [PERSON] came too.')
    for (const mode of OUTSIDE_PRIVACY) {
      expect(joined('My BFF Jo came too.', mode)).toBe('My BFF Jo came too.')
    }
  })

  it('reads a noun after a name in English only', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('Mi hija Nora estaba tranquila.', mode, 'es-Latn')).toBe(
        'Mi hija [PERSON] estaba tranquila.',
      )
    }
  })
})

describe('redactReplyInput more given names, in privacy mode', () => {
  it('masks the names the clinic sweep left', () => {
    for (const [text, expected] of [
      ['My cleaning with Dusty was quick.', 'My cleaning with [PERSON] was quick.'],
      ['Sky took my impressions.', '[PERSON] took my impressions.'],
      [
        'Huge thanks to Sandy, Candy and Misty at reception!',
        'Huge thanks to [PERSON], [PERSON] and [PERSON] at reception!',
      ],
      ['Siobhan in billing sorted it out.', '[PERSON] in billing sorted it out.'],
      ['Kwame did my fillings.', '[PERSON] did my fillings.'],
      [
        'Tremaine at the window is always smiling.',
        '[PERSON] at the window is always smiling.',
      ],
      ['Krystle went above and beyond.', '[PERSON] went above and beyond.'],
      ['I trust Thuy with my teeth.', 'I trust [PERSON] with my teeth.'],
      ['Marguerite really stood out.', '[PERSON] really stood out.'],
      [
        'Shaniqua, Tamika and Lakisha were kind to my whole family at the front desk.',
        '[PERSON], [PERSON] and [PERSON] were kind to my whole family at the front desk.',
      ],
      [
        'We saw Kavya, Amira and Akira at the office for our cleaning this morning.',
        'We saw [PERSON], [PERSON] and [PERSON] at the office for our cleaning this morning.',
      ],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('masks a capitalised word listed between two masked names', () => {
    for (const [text, expected] of [
      [
        'Thanks to Sandy, Oaklyn and Misty for a calm and friendly visit today!',
        'Thanks to [PERSON], [PERSON] and [PERSON] for a calm and friendly visit today!',
      ],
      [
        'Pam, Oaklyn, Brynlee, and Linda were great with my kids during the whole long visit.',
        '[PERSON], [PERSON], [PERSON], and [PERSON] were great with my kids during the whole long visit.',
      ],
      [
        'Ask Pam, Zayla or Linda at the desk about the payment plan they offer.',
        'Ask [PERSON], [PERSON] or [PERSON] at the desk about the payment plan they offer.',
      ],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('leaves a capitalised word in a list a masked name stands on one side of only', () => {
    for (const text of [
      'Thanks to the team, Costco and Target are close.',
      'We saw Pam, Texas Roadhouse and the bar next door.',
      'The candy bar, the dusty shelves and the sky view were fine.',
      'Pam. Costco and Target are close.',
    ]) {
      const masked = joined(text)
      expect(masked).not.toContain('[PERSON] and [PERSON]')
      for (const word of ['Costco', 'Target', 'Texas', 'candy', 'dusty', 'sky']) {
        if (text.includes(word)) expect(masked).toContain(word)
      }
    }
  })

  it('leaves the new names outside privacy mode', () => {
    for (const text of [
      'My cleaning with Dusty was quick.',
      'Kwame did my fillings.',
      'Huge thanks to Sandy, Oaklyn and Misty at reception!',
    ]) {
      expect(joined(text, KEEP)).toBe(text)
    }
  })
})
