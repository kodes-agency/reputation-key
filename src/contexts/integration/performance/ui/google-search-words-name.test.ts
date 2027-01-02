import { describe, expect, it } from 'vitest'
import { createPropertyNameMatcher } from './google-search-words-name'

describe('createPropertyNameMatcher', () => {
  it('matches a search that holds the name, in any order and case', () => {
    const uses = createPropertyNameMatcher('Hotel Grand Plaza')
    expect(uses('grand plaza')).toBe(true)
    expect(uses('Plaza Grand hotel sofia')).toBe(true)
  })

  it('sets common words aside only when something else of the name is left', () => {
    const uses = createPropertyNameMatcher('Hotel Aurora')
    expect(uses('aurora')).toBe(true)
    expect(uses('hotel in sofia')).toBe(false)
    const onlyCommon = createPropertyNameMatcher('The Inn')
    expect(onlyCommon('inn')).toBe(true)
    expect(onlyCommon('hotel')).toBe(false)
  })

  it('ignores accents and punctuation', () => {
    expect(createPropertyNameMatcher('Café Zürich & Spa')('cafe zurich')).toBe(true)
  })

  it('lets a name of three identifying words miss one', () => {
    const uses = createPropertyNameMatcher('Grand Plaza Sofia')
    expect(uses('grand plaza')).toBe(true)
    expect(uses('hotel in sofia')).toBe(false)
  })

  it('matches the name run together', () => {
    expect(createPropertyNameMatcher('Grand Plaza')('grandplaza')).toBe(true)
  })

  it('matches nothing for a name with no words', () => {
    expect(createPropertyNameMatcher('  ---  ')('anything')).toBe(false)
  })

  describe('typos', () => {
    const uses = createPropertyNameMatcher('Harbor View Inn')

    it('forgives two swapped letters on a word of four or more letters', () => {
      expect(uses('harbor veiw inn')).toBe(true)
    })

    it('forgives one letter more or less on a word of six or more letters', () => {
      expect(uses('harbour view inn')).toBe(true)
      expect(uses('harbr view inn')).toBe(false)
    })

    it('forgives no letter edit on a short word, so "wren" is not "when"', () => {
      const wren = createPropertyNameMatcher('The Wren Hotel')
      expect(wren('wren hotel')).toBe(true)
      expect(wren('when to visit bramwell')).toBe(false)
      expect(wren('wern hotel')).toBe(true)
    })

    it('does not forgive a swap in a word of three letters', () => {
      expect(createPropertyNameMatcher('Sol Spa')('slo')).toBe(false)
    })
  })

  describe('"&" and B&B names', () => {
    it('does not count the two "b"s of B&B as name words', () => {
      const uses = createPropertyNameMatcher('Maple Leaf B&B')
      expect(uses('maple leaf')).toBe(true)
      expect(uses('maple leaf bed and breakfast')).toBe(true)
      expect(uses('leaf peeping')).toBe(false)
    })

    it('reads "&" as "and" in a name', () => {
      const uses = createPropertyNameMatcher('Smith & Daughters Bakery')
      expect(uses('smith and daughters')).toBe(true)
      expect(uses('smith daughters bakery')).toBe(true)
    })

    it('matches nothing for a name that is only B&B', () => {
      expect(createPropertyNameMatcher('B&B')('bed and breakfast near me')).toBe(false)
    })
  })

  it('does not match a search about somewhere to stay', () => {
    const uses = createPropertyNameMatcher('Hotel Grand Plaza')
    expect(uses('hotels near me')).toBe(false)
    expect(uses('cheap rooms')).toBe(false)
  })

  it('forgives a missing apostrophe and a plural', () => {
    const uses = createPropertyNameMatcher("Joe's Pizza")
    expect(uses('joes pizza')).toBe(true)
    expect(uses("joe's pizza menu")).toBe(true)
    expect(uses('joe pizza')).toBe(true)
  })

  it('needs the first word of a three-word name', () => {
    const uses = createPropertyNameMatcher('Blue Heron Beach Resort')
    expect(uses('blue heron')).toBe(true)
    expect(uses('blue beach')).toBe(true)
    expect(uses('heron beach')).toBe(false)
  })

  describe('Cyrillic and Latin spelling', () => {
    const STARA_ZAGORA = ['стара загора']

    it.each([
      ['Hotel Ambiance', 'хотел амбианс', []],
      ['Hotel Ambiance', 'хотел амбианс, улица „морска“, стара загора', []],
      ['Хотел Амбианс', 'hotel ambiance', []],
      ['Hotel Central', 'хотел централ', []],
      ['Hotel Victoria', 'хотел виктория', []],
      ['Hotel Maria', 'хотел мария', []],
      ['Ресторант Амбианс', 'ambiance', []],
      ['Кафе Виктория', 'victoria cafe', []],
      ['Hotel Stara Zagora', 'хотел стара загора', STARA_ZAGORA],
      ['Hotel Sofia', 'хотел софия', ['софия']],
      ['Хотел Ёлка', 'хотел елка', []],
      ['Hotel Ambiance', 'hotel ambience', []],
    ] as const)('"%s" is found in "%s"', (name, keyword, areaTerms) => {
      expect(createPropertyNameMatcher(name, areaTerms)(keyword)).toBe(true)
    })

    it.each([
      ['Hotel Ambiance', 'стара загора', []],
      ['Hotel Ambiance', 'хотели в стара загора', []],
      ['Hotel Ambiance', 'hotel ambians', []],
      ['Хотел Амбианс', 'hotels in stara zagora', []],
      ['Hotel Central', 'централна гара', []],
      ['Hotel Central', 'хотел център', []],
      ['Hotel Marina', 'хотел мария', []],
      ['Hotel Marina', 'хотел марица', []],
      ['Hotel Oliver', 'хотели сливен', []],
      ['Hotel Latina', 'хотел в планина', []],
      ['Studio Hotel', 'хотел стадион', []],
      ['Hotel Ramada', 'хотел самара', []],
      ['Ресторант Амбианс', 'restaurants near me', []],
      ['Hotel Stara Zagora', 'стара загора', STARA_ZAGORA],
      ['Hotel Sofia', 'хотели софия', ['софия']],
    ] as const)('"%s" is not found in "%s"', (name, keyword, areaTerms) => {
      expect(createPropertyNameMatcher(name, areaTerms)(keyword)).toBe(false)
    })
  })
})
