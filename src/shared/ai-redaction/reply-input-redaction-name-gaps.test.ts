import { describe, expect, it } from 'vitest'
import { redactReplyInput } from './reply-input-redaction'

// The third round of the owner-approved name rules (2026-12-19): a family word
// written with a capital mid-sentence or an occasion after it introduces no
// name, a name before an adverb or a modal starts a sentence, more staff roles
// and names, a town after "from" only after a journey, and more family forms.
// Every name and review here is invented.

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

describe('redactReplyInput family words before events, dishes and holidays', () => {
  it('leaves a family word written with a capital mid-sentence', () => {
    for (const text of [
      'We hosted our Baby Shower in the back room and it was perfect.',
      'Their Baby Back Ribs are the best in town.',
      'Her Kids Meal came with a toy and a juice box.',
      'We had our Girls Night here and the margaritas were great.',
      'We sold our Girl Scout cookies out front with permission.',
      'Your Kids Eat Free Tuesdays are a lifesaver for my family.',
      'Their Teen Night on Fridays keeps my kids busy.',
      'Our Girls Trip to Nashville started with brunch here.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('leaves a holiday or an occasion after a family word', () => {
    for (const text of [
      'Brought my husband Valentine’s Day and the steak was perfect.',
      'Took my kids Memorial Day weekend and the pool was great.',
      'Took my son Black Friday to get his phone fixed.',
      'Brought my kids Spring Break week and they had a blast.',
      'Brought my parents New Year’s Eve for the prix fixe.',
      'We took my dad Labor Day and my mom Presidents’ Day.',
      'Our parents Day brunch was lovely. My kids Halloween party was fun.',
      'Took my wife Cyber Monday shopping and my kids Homecoming Night.',
      'Took my son Pinewood Derby weekend and my mom Red Hat Society lunch.',
      'Took my boys Cinco de Mayo and my kids Trunk or Treat.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('reads what a giving verb gives as a thing', () => {
    for (const text of [
      'We got my kids Happy Meals and my wife a Diet Coke.',
      'I bought my son Air Jordans at the outlet next door.',
      'We ordered my daughter Chicken Fingers.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })

  it('reads a capitalised word after a name cue as before', () => {
    expect(
      joined('They have a burger called Big Daddy that my husband loves.', KEEP),
    ).toBe('They have a burger called [PERSON] that my husband loves.')
  })

  it('still masks the family names, an event after them included', () => {
    for (const [text, expected] of [
      ['I brought my son Eli in.', 'I brought my son [PERSON] in.'],
      ['Our daughter Mia loved it.', 'Our daughter [PERSON] loved it.'],
      ['My wife Maria came too.', 'My wife [PERSON] came too.'],
      [
        'We held my daughter Mia’s graduation party here.',
        'We held my daughter [PERSON]’s graduation party here.',
      ],
      ['My BFF Kayla came too.', 'My BFF [PERSON] came too.'],
      ['My son Eli may need braces.', 'My son [PERSON] may need braces.'],
      ['They got my son Eli in fast.', 'They got my son [PERSON] in fast.'],
      ['We got my son Rex a cake.', 'We got my son [PERSON] a cake.'],
    ] as const) {
      for (const mode of EVERY_MODE) expect(joined(text, mode)).toBe(expected)
    }
  })

  it('reads "Eve" alone after a family word as a name, in privacy mode only', () => {
    // Outside privacy mode a family word introduces only a listed given name,
    // and "Eve" is listed only as a holiday's last word.
    expect(joined('My daughter Eve loved it.')).toBe('My daughter [PERSON] loved it.')
    for (const mode of OUTSIDE_PRIVACY) {
      expect(joined('My daughter Eve loved it.', mode)).toBe('My daughter Eve loved it.')
    }
  })
})

describe('redactReplyInput a name before an adverb or a modal, in privacy mode', () => {
  it('masks the name', () => {
    for (const [text, expected] of [
      ['Mark also fixed our AC.', '[PERSON] also fixed our AC.'],
      ['Heather even called to check on me.', '[PERSON] even called to check on me.'],
      ['Chase can answer any question.', '[PERSON] can answer any question.'],
      ['Crystal could not have been nicer.', '[PERSON] could not have been nicer.'],
      ['Amber just gets it.', '[PERSON] just gets it.'],
      ['Holly isn’t just a stylist.', '[PERSON] isn’t just a stylist.'],
      ['Dawn literally saved my tooth.', '[PERSON] literally saved my tooth.'],
      ['Grant will take great care of you.', '[PERSON] will take great care of you.'],
      ['Robin quickly got me in.', '[PERSON] quickly got me in.'],
      ['Ginger also quickly fixed it.', '[PERSON] also quickly fixed it.'],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('leaves the everyday senses', () => {
    for (const text of [
      'Will do!',
      'Will never come back.',
      'Will definitely be back. Will also recommend.',
      'Grant money helped.',
      'Mark my words.',
      'Rose gold frames are pretty.',
      'Hope to see you soon.',
    ]) {
      expect(joined(text)).toBe(text)
    }
  })
})

describe('redactReplyInput more staff roles, in privacy mode', () => {
  it('masks the name next to the role', () => {
    for (const [text, expected] of [
      [
        'Nurse practitioner Raj listened to all my concerns.',
        'Nurse practitioner [PERSON] listened to all my concerns.',
      ],
      [
        'We saw Ed, the PA, who took time with us.',
        'We saw [PERSON], the PA, who took time with us.',
      ],
      ['Fatima, his assistant, was lovely.', '[PERSON], his assistant, was lovely.'],
      ['Our NP Zed was thorough.', 'Our NP [PERSON] was thorough.'],
      ['The tech Zed took my X-rays.', 'The tech [PERSON] took my X-rays.'],
      ['Our scheduler Zed found a slot.', 'Our scheduler [PERSON] found a slot.'],
      ['The coordinator, Zed, called back.', 'The coordinator, [PERSON], called back.'],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('keeps the staff names outside privacy mode', () => {
    const text = 'Nurse practitioner Raj and the tech Zed were great.'
    expect(joined(text, KEEP)).toBe(text)
  })

  it('reads PA after a town as the state', () => {
    for (const text of [
      'We drove in from Pittsburgh, PA for this.',
      'Best office in Erie, PA Highly recommend.',
    ]) {
      expect(joined(text)).toBe(text)
    }
  })
})

describe('redactReplyInput a town after "from", in privacy mode', () => {
  it('masks it unless a journey leads to it', () => {
    for (const [text, expected] of [
      ['Got a call back from Tyler.', 'Got a call back from [PERSON].'],
      ['I heard back from Madison!', 'I heard back from [PERSON]!'],
      [
        'Got a reminder from Austin and from Savannah.',
        'Got a reminder from [PERSON] and from [PERSON].',
      ],
      ['Great help from Tyler', 'Great help from [PERSON]'],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('leaves it after a journey or another place word', () => {
    for (const text of [
      'We drove in from Austin.',
      'Best clinic in Tyler.',
      'We came all the way from Madison.',
      'I’m from Austin. We’re originally from Tyler.',
      'Worth the drive from Tyler!',
      'We moved here from Savannah.',
      'We are visiting from Madison',
    ]) {
      expect(joined(text)).toBe(text)
    }
  })
})

describe('redactReplyInput more given names, in privacy mode', () => {
  it('masks the common staff names', () => {
    for (const [text, expected] of [
      ['Richard did my crown.', '[PERSON] did my crown.'],
      [
        'Brenda at the front desk was patient.',
        '[PERSON] at the front desk was patient.',
      ],
      ['Priya and Raj cleaned my teeth.', '[PERSON] and [PERSON] cleaned my teeth.'],
      ['My visit with Mohammed went well.', 'My visit with [PERSON] went well.'],
      [
        'Ahmed, Fatima and Mei were great.',
        '[PERSON], [PERSON] and [PERSON] were great.',
      ],
      ['Xiomara and Chantal were kind.', '[PERSON] and [PERSON] were kind.'],
      ['Cory took my X-rays.', '[PERSON] took my X-rays.'],
      ['I asked for richard again.', 'I asked for [PERSON] again.'],
      ['Precious at the front desk is a gem.', '[PERSON] at the front desk is a gem.'],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('reads "precious" as a word unless a name cue follows it', () => {
    const text = 'Precious little time was wasted. My teeth are precious to me.'
    expect(joined(text)).toBe(text)
  })

  it('reads Spanish and Bulgarian everyday words as words', () => {
    expect(
      joined('La comida es sana y la reina del lugar es la paella.', PRIVACY, 'es-Latn'),
    ).toBe('La comida es sana y la reina del lugar es la paella.')
    expect(joined('Бяхме сами в чакалнята.', PRIVACY, 'bg-Cyrl')).toBe(
      'Бяхме сами в чакалнята.',
    )
  })
})

describe('redactReplyInput more family forms, after a possessive', () => {
  it('masks the name', () => {
    for (const [text, expected] of [
      ['My parents Bob and Sue loved it.', 'My parents [PERSON] and [PERSON] loved it.'],
      [
        'Our grandparents Ruth and Joe came.',
        'Our grandparents [PERSON] and [PERSON] came.',
      ],
      ['My mother in law Barbara came along.', 'My mother in law [PERSON] came along.'],
      ['Her father in law Rick drove.', 'Her father in law [PERSON] drove.'],
      ['My step-mom Ruth loved it.', 'My step-mom [PERSON] loved it.'],
      ['My step dad Rick drove.', 'My step dad [PERSON] drove.'],
      ['My great-grandma Ruth loved it.', 'My great-grandma [PERSON] loved it.'],
      ['My great-great-grandpa Lou is 99.', 'My great-great-grandpa [PERSON] is 99.'],
      ['My SO Rick loved it.', 'My SO [PERSON] loved it.'],
      ['Took my youngest Ava here.', 'Took my youngest [PERSON] here.'],
      [
        'Took my oldest Ava and my eldest Leo.',
        'Took my oldest [PERSON] and my eldest [PERSON].',
      ],
      ['My oldest son Eli was calm.', 'My oldest son [PERSON] was calm.'],
    ] as const) {
      for (const mode of EVERY_MODE) expect(joined(text, mode)).toBe(expected)
    }
  })

  it('leaves the same words without a possessive or a name', () => {
    for (const text of [
      'It was SO Good. I was so Happy with it.',
      'Great Grandma’s Kitchen is next door. Step Up Dance is across the street.',
      'This is their oldest Starbucks. My career in law Enforcement taught me patience.',
    ]) {
      for (const mode of OUTSIDE_PRIVACY) expect(joined(text, mode)).toBe(text)
    }
  })
})

describe('redactReplyInput risky everyday US prose outside privacy mode', () => {
  it('leaves brands, chains, dishes, events, teams and towns', () => {
    for (const text of [
      'We took my mom to Olive Garden for her birthday and the breadsticks were endless.',
      'My husband ordered the Big Mac and my son got a Happy Meal.',
      'We celebrated my dad’s retirement at Ruth’s Chris Steak House.',
      'Brought my mom Mother’s Day weekend and they gave her a rose.',
      'Took my husband Father’s Day and he loved the brisket.',
      'Took my parents Christmas Eve and the place was decorated beautifully.',
      'We watched the Dallas Cowboys game at the bar with my brother.',
      'Go Texas Tech! The tech who fixed our Wi-Fi was quick.',
      'We drove from Austin for my nephew’s graduation party.',
      'Ordered my daughter the Shirley Temple and she was thrilled.',
      'We booked their Kids Club and my twins loved it.',
      'My mother in law loved the Eggs Benedict.',
      'Took my step-dad Veterans Day and they comped his meal.',
      'Brought my youngest Halloween night for the costume contest.',
      'My SO and I split the Philly Cheesesteak.',
      'Took my grandparents Fourth of July and watched the fireworks.',
      'Brought my bestie Galentine’s Day and the cocktails were perfect.',
      'Brought my girls Taco Tuesday and it was a blast.',
      'Took my in-laws New Years Eve and the countdown was fun.',
      'My husband and his brother Super Bowl party was catered by them.',
    ]) {
      expect(joined(text, KEEP)).toBe(text)
    }
  })
})
