import { describe, expect, it } from 'vitest'
import { redactReplyInput, type ReplyInputRedactionResult } from './reply-input-redaction'
import {
  AMBIGUOUS_GIVEN_NAMES,
  BULGARIAN_GIVEN_NAMES,
  GIVEN_NAMES,
} from './reply-input-redaction-lexicon'

// The name rules owner-approved on 2026-12-19 for the staged reply source: a
// name after a title or a family word is masked in every mode, and in privacy
// mode (health providers) a common given name is masked wherever it stands,
// while insurers, towns, brands, months and medical words stay. Every name,
// review and place here is invented or generic.

type Mode = Readonly<{ keepStaffNames?: true; maskGivenNames?: true }>

const PLAIN: Mode = {}
const KEEP: Mode = { keepStaffNames: true }
const PRIVACY: Mode = { maskGivenNames: true }
const EVERY_MODE = [PLAIN, KEEP, PRIVACY] as const

function redact(
  text: string,
  mode: Mode = PRIVACY,
  languageCode = 'en-Latn-US',
): ReplyInputRedactionResult {
  return redactReplyInput({
    text,
    countryCode: 'US',
    languageCode,
    identities: [],
    ...mode,
  })
}

/** The redacted sentences joined by one space, so a title's sentence split does not matter. */
function joined(text: string, mode: Mode = PRIVACY, languageCode?: string): string {
  const result = redact(text, mode, languageCode)
  if (result.status !== 'redacted') {
    throw new Error(`expected a redaction, got ${result.reason}`)
  }
  return result.sentences.map((sentence) => sentence.text).join(' ')
}

describe('redactReplyInput titles in every mode', () => {
  it('masks an everyday word used as a name after a title', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('Ms. Park was kind.', mode)).toBe('Ms. [PERSON] was kind.')
      expect(joined('We saw Dr. Grand today.', mode)).toBe('We saw Dr. [PERSON] today.')
      expect(joined('Doctor Park explained it.', mode)).toBe(
        'Doctor [PERSON] explained it.',
      )
    }
  })

  it('stops a titled name before a capitalised business word', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('Dr. Smile Dental is the best.', mode)).toBe(
        'Dr. [PERSON] Dental is the best.',
      )
      expect(joined('Dr. Smile Orthodontics is the best.', mode)).toBe(
        'Dr. [PERSON] Orthodontics is the best.',
      )
      expect(joined('Mr. Bob Plumbing came by.', mode)).toBe(
        'Mr. [PERSON] Plumbing came by.',
      )
      expect(joined('Ms. Lee Pizza was good.', mode)).toBe('Ms. [PERSON] Pizza was good.')
      expect(joined('Mr. Grill was kind.', mode)).toBe('Mr. [PERSON] was kind.')
      expect(joined('Dr. Anna Park was kind.', mode)).toBe('Dr. [PERSON] was kind.')
    }
  })

  it('never reads a grammar word after a title as a name', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('We live on Elm Dr. In the morning it is quiet.', mode)).toBe(
        'We live on Elm Dr. In the morning it is quiet.',
      )
    }
  })

  it('leaves the same words alone without a title, and never masks "and"', () => {
    for (const mode of EVERY_MODE) {
      const text =
        'We walked in the park near the clinic. Grand Avenue and Park Street were busy.'
      expect(joined(text, mode)).toBe(text)
      expect(joined('Mr. and Mrs. Park were kind.', mode)).toBe(
        'Mr. and Mrs. [PERSON] were kind.',
      )
    }
  })
})

