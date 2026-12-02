import { describe, expect, it } from 'vitest'
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import {
  createSearchClassifier,
  groupMonth,
  PEOPLE_MODE_MIN_COUNTED,
  shareBounds,
  thresholdOf,
} from './google-search-words-groups'
import {
  hasPhrase,
  normalizeSearch,
  vocabularyFor,
} from './google-search-words-vocabulary'

const groupOf = (
  family: BusinessFamily | null,
  name: string,
  areaTerms: readonly string[],
  keyword: string,
) => createSearchClassifier({ propertyName: name, areaTerms, family })(keyword).group

describe('lodging', () => {
  const group = (keyword: string) =>
    groupOf('lodging', 'Harbor View Inn', ['port ellis', '04107'], keyword)

  it.each([
    ['harbor view inn', 'name'],
    ['harbor veiw inn reviews', 'name'],
    ['hotels in port ellis', 'area'],
    ['port ellis 04107', 'area'],
    ['hotels near me', 'area'],
    ['bed and breakfast near me', 'area'],
    ['pet friendly hotels', 'want'],
    ['hotel with pool', 'want'],
    ['oceanfront hotels', 'want'],
    ['hotels', 'kind'],
    ['places to stay', 'kind'],
    ['coffee near me', 'other'],
    ['lobster pound', 'other'],
  ] as const)('"%s" is %s', (keyword, expected) => {
    expect(group(keyword)).toBe(expected)
  })

  it('does not take "breakfast" from "bed and breakfast"', () => {
    expect(group('bed and breakfast')).toBe('kind')
    expect(group('b&b')).toBe('kind')
    expect(group('hotel with breakfast')).toBe('want')
  })

  it('names the thing asked for', () => {
    const classify = createSearchClassifier({
      propertyName: 'Harbor View Inn',
      areaTerms: [],
      family: 'lodging',
    })
    expect(classify('dog friendly rooms')).toEqual({ group: 'want', want: 'pets' })
    expect(classify('hotel hot tub')).toEqual({ group: 'want', want: 'a hot tub or spa' })
  })

  it('asks for your name before anything else', () => {
    expect(groupOf('lodging', 'Pool House Hotel', ['boston'], 'pool house')).toBe('name')
  })
})

describe('food and drink', () => {
  const group = (keyword: string) =>
    groupOf('food_drink', 'Casa Lupe', ['austin', '78701'], keyword)

  it.each([
    ['casa lupe menu', 'name'],
    ['restaurants in austin', 'area'],
    ['restaurants near me', 'area'],
    ['coffee near me', 'area'],
    ['happy hour', 'want'],
    ['patio dining', 'want'],
    ['brunch', 'want'],
    ['steakhouse', 'kind'],
    ['cocktail bars', 'kind'],
    ['hotels near me', 'other'],
    ['bakery', 'kind'],
  ] as const)('"%s" is %s', (keyword, expected) => {
    expect(group(keyword)).toBe(expected)
  })
})

describe('beauty and wellness', () => {
  const group = (keyword: string) =>
    groupOf('beauty_wellness', 'Rosa Nails', ['denver', '80202'], keyword)

  it.each([
    ['rosa nails denver', 'name'],
    ['nail salon denver', 'area'],
    ['gel nails', 'want'],
    ['massage near me', 'want'],
    ['hair salon', 'kind'],
    ['spa near me', 'area'],
    ['gift card', 'want'],
    ['pizza near me', 'other'],
  ] as const)('"%s" is %s', (keyword, expected) => {
    expect(group(keyword)).toBe(expected)
  })
})

describe('a business with no word list', () => {
  it('groups by name, area and other only', () => {
    const group = (keyword: string) =>
      groupOf(null, 'Quick Fix Plumbing', ['reno'], keyword)
    expect(vocabularyFor(null)).toBeNull()
    expect(group('quick fix plumbing')).toBe('name')
    expect(group('plumber reno')).toBe('area')
    expect(group('plumber near me')).toBe('other')
    expect(group('hotels near me')).toBe('other')
  })
})

describe('normalizeSearch', () => {
  it('lowercases, drops accents and punctuation, and pads for whole-word matches', () => {
    expect(normalizeSearch('  Café  Zürich!')).toBe(' cafe zurich ')
    expect(hasPhrase(normalizeSearch('hotels'), 'hotel')).toBe(false)
    expect(hasPhrase(normalizeSearch('best hotel in town'), 'hotel')).toBe(true)
  })

  it('reads every spelling of bed and breakfast as one word', () => {
    expect(normalizeSearch('B&B near me')).toBe(' bnb near me ')
    expect(normalizeSearch('b and b')).toBe(' bnb ')
    expect(normalizeSearch('Bed and Breakfast')).toBe(' bnb ')
  })
})

describe('groupMonth', () => {
  const classify = createSearchClassifier({
    propertyName: 'Harbor View Inn',
    areaTerms: [],
    family: 'lodging',
  })
  const counted = (keyword: string, value: number) => ({
    keyword,
    value,
    threshold: null,
  })
  const small = (keyword: string, threshold = 15) => ({ keyword, value: null, threshold })

  it('weighs groups by people when five phrases or more have a count', () => {
    const rows = Array.from({ length: PEOPLE_MODE_MIN_COUNTED }, (_, index) =>
      counted(`hotels ${index}`, 20),
    )
    const month = groupMonth(rows, classify)
    expect(month.mode).toBe('people')
    expect(month.groups.kind.weight).toBe(100)
    expect(month.countedSum).toBe(100)
  })

  it('weighs groups by phrases for a quiet profile', () => {
    const month = groupMonth(
      [counted('hotels', 40), small('inns'), small('motels')],
      classify,
    )
    expect(month.mode).toBe('phrases')
    expect(month.groups.kind.weight).toBe(3)
    expect(month.counted).toBe(1)
    expect(month.hidden).toBe(2)
  })

  it('reads N off the rows', () => {
    expect(thresholdOf([small('a', 10), small('b', 12)])).toBe(12)
    expect(thresholdOf([counted('a', 20)])).toBeNull()
  })

  it('never adds a "fewer than N" into a sum', () => {
    const month = groupMonth([counted('hotels', 40), small('inns', 14)], classify)
    expect(month.groups.kind.sum).toBe(40)
    expect(month.countedSum).toBe(40)
  })

  it('bounds a share with every hidden phrase at its least and at its most', () => {
    const rows = [
      counted('harbor view inn', 100),
      counted('hotels', 100),
      small('harbor view inn deals'),
      small('inns'),
    ]
    const month = groupMonth(
      rows,
      createSearchClassifier({
        propertyName: 'Harbor View Inn',
        areaTerms: [],
        family: 'lodging',
      }),
    )
    const [low, high] = shareBounds(month, 'name')
    // name: 100 counted + its one hidden phrase (1 to 14 people); the other hidden phrase 1 to 14
    expect(low).toBeCloseTo(101 / (200 + 1 + 14))
    expect(high).toBeCloseTo(114 / (200 + 14 + 1))
  })
})
