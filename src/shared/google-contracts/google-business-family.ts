// The broad kind of business a Property is, worked out from Google's primary
// category for one purpose only: choosing the plain word lists the search words
// band groups searches with (ADR 0050 §3, composition in the browser). It is a
// hint and is never shown as a venue type or used to filter (docs/BETA.md §3);
// the category text itself stays on the server.

export type BusinessFamily = 'lodging' | 'food_drink' | 'beauty_wellness'

/**
 * The category's last words name what the business is ("Italian restaurant",
 * "Boutique hotel"), so a category belongs to a family when it ENDS with one of
 * these phrases. "Hotel supply store" and "Ski resort" therefore match nothing.
 * Beauty is tried before food and drink so "Eyebrow bar" is not a bar.
 */
const FAMILY_ENDINGS: readonly (readonly [BusinessFamily, readonly string[]])[] = [
  [
    'beauty_wellness',
    [
      'salon',
      'barber shop',
      'barbershop',
      'barber',
      'hairdresser',
      'hair stylist',
      'beauty parlour',
      'beauty parlor',
      'spa',
      'massage therapist',
      'massage',
      'wellness center',
      'wellness centre',
      'sauna',
      'eyebrow bar',
      'nail bar',
      'lash bar',
      'makeup artist',
      'hair removal service',
    ],
  ],
  [
    'lodging',
    [
      'hotel',
      'motel',
      'inn',
      'hostel',
      'lodge',
      'bed and breakfast',
      'guest house',
      'guesthouse',
      'lodging',
      'accommodation',
      'vacation home rental',
      'holiday home rental',
      'holiday apartment rental',
    ],
  ],
  [
    'food_drink',
    [
      'restaurant',
      'steak house',
      'steakhouse',
      'bar',
      'bar and grill',
      'pub',
      'gastropub',
      'cafe',
      'coffee shop',
      'coffee house',
      'bakery',
      'bistro',
      'brasserie',
      'diner',
      'pizzeria',
      'brewery',
      'tea house',
      'ice cream shop',
      'juice bar',
      'sandwich shop',
      'deli',
      'donut shop',
      'dessert shop',
    ],
  ],
]

/** A category that is only this word names the family too ("Resort"). */
const WHOLE_CATEGORIES: ReadonlyMap<string, BusinessFamily> = new Map([
  ['resort', 'lodging'],
])

const wordsOf = (text: string): readonly string[] =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word.length > 0)

function endsWith(words: readonly string[], phrase: string): boolean {
  const tail = phrase.split(' ')
  if (words.length < tail.length) return false
  return tail.every((word, index) => words[words.length - tail.length + index] === word)
}

/** The family of Google's primary category, or null when it is none of the three. */
export function businessFamilyOfCategory(
  category: string | null | undefined,
): BusinessFamily | null {
  if (typeof category !== 'string') return null
  const words = wordsOf(category)
  if (words.length === 0) return null
  const whole = WHOLE_CATEGORIES.get(words.join(' '))
  if (whole) return whole
  for (const [family, endings] of FAMILY_ENDINGS) {
    if (endings.some((phrase) => endsWith(words, phrase))) return family
  }
  return null
}
