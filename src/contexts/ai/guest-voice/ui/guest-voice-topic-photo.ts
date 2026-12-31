import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import type { ReviewTopicV3 } from '../contracts'

type TopicPhotos = Readonly<{
  defaults: Readonly<Record<BusinessFamily | 'other', string>>
  terms: Readonly<Record<string, readonly string[]>>
}>

// Photos by topic in the design library. Use only a family already shared
// with this browser. The issue's approved title can name a more specific photo.
export const TOPIC_PHOTOS: Readonly<Record<ReviewTopicV3, TopicPhotos>> = {
  staff_service: {
    defaults: {
      lodging: 'desk-bell',
      food_drink: 'serving-tray',
      beauty_wellness: 'name-badge',
      other: 'name-badge',
    },
    terms: {
      'desk-bell': ['front desk', 'reception'],
      'serving-tray': ['waiter', 'bartender'],
      'name-badge': ['guide', 'therapist', 'trainer', 'manager'],
    },
  },
  speed_waiting: {
    defaults: {
      lodging: 'clock',
      food_drink: 'hourglass',
      beauty_wellness: 'clock',
      other: 'clock',
    },
    terms: {
      clock: ['delay', 'late'],
      hourglass: ['waiting time'],
      'queue-post': ['queue', 'line'],
      'takeaway-bag': ['takeaway', 'delivery'],
    },
  },
  booking_arrival: {
    defaults: {
      lodging: 'room-key',
      food_drink: 'calendar',
      beauty_wellness: 'calendar',
      other: 'calendar',
    },
    terms: {
      calendar: ['booking', 'appointment', 'cancellation'],
      'room-key': ['check-in', 'room type'],
      suitcase: ['luggage', 'check-out', 'transfer'],
      tickets: ['ticket', 'voucher'],
    },
  },
  main_service: {
    defaults: {
      lodging: 'bed',
      food_drink: 'clipboard',
      beauty_wellness: 'scissors-and-comb',
      other: 'clipboard',
    },
    terms: {
      clipboard: ['the service itself'],
      bed: ['room', 'bed', 'mattress'],
      pillows: ['pillow', 'sheets'],
      'scissors-and-comb': ['cut', 'color', 'styling'],
      'nail-polish': ['nails', 'manicure'],
      'massage-stones': ['massage', 'treatment'],
      'sailing-boat': ['boat', 'trip', 'cruise'],
      'compass-and-map': ['tour', 'route'],
      dumbbells: ['training', 'weights'],
      'yoga-mat': ['class', 'yoga'],
      backpack: ['hike', 'day trip'],
      toolbox: ['repair', 'installation'],
    },
  },
  food_drink: {
    defaults: {
      lodging: 'coffee',
      food_drink: 'dinner',
      beauty_wellness: 'coffee',
      other: 'coffee',
    },
    terms: {
      coffee: ['coffee', 'café'],
      breakfast: ['breakfast', 'buffet'],
      dinner: ['dinner', 'restaurant', 'dish'],
      pasta: ['pasta', 'lunch', 'portion'],
      dessert: ['dessert', 'cake'],
      wine: ['wine', 'bar'],
      cocktail: ['cocktail', 'drinks', 'minibar'],
      tea: ['tea'],
      smoothie: ['juice', 'smoothie'],
      fruit: ['fruit', 'snacks'],
    },
  },
  cleanliness: {
    defaults: {
      lodging: 'towels',
      food_drink: 'clean-plates',
      beauty_wellness: 'soap',
      other: 'spray-and-cloth',
    },
    terms: {
      towels: ['towel', 'room'],
      'spray-and-cloth': ['table', 'equipment', 'smell'],
      soap: ['hygiene', 'hands'],
      'wash-basin': ['bathroom', 'sink'],
      'toilet-paper': ['toilet', 'restroom'],
      'bucket-and-mop': ['floor', 'carpet'],
      'clean-plates': ['plates', 'cutlery', 'kitchen'],
    },
  },
  facilities_equipment: {
    defaults: {
      lodging: 'shower',
      food_drink: 'armchair',
      beauty_wellness: 'hair-dryer',
      other: 'air-conditioner',
    },
    terms: {
      shower: ['shower', 'hot water'],
      'air-conditioner': ['air conditioning'],
      thermostat: ['heating', 'temperature'],
      'wi-fi-router': ['wifi', 'internet'],
      tv: ['tv'],
      elevator: ['elevator', 'lift'],
      pool: ['pool', 'whirlpool'],
      sauna: ['sauna', 'steam room'],
      locker: ['locker', 'changing room'],
      treadmill: ['machines', 'equipment'],
      armchair: ['seats', 'chairs', 'furniture'],
      'hair-dryer': ['hair dryer', 'tools'],
      bathrobe: ['robe', 'slippers'],
      parasol: ['terrace', 'beach', 'sunbeds'],
      snorkel: ['diving gear', 'rental gear'],
      'key-cards': ['key card', 'door'],
    },
  },
  price_billing: {
    defaults: {
      lodging: 'receipt',
      food_drink: 'receipt',
      beauty_wellness: 'receipt',
      other: 'receipt',
    },
    terms: {
      receipt: ['bill', 'extra charge'],
      'card-terminal': ['card payment'],
      coins: ['price', 'tip', 'value'],
      'gift-voucher': ['voucher', 'discount', 'refund'],
    },
  },
  atmosphere_noise: {
    defaults: {
      lodging: 'sleep-mask',
      food_drink: 'candle',
      beauty_wellness: 'plant',
      other: 'speaker',
    },
    terms: {
      speaker: ['music', 'noise'],
      'sleep-mask': ['street noise', 'quiet'],
      candle: ['mood'],
      'table-lamp': ['lighting'],
      plant: ['decor'],
    },
  },
  location_access: {
    defaults: {
      lodging: 'map-pin',
      food_drink: 'map-pin',
      beauty_wellness: 'map-pin',
      other: 'map-pin',
    },
    terms: {
      'map-pin': ['location', 'finding us'],
      car: ['parking'],
      wheelchair: ['wheelchair access', 'stairs'],
      signpost: ['signs', 'meeting point'],
    },
  },
  safety: {
    defaults: {
      lodging: 'fire-extinguisher',
      food_drink: 'wet-floor-sign',
      beauty_wellness: 'padlock',
      other: 'padlock',
    },
    terms: {
      padlock: ['lock', 'theft'],
      'fire-extinguisher': ['fire exit', 'smoke'],
      'first-aid-box': ['injury', 'illness'],
      'life-jacket': ['life jacket'],
      'wet-floor-sign': ['wet floor', 'slippery'],
      helmet: ['helmet', 'protective gear'],
    },
  },
  communication: {
    defaults: {
      lodging: 'letter',
      food_drink: 'menu',
      beauty_wellness: 'telephone',
      other: 'telephone',
    },
    terms: {
      telephone: ['phone', 'call'],
      letter: ['email', 'confirmation', 'reply'],
      laptop: ['website', 'listing', 'photos'],
      menu: ['menu', 'allergens'],
      notepad: ['information', 'instructions'],
    },
  },
}

function words(text: string) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/wi[\s‐‑-]?fi/gu, 'wifi')
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim()
}

export function topicPhoto(
  topic: ReviewTopicV3,
  family: BusinessFamily | null | undefined,
  title?: string,
) {
  const { defaults, terms } = TOPIC_PHOTOS[topic]
  let photo = defaults[family ?? 'other']
  if (!title) return photo
  const label = ' ' + words(title) + ' '
  let longest = 0
  for (const [image, hints] of Object.entries(terms)) {
    for (const hint of hints) {
      const phrase = words(hint)
      // Prefer "street noise" over "noise". Whole words avoid "tea" in "team".
      if (
        phrase.length > longest &&
        (label.includes(' ' + phrase + ' ') || label.includes(' ' + phrase + 's '))
      ) {
        photo = image
        longest = phrase.length
      }
    }
  }
  return photo
}
