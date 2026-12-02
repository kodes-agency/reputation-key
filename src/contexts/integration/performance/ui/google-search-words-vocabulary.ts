// The plain word lists the search words band groups searches with, one set per
// business family chosen from the Property's Google primary category. A guess
// made in the browser from the words alone: the page says "seem to", never
// states it as fact. Kept conservative on purpose: everyday words only, nothing
// that guesses at health, religion or other sensitive categories. A family with
// no list here (any other kind of business) groups by name, area and other.
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'

/** One thing people ask for, in words a manager would use ("pets", "the water"). */
export type WantRule = Readonly<{ label: string; phrases: readonly string[] }>

export type Vocabulary = Readonly<{
  wants: readonly WantRule[]
  /** Words for a kind of place ("hotels", "restaurants"). */
  kinds: readonly string[]
  /** The kinds that mean this business itself: only these make "near me" the area. */
  core: readonly string[]
}>

const OPENING_HOURS: WantRule = {
  label: 'opening hours',
  phrases: ['hours', 'open now', 'open late', 'open sunday', 'open today'],
}
const A_DEAL = (...more: string[]): WantRule => ({
  label: 'a deal',
  phrases: ['cheap', 'deal', 'deals', 'discount', 'coupon', 'coupons', ...more],
})

/** Pets as a guest asks for them; a bare "dog" is also a hot dog. */
const DOG_FRIENDLY: readonly string[] = [
  'dog friendly',
  'dogs allowed',
  'pet friendly',
  'pets allowed',
]

const LODGING_KINDS: readonly string[] = [
  'hotel',
  'hotels',
  'inn',
  'inns',
  'motel',
  'motels',
  'lodging',
  'lodge',
  'lodges',
  'bnb',
  'resort',
  'resorts',
  'hostel',
  'hostels',
  'guest house',
  'guesthouse',
  'suite',
  'suites',
  'accommodation',
  'accommodations',
  'cottage',
  'cottages',
  'cabin',
  'cabins',
  'vacation rental',
  'vacation rentals',
  'places to stay',
  'where to stay',
]

const LODGING: Vocabulary = {
  wants: [
    { label: 'pets', phrases: ['pet', 'pets', ...DOG_FRIENDLY] },
    {
      label: 'the water',
      phrases: [
        'oceanfront',
        'waterfront',
        'beachfront',
        'lakefront',
        'lake view',
        'ocean view',
        'beach access',
        'on the beach',
        'seaside',
      ],
    },
    {
      label: 'the holidays',
      phrases: [
        'christmas',
        'thanksgiving',
        'holiday weekend',
        'holiday season',
        'new years',
        'easter',
      ],
    },
    { label: 'events', phrases: ['festival', 'event', 'events', 'concert', 'market'] },
    {
      label: 'things to do',
      phrases: ['things to do', 'tour', 'tours', 'trail', 'trails', 'hiking'],
    },
    { label: 'a fireplace', phrases: ['fireplace', 'fireplaces'] },
    { label: 'a pool', phrases: ['pool', 'pools'] },
    { label: 'a hot tub or spa', phrases: ['hot tub', 'jacuzzi', 'spa'] },
    {
      label: 'a celebration',
      phrases: ['wedding', 'weddings', 'honeymoon', 'anniversary'],
    },
    { label: 'a getaway', phrases: ['getaway', 'romantic', 'weekend'] },
    A_DEAL('budget', 'weekly rates', 'last minute'),
    { label: 'breakfast', phrases: ['breakfast'] },
    { label: 'parking or charging', phrases: ['parking', 'charging'] },
    {
      label: 'room for a family',
      phrases: ['family', 'kids', 'kitchen', 'kitchenette', 'bedroom'],
    },
    { label: 'adults only', phrases: ['adults only'] },
    { label: 'a room tonight', phrases: ['tonight', 'late check in'] },
  ],
  kinds: LODGING_KINDS,
  core: LODGING_KINDS,
}