describe('redactReplyInput family words in every mode', () => {
  it('masks a name right after a family word', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('My daughter Nora loved it.', mode)).toBe(
        'My daughter [PERSON] loved it.',
      )
      expect(joined('My son, Eli, was nervous.', mode)).toBe(
        'My son, [PERSON], was nervous.',
      )
      expect(joined('Our son Eli and daughter Mia were calm.', mode)).toBe(
        'Our son [PERSON] and daughter [PERSON] were calm.',
      )
      expect(joined('Thanks to my husband Dan for driving.', mode)).toBe(
        'Thanks to my husband [PERSON] for driving.',
      )
    }
  })

  it('masks a name set off before a family word', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('Nora, my daughter, loved it.', mode)).toBe(
        '[PERSON], my daughter, loved it.',
      )
    }
  })

  it('masks Spanish and Bulgarian family names', () => {
    for (const mode of EVERY_MODE) {
      expect(joined('Mi hija Nora estaba tranquila.', mode, 'es-Latn')).toBe(
        'Mi hija [PERSON] estaba tranquila.',
      )
      expect(joined('Дъщеря ми Нора беше спокойна.', mode, 'bg-Cyrl')).toBe(
        'Дъщеря ми [PERSON] беше спокойна.',
      )
    }
  })

  it('masks a name after the other family words and an in-law', () => {
    const cases = [
      ['My hubby Dan drove.', 'My hubby [PERSON] drove.'],
      ['My mother-in-law Barbara came along.', 'My mother-in-law [PERSON] came along.'],
      ['Our son-in-law Rick helped.', 'Our son-in-law [PERSON] helped.'],
      ['My mum Sue loved it.', 'My mum [PERSON] loved it.'],
      [
        'My mommy Jodi and my momma Reese came.',
        'My mommy [PERSON] and my momma [PERSON] came.',
      ],
      [
        'My stepdad Rick and stepmom Kay came.',
        'My stepdad [PERSON] and stepmom [PERSON] came.',
      ],
      [
        'My stepmother Kay and stepfather Lou came.',
        'My stepmother [PERSON] and stepfather [PERSON] came.',
      ],
      ['My daddy Joe was calm.', 'My daddy [PERSON] was calm.'],
      [
        'My granddad Walter and grandad Ned came.',
        'My granddad [PERSON] and grandad [PERSON] came.',
      ],
      ['My nana Rose and papa Lou came.', 'My nana [PERSON] and papa [PERSON] came.'],
      ['My twins Ava and Mia were calm.', 'My twins [PERSON] and [PERSON] were calm.'],
      ['My sis Kim and my bro Tyler came.', 'My sis [PERSON] and my bro [PERSON] came.'],
    ] as const
    for (const mode of [...EVERY_MODE, { ...KEEP, ...PRIVACY }]) {
      for (const [text, expected] of cases) expect(joined(text, mode)).toBe(expected)
    }
  })

  it('leaves the new family words without a name unchanged', () => {
    const text =
      'My mother-in-law loved it. My twins were calm. Nana and Papa came too. The in-law suite was quiet.'
    for (const mode of EVERY_MODE) expect(joined(text, mode)).toBe(text)
  })

  it('leaves family words without a name unchanged', () => {
    for (const mode of EVERY_MODE) {
      const text =
        'My daughter loved it. My son and I waited. It was my wife’s birthday. Mom loved it. Today, my daughter had a checkup. Honestly my son was calm.'
      expect(joined(text, mode)).toBe(text)
    }
  })

  it('leaves a pet name outside privacy mode', () => {
    for (const mode of [PLAIN, KEEP]) {
      expect(joined('My dog Juno loved the walk.', mode)).toBe(
        'My dog Juno loved the walk.',
      )
    }
  })
})

