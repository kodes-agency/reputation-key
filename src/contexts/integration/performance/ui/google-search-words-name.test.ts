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

  it('does not match a search about somewhere to stay', () => {
    const uses = createPropertyNameMatcher('Hotel Grand Plaza')
    expect(uses('hotels near me')).toBe(false)
    expect(uses('cheap rooms')).toBe(false)
  })
})
