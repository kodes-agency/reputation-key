import { describe, expect, it } from 'vitest'
import { businessFamilyOfCategory } from './google-business-family'

describe('businessFamilyOfCategory', () => {
  it.each([
    ['Hotel', 'lodging'],
    ['Resort hotel', 'lodging'],
    ['Resort', 'lodging'],
    ['Bed & breakfast', 'lodging'],
    ['Inn', 'lodging'],
    ['Boutique hotel', 'lodging'],
    ['Motel', 'lodging'],
    ['Lodge', 'lodging'],
    ['Italian restaurant', 'food_drink'],
    ['Steak house', 'food_drink'],
    ['Cocktail bar', 'food_drink'],
    ['Pub', 'food_drink'],
    ['Cafe', 'food_drink'],
    ['Coffee shop', 'food_drink'],
    ['Bakery', 'food_drink'],
    ['Nail salon', 'beauty_wellness'],
    ['Hair salon', 'beauty_wellness'],
    ['Day spa', 'beauty_wellness'],
    ['Facial spa', 'beauty_wellness'],
    ['Massage therapist', 'beauty_wellness'],
    ['Barber shop', 'beauty_wellness'],
    ['Eyebrow bar', 'beauty_wellness'],
  ])('%s is %s', (category, family) => {
    expect(businessFamilyOfCategory(category)).toBe(family)
  })

  it.each([
    'Hotel supply store',
    'Ski resort',
    'Boat rental service',
    'Gym',
    'Tour operator',
    '',
    '   ',
  ])('%j is none of the three families', (category) => {
    expect(businessFamilyOfCategory(category)).toBeNull()
  })

  it('has no family for a missing category', () => {
    expect(businessFamilyOfCategory(null)).toBeNull()
    expect(businessFamilyOfCategory(undefined)).toBeNull()
  })
})
