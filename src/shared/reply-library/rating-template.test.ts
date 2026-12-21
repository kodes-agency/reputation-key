import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkRatingTemplate } from './rating-template'
import { ratingWordingAllowed } from './local-replies'
vi.mock('./local-replies', () => ({ ratingWordingAllowed: vi.fn() }))

describe('checkRatingTemplate', () => {
  const allowed = vi.mocked(ratingWordingAllowed)
  const template = {
    body: 'Thank you for your rating.',
    languageGroup: 'en-Latn',
    starsMin: 1,
    starsMax: 5,
    privacyMode: false,
  }

  beforeEach(() => {
    allowed.mockReset()
    allowed.mockReturnValue(true)
  })

  it('accepts reviewed neutral wording for the whole star range', () => {
    expect(checkRatingTemplate(template)).toBe(true)
    expect(allowed).toHaveBeenCalledWith('Thank you for your rating.', 'en-Latn', 1, 5)
  })

  it('refuses wording the reviewed catalogue does not allow for every star', () => {
    allowed.mockReturnValue(false)

    expect(checkRatingTemplate({ ...template, starsMin: 3, starsMax: 5 })).toBe(false)
    expect(allowed).toHaveBeenCalledWith('Thank you for your rating.', 'en-Latn', 3, 5)
  })

  it.each([
    ['a star below one', 0, 5],
    ['a star above five', 1, 6],
    ['a reversed range', 4, 2],
    ['a part star', 1.5, 5],
    ['a missing number', Number.NaN, 5],
  ])('refuses %s without asking the catalogue', (_label, starsMin, starsMax) => {
    expect(checkRatingTemplate({ ...template, starsMin, starsMax })).toBe(false)
    expect(allowed).not.toHaveBeenCalled()
  })

  it.each([
    ['an empty body', '   '],
    ['wording that assumes a written review', 'Thank you for your kind words.'],
    ['a greeting', 'Hello, thank you for your rating.'],
    ['a manual field', 'Thank you for your rating, {staff_name}.'],
    ['a visit field', 'Thank you for your {visit_word}.'],
    ['an emoji', 'Thank you for your rating ✨'],
    ['a link', 'Thank you. See www.example.com'],
  ])('refuses %s even when the catalogue allows it', (_label, body) => {
    expect(checkRatingTemplate({ ...template, body })).toBe(false)
  })

  it('applies privacy mode', () => {
    const body = 'Thank you for rating your appointment.'

    expect(checkRatingTemplate({ ...template, body })).toBe(true)
    expect(checkRatingTemplate({ ...template, body, privacyMode: true })).toBe(false)
  })

  it('accepts a single star', () => {
    expect(checkRatingTemplate({ ...template, starsMin: 2, starsMax: 2 })).toBe(true)
  })
})