const FOOD_DRINK: Vocabulary = {
  wants: [
    { label: 'pets', phrases: DOG_FRIENDLY },
    {
      label: 'outdoor seating',
      phrases: [
        'patio',
        'outdoor seating',
        'outdoor dining',
        'terrace',
        'rooftop',
        'beer garden',
      ],
    },
    {
      label: 'a table',
      phrases: ['reservation', 'reservations', 'book a table', 'table for', 'booking'],
    },
    {
      label: 'delivery or takeout',
      phrases: [
        'delivery',
        'takeout',
        'take out',
        'order to go',
        'food to go',
        'order online',
      ],
    },
    { label: 'the menu', phrases: ['menu', 'menus', 'prices', 'specials'] },
    { label: 'happy hour', phrases: ['happy hour'] },
    A_DEAL(),
    {
      label: 'a certain meal',
      phrases: ['breakfast', 'brunch', 'lunch', 'dinner', 'thanksgiving'],
    },
    {
      label: 'live music or events',
      phrases: ['live music', 'music', 'event', 'events', 'trivia', 'karaoke'],
    },
    {
      label: 'a celebration',
      phrases: ['birthday', 'party', 'private dining', 'private event', 'anniversary'],
    },
    { label: 'room for kids', phrases: ['kids', 'kid friendly', 'family friendly'] },
    OPENING_HOURS,
  ],
  kinds: [
    'restaurant',
    'restaurants',
    'bars',
    'pub',
    'pubs',
    'cafe',
    'cafes',
    'coffee shop',
    'coffee shops',
    'coffee',
    'bakery',
    'bakeries',
    'bistro',
    'diner',
    'steak house',
    'steakhouse',
    'pizza',
    'pizzeria',
    'sushi',
    'brewery',
    'breweries',
    'cocktail bar',
    'cocktail bars',
    'places to eat',
    'where to eat',
    'food',
  ],
  // Other kinds of food and drink ("coffee near me") are somebody else's town search.
  core: ['restaurant', 'restaurants', 'food', 'places to eat', 'where to eat'],
}

const BEAUTY_KINDS: readonly string[] = [
  'salon',
  'salons',
  'hair salon',
  'nail salon',
  'barber',
  'barbers',
  'barber shop',
  'barbershop',
  'spa',
  'spas',
  'day spa',
  'beauty',
  'hair',
  'hairdresser',
  'hair stylist',
  'beauty parlour',
  'wellness',
]

const BEAUTY_WELLNESS: Vocabulary = {
  wants: [
    { label: 'a massage', phrases: ['massage', 'massages'] },
    { label: 'a facial', phrases: ['facial', 'facials'] },
    {
      label: 'nails',
      phrases: [
        'manicure',
        'pedicure',
        'nails',
        'gel nails',
        'acrylic nails',
        'nail art',
      ],
    },
    {
      label: 'a haircut or colour',
      phrases: [
        'haircut',
        'haircuts',
        'hair color',
        'hair colour',
        'highlights',
        'balayage',
        'blowout',
        'blow dry',
        'hair extensions',
      ],
    },
    { label: 'waxing', phrases: ['waxing'] },
    {
      label: 'lashes or brows',
      phrases: [
        'lashes',
        'lash extensions',
        'eyelash',
        'eyelashes',
        'brows',
        'eyebrow',
        'eyebrows',
        'microblading',
      ],
    },
    A_DEAL('groupon', 'specials'),
    { label: 'a gift', phrases: ['gift card', 'gift cards', 'gift certificate'] },
    {
      label: 'an appointment',
      phrases: ['book', 'booking', 'appointment', 'appointments', 'walk in', 'walk ins'],
    },
    { label: 'prices', phrases: ['price', 'prices', 'cost', 'how much'] },
    {
      label: 'a celebration',
      phrases: ['bridal', 'bride', 'wedding', 'bachelorette', 'prom'],
    },
    OPENING_HOURS,
  ],
  kinds: BEAUTY_KINDS,
  core: BEAUTY_KINDS,
}

const VOCABULARIES: Readonly<Record<BusinessFamily, Vocabulary>> = {
  lodging: LODGING,
  food_drink: FOOD_DRINK,
  beauty_wellness: BEAUTY_WELLNESS,
}

/** The lists for a family, or null for any other kind of business. */
export function vocabularyFor(family: BusinessFamily | null): Vocabulary | null {
  return family === null ? null : VOCABULARIES[family]
}

/** Said with "near me": a search for a kind of place near the guest, not a town. */
export const NEAR_ME_PHRASES: readonly string[] = [
  'near me',
  'nearby',
  'near by',
  'close to me',
  'around me',
]

/**
 * The search as lowercase words with single spaces and a space at each end, so
 * a phrase is found with `includes(` ${phrase} `)` and never inside a longer
 * word. "B&B", "b and b" and "bed and breakfast" become one word, "bnb".
 */
export function normalizeSearch(text: string): string {
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  const joined = ` ${words} `
  return joined.replace(/ (?:b and b|bed and breakfast) /g, ' bnb ')
}

export function hasPhrase(normalized: string, phrase: string): boolean {
  return normalized.includes(` ${phrase} `)
}

export function hasAnyPhrase(normalized: string, phrases: readonly string[]): boolean {
  return phrases.some((phrase) => hasPhrase(normalized, phrase))
}