describe('redactReplyInput given names in privacy mode', () => {
  it('masks common given names anywhere, with a surname, a possessive or a partner', () => {
    expect(joined('Linda at the front desk was kind.')).toBe(
      '[PERSON] at the front desk was kind.',
    )
    expect(joined('Pam and Tomas checked us in.')).toBe(
      '[PERSON] and [PERSON] checked us in.',
    )
    expect(joined('Leah Morgan drew my blood and Marisol took my vitals.')).toBe(
      '[PERSON] drew my blood and [PERSON] took my vitals.',
    )
    expect(joined('Brian and Jenna were patient. Linda’s help mattered.')).toBe(
      '[PERSON] and [PERSON] were patient. [PERSON]’s help mattered.',
    )
    expect(joined('Mike, Jen and Liz were great.')).toBe(
      '[PERSON], [PERSON] and [PERSON] were great.',
    )
    expect(joined('Pam and I talked. Jenna I think was her name.')).toBe(
      '[PERSON] and I talked. [PERSON] I think was her name.',
    )
    // The initial ends a sentence, so each sentence keeps its own placeholder.
    expect(joined('Dr. Ivan I. Petrov was kind.', PLAIN)).toBe(
      'Dr. [PERSON] [PERSON] was kind.',
    )
  })

  it('masks a name after thanks and ignores a request to keep staff names', () => {
    expect(joined('Thank you Maria!')).toBe('Thank you [PERSON]!')
    expect(
      joined('Coach Tess was patient.', { maskGivenNames: true, keepStaffNames: true }),
    ).toBe('Coach [PERSON] was patient.')
  })

  it('masks an ambiguous name capitalised mid-sentence', () => {
    expect(joined('We loved how Grace explained it.')).toBe(
      'We loved how [PERSON] explained it.',
    )
    const text = 'Will do again. Grace and patience from everyone.'
    expect(joined(text)).toBe(text)
  })

  it('reads a line break without punctuation as mid-sentence, as the flattened text does', () => {
    const result = redact('Great visit\nWill do again')
    expect(result.status === 'redacted' && result.sentences.map((s) => s.text)).toEqual([
      'Great visit',
      '[PERSON] do again',
    ])
  })

  it('reads a name after what other cues masked, so the second pass finds nothing', () => {
    expect(joined('The dr from Austin was kind.')).toBe('The dr [PERSON] was kind.')
    expect(joined('Pam Dr. Lee’s assistant called.')).toBe(
      '[PERSON] Dr. [PERSON]’s assistant called.',
    )
  })

  it('masks unambiguous names in any case when capitalisation is unreliable', () => {
    expect(joined('linda at the desk was kind. will come back.')).toBe(
      '[PERSON] at the desk was kind. will come back.',
    )
  })

  it('leaves insurers, towns, places, brands, months and medical words unchanged', () => {
    for (const text of [
      'They take Aetna, Cigna, Humana, Kaiser, Medicare, Medicaid and Blue Cross.',
      'We drove in from Austin. The office near Madison is new.',
      'Jackson County sends people here. Mary Washington Hospital was clean.',
      'We drove from San Antonio to St. Luke’s Hospital.',
      'We moved here from Victoria. The Lincoln office is close.',
      'A nurse from Megan Regional Hospital called. I stopped at Walgreens.',
      'We came in May and again in late June. Our April visit was fine.',
      'The MRI, the X-Ray and the Tylenol helped. My Covid test was quick.',
    ]) {
      expect(joined(text)).toBe(text)
    }
  })

  it('masks a name after a possessive or after a preposition that does not lead to a town', () => {
    for (const [text, expected] of [
      [
        'I got a reminder call from Jessica at the front desk.',
        'I got a reminder call from [PERSON] at the front desk.',
      ],
      [
        'Help from Brittany at the desk made it easy.',
        'Help from [PERSON] at the desk made it easy.',
      ],
      ['Our Jessica is the best hygienist.', 'Our [PERSON] is the best hygienist.'],
      ['We were in Megan’s room for an hour.', 'We were in [PERSON]’s room for an hour.'],
      [
        'Her Linda and their Kevin are both kind.',
        'Her [PERSON] and their [PERSON] are both kind.',
      ],
      ['A call from Austin Reed came.', 'A call from [PERSON] came.'],
      ['We sat in Jordan’s office.', 'We sat in [PERSON]’s office.'],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('masks an ambiguous name that starts a sentence when a verb or a staff phrase follows', () => {
    for (const [text, expected] of [
      [
        'Great visit. Heather was amazing with my son.',
        'Great visit. [PERSON] was amazing with my son.',
      ],
      ['Carol at the desk is a gem.', '[PERSON] at the desk is a gem.'],
      [
        'Holly in billing fixed it. Dawn on the phone was patient.',
        '[PERSON] in billing fixed it. [PERSON] on the phone was patient.',
      ],
      ['Ruby Lane explained everything.', '[PERSON] explained everything.'],
      ['Amber’s care was gentle.', '[PERSON]’s care was gentle.'],
      ['Holly and Dawn were great.', '[PERSON] and [PERSON] were great.'],
    ] as const) {
      expect(joined(text)).toBe(expected)
    }
  })

  it('leaves an everyday word or a month that starts a sentence', () => {
    const text =
      'Will do again. Grace and patience from everyone. Hope to come back. Mark your calendars. May was busy.'
    expect(joined(text)).toBe(text)
  })

  it('masks bare Bulgarian and Spanish given names', () => {
    expect(joined('Николай и Димитър бяха любезни.', PRIVACY, 'bg-Cyrl')).toBe(
      '[PERSON] и [PERSON] бяха любезни.',
    )
    expect(joined('Гергана беше любезна.', PRIVACY, 'bg-Cyrl')).toBe(
      '[PERSON] беше любезна.',
    )
    expect(joined('Иван беше любезен, а Мария ни помогна.', PRIVACY, 'bg-Cyrl')).toBe(
      '[PERSON] беше любезен, а [PERSON] ни помогна.',
    )
    expect(joined('Днес Пламен и Цвети ни прегледаха.', PRIVACY, 'bg-Cyrl')).toBe(
      'Днес [PERSON] и [PERSON] ни прегледаха.',
    )
    expect(joined('Pablo nos atendió muy bien.', PRIVACY, 'es-Latn')).toBe(
      '[PERSON] nos atendió muy bien.',
    )
  })

  it('leaves ordinary Bulgarian prose, its capitalised sentence starts included', () => {
    for (const text of [
      'Много сме доволни. Персоналът беше любезен и внимателен. Чисто, бързо и професионално. Препоръчвам клиниката! Слава богу, всичко мина добре. Добри лекари.',
      'всичко беше добре, ясен отговор и тихо място. добри лекари, мила атмосфера.',
      'Пътувахме от София до Варна. Весела атмосфера, светла и чиста клиника.',
    ]) {
      expect(joined(text, PRIVACY, 'bg-Cyrl')).toBe(text)
    }
  })

  it('masks names in all-caps and in all-lower-case reviews', () => {
    expect(joined('GREAT SERVICE FROM LINDA')).toBe('GREAT SERVICE FROM [PERSON]')
    expect(joined('thanks linda!')).toBe('thanks [PERSON]!')
  })

  it('pins the known over-masks as accepted behaviour', () => {
    expect(joined('I parked my Mercedes at Target.')).toBe(
      'I parked my [PERSON] at Target.',
    )
    expect(joined('We stopped at Wendy’s after the visit.')).toBe(
      'We stopped at [PERSON]’s after the visit.',
    )
    expect(joined('I was born at Beth Israel.')).toBe('I was born at [PERSON].')
    expect(joined('We live in Austin and love it.')).toBe(
      'We live in [PERSON] and love it.',
    )
    expect(joined('Art classes for kids are fun.')).toBe(
      '[PERSON] classes for kids are fun.',
    )
  })

  it('reads a Spanish everyday word as a word, not a name', () => {
    expect(joined('Muy linda la clínica y Marisol fue amable.', PRIVACY, 'es-Latn')).toBe(
      'Muy linda la clínica y [PERSON] fue amable.',
    )
    expect(joined('Linda atención de todos.', PRIVACY, 'es-Latn')).toBe(
      'Linda atención de todos.',
    )
    expect(joined('Rosa nos atendió y Mila fue amable.', PRIVACY, 'es-Latn')).toBe(
      '[PERSON] nos atendió y [PERSON] fue amable.',
    )
  })

  it('leaves bare given names outside privacy mode', () => {
    for (const mode of [PLAIN, KEEP]) {
      expect(joined('Linda at the front desk was kind.', mode)).toBe(
        'Linda at the front desk was kind.',
      )
    }
  })
})

describe('given-name lexicon', () => {
  const all = new Set(
    [
      ...GIVEN_NAMES,
      ...AMBIGUOUS_GIVEN_NAMES.en,
      ...AMBIGUOUS_GIVEN_NAMES.es,
      ...AMBIGUOUS_GIVEN_NAMES.bg,
    ].map((name) => name.toLowerCase()),
  )

  it('holds the common US given names and short forms, and no month', () => {
    expect(all.size).toBeGreaterThanOrEqual(1_000)
    expect(all.size).toBeLessThanOrEqual(1_800)
    for (const name of 'pam jen liz kim mike dave tom steve joe tony nick matt jim linda leah tomas marisol brian jenna'.split(
      ' ',
    )) {
      expect(all.has(name)).toBe(true)
    }
    for (const month of ['april', 'may', 'june', 'august']) {
      expect(all.has(month)).toBe(false)
    }
  })

  it('holds two to three hundred common Bulgarian given names, written in Cyrillic', () => {
    expect(BULGARIAN_GIVEN_NAMES.length).toBeGreaterThanOrEqual(180)
    expect(BULGARIAN_GIVEN_NAMES.length).toBeLessThanOrEqual(300)
    expect(new Set(BULGARIAN_GIVEN_NAMES).size).toBe(BULGARIAN_GIVEN_NAMES.length)
    for (const name of BULGARIAN_GIVEN_NAMES)
      expect(name).toMatch(/^\p{Script=Cyrillic}+$/u)
    for (const name of 'николай димитър гергана пламен цвети'.split(' ')) {
      expect(BULGARIAN_GIVEN_NAMES).toContain(name)
    }
  })
})
