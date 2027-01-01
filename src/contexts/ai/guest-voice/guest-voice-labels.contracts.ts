// The words Guest Voice may print on its own (ADR 0031, the Guest Voice design of
// 2026-12-16). Interactive reads never show a word a guest or the model wrote: an
// automatic label is a fixed topic or reported-reason label, or a literal from the
// reviewed tables below. A manager's own issue name is the only verbatim text, and it
// always travels marked as the manager's.
//
// Browser-safe: plain literals and pure functions. The object table was generated once
// from `review-vocabulary-hints-v1` (sha256 c493a2f5…) through the issue normalizer, then
// pinned here. A later hint or catalogue change adds no display word until this table is
// reviewed again; the Node test checks the snapshot and its digest.
import type { ReviewUrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'
import {
  REVIEW_TOPIC_LABELS_V3,
  type ReviewTopicV3,
} from '#/shared/analysis/review-topic-taxonomy'
import type { Sense } from './guest-voice-v2-facts.contracts'

/** sha256 of `JSON.stringify(Object.entries(GUEST_VOICE_OBJECT_LABELS).sort())`. */
export const GUEST_VOICE_OBJECT_LABELS_DIGEST =
  '5bd2289b9de61bed5d795ad2587c47310d4e4cb634a33904044ade3b40115742' as const

/** `${topic}/${canonical thing}` to the literal shown for it. */
export const GUEST_VOICE_OBJECT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'atmosphere_noise/crowd': 'crowd',
  'atmosphere_noise/decor': 'decor',
  'atmosphere_noise/engine noise': 'engine noise',
  'atmosphere_noise/group size': 'group size',
  'atmosphere_noise/lighting': 'lighting',
  'atmosphere_noise/music': 'music',
  'atmosphere_noise/neighbour': 'neighbour',
  'atmosphere_noise/noise': 'noise',
  'atmosphere_noise/smell': 'smell',
  'atmosphere_noise/smoke': 'smoke',
  'atmosphere_noise/street noise': 'street noise',
  'atmosphere_noise/terrace': 'terrace',
  'atmosphere_noise/view': 'view',
  'booking_arrival/access card': 'access card',
  'booking_arrival/appointment': 'appointment',
  'booking_arrival/arrival': 'arrival',
  'booking_arrival/boarding': 'boarding',
  'booking_arrival/booking': 'booking',
  'booking_arrival/cancellation': 'cancellation',
  'booking_arrival/class booking': 'class booking',
  'booking_arrival/double booking': 'double booking',
  'booking_arrival/early check-in': 'early check-in',
  'booking_arrival/itinerary change': 'itinerary change',
  'booking_arrival/late check-out': 'late check-out',
  'booking_arrival/meeting point': 'meeting point',
  'booking_arrival/online booking': 'online booking',
  'booking_arrival/overbooking': 'overbooking',
  'booking_arrival/pick-up': 'pick-up',
  'booking_arrival/reminder': 'reminder',
  'booking_arrival/rescheduling': 'rescheduling',
  'booking_arrival/reservation': 'reservation',
  'booking_arrival/room type': 'room type',
  'booking_arrival/sign-up': 'sign-up',
  'booking_arrival/table assignment': 'table assignment',
  'booking_arrival/ticket': 'ticket',
  'booking_arrival/time slot': 'time slot',
  'booking_arrival/transfer': 'transfer',
  'booking_arrival/trial session': 'trial session',
  'cleanliness/basin': 'basin',
  'cleanliness/bathroom': 'bathroom',
  'cleanliness/boat': 'boat',
  'cleanliness/brush': 'brush',
  'cleanliness/bus': 'bus',
  'cleanliness/cabin': 'cabin',
  'cleanliness/carpet': 'carpet',
  'cleanliness/chair': 'chair',
  'cleanliness/changing room': 'changing room',
  'cleanliness/cutlery': 'cutlery',
  'cleanliness/deck': 'deck',
  'cleanliness/equipment': 'equipment',
  'cleanliness/floor': 'floor',
  'cleanliness/glass': 'glass',
  'cleanliness/kitchen': 'kitchen',
  'cleanliness/life jacket': 'life jacket',
  'cleanliness/locker room': 'locker room',
  'cleanliness/machine': 'machine',
  'cleanliness/mat': 'mat',
  'cleanliness/menu': 'menu',
  'cleanliness/plate': 'plate',
  'cleanliness/pool': 'pool',
  'cleanliness/reception': 'reception',
  'cleanliness/robe': 'robe',
  'cleanliness/room': 'room',
  'cleanliness/sauna': 'sauna',
  'cleanliness/seat': 'seat',
  'cleanliness/sheet': 'sheets',
  'cleanliness/shower': 'shower',
  'cleanliness/slipper': 'slippers',
  'cleanliness/table': 'table',
  'cleanliness/toilet': 'toilet',
  'cleanliness/tool': 'tools',
  'cleanliness/towel': 'towel',
  'cleanliness/treatment room': 'treatment room',
  'cleanliness/van': 'van',
  'cleanliness/vehicle': 'vehicle',
  'communication/aftercare': 'aftercare',
  'communication/allergen information': 'allergen information',
  'communication/app': 'app',
  'communication/booking confirmation': 'booking confirmation',
  'communication/commentary': 'commentary',
  'communication/confirmation': 'confirmation',
  'communication/consultation': 'consultation',
  'communication/direction': 'directions',
  'communication/email': 'email',
  'communication/information': 'information',
  'communication/instruction': 'instructions',
  'communication/itinerary': 'itinerary',
  'communication/listing': 'listing',
  'communication/menu': 'menu',
  'communication/notice': 'notice',
  'communication/opening hour': 'opening hours',
  'communication/phone': 'phone',
  'communication/photo': 'photos',
  'communication/price list': 'price list',
  'communication/reply': 'reply',
  'communication/safety briefing': 'safety briefing',
  'communication/timetable': 'timetable',
  'communication/weather update': 'weather update',
  'communication/website': 'website',
  'facilities_equipment/air conditioning': 'air conditioning',
  'facilities_equipment/anchor': 'anchor',
  'facilities_equipment/basin': 'basin',
  'facilities_equipment/bus': 'bus',
  'facilities_equipment/canopy': 'canopy',
  'facilities_equipment/card machine': 'card machine',
  'facilities_equipment/chair': 'chair',
  'facilities_equipment/engine': 'engine',
  'facilities_equipment/equipment': 'equipment',
  'facilities_equipment/fan': 'fan',
  'facilities_equipment/fridge': 'fridge',
  'facilities_equipment/gps': 'gps',
  'facilities_equipment/hair dryer': 'hair dryer',
  'facilities_equipment/headset': 'headset',
  'facilities_equipment/heating': 'heating',
  'facilities_equipment/high chair': 'high chair',
  'facilities_equipment/hot tub': 'hot tub',
  'facilities_equipment/hot water': 'hot water',
  'facilities_equipment/key card': 'key card',
  'facilities_equipment/ladder': 'ladder',
  'facilities_equipment/life jacket': 'life jacket',
  'facilities_equipment/lift': 'lift',
  'facilities_equipment/lighting': 'lighting',
  'facilities_equipment/locker': 'locker',
  'facilities_equipment/machine': 'machine',
  'facilities_equipment/massage table': 'massage table',
  'facilities_equipment/mat': 'mat',
  'facilities_equipment/microphone': 'microphone',
  'facilities_equipment/mirror': 'mirror',
  'facilities_equipment/music system': 'music system',
  'facilities_equipment/pool': 'pool',
  'facilities_equipment/radio': 'radio',
  'facilities_equipment/safe': 'safe',
  'facilities_equipment/sail': 'sail',
  'facilities_equipment/sauna': 'sauna',
  'facilities_equipment/seat belt': 'seat belt',
  'facilities_equipment/shower': 'shower',
  'facilities_equipment/steam room': 'steam room',
  'facilities_equipment/terrace': 'terrace',
  'facilities_equipment/toilet': 'toilet',
  'facilities_equipment/treadmill': 'treadmill',
  'facilities_equipment/tv': 'tv',
  'facilities_equipment/van': 'van',
  'facilities_equipment/water fountain': 'water fountain',
  'facilities_equipment/weight': 'weights',
  'facilities_equipment/wifi': 'wifi',
  'food_drink/bar': 'bar',
  'food_drink/barbecue': 'barbecue',
  'food_drink/beer': 'beer',
  'food_drink/bread': 'bread',
  'food_drink/breakfast': 'breakfast',
  'food_drink/buffet': 'buffet',
  'food_drink/burger': 'burger',
  'food_drink/cafe': 'cafe',
  'food_drink/cocktail': 'cocktail',
  'food_drink/coffee': 'coffee',
  'food_drink/dessert': 'dessert',
  'food_drink/dinner': 'dinner',
  'food_drink/dish': 'dish',
  'food_drink/drink': 'drink',
  'food_drink/food': 'food',
  'food_drink/fruit': 'fruit',
  'food_drink/juice': 'juice',
  'food_drink/lunch': 'lunch',
  'food_drink/main course': 'main course',
  'food_drink/menu': 'menu',
  'food_drink/minibar': 'minibar',
  'food_drink/pasta': 'pasta',
  'food_drink/pizza': 'pizza',
  'food_drink/portion': 'portion',
  'food_drink/protein shake': 'protein shake',
  'food_drink/restaurant': 'restaurant',
  'food_drink/salad': 'salad',
  'food_drink/smoothie': 'smoothie',
  'food_drink/snack': 'snack',
  'food_drink/starter': 'starter',
  'food_drink/steak': 'steak',
  'food_drink/tasting': 'tasting',
  'food_drink/tea': 'tea',
  'food_drink/vending machine': 'vending machine',
  'food_drink/water': 'water',
  'food_drink/wine': 'wine',
  'location_access/beach': 'beach',
  'location_access/direction': 'directions',
  'location_access/entrance': 'entrance',
  'location_access/harbour': 'harbour',
  'location_access/jetty': 'jetty',
  'location_access/meeting point': 'meeting point',
  'location_access/outdoor seating': 'outdoor seating',
  'location_access/parking': 'parking',
  'location_access/pick-up point': 'pick-up point',
  'location_access/pier': 'pier',
  'location_access/public transport': 'public transport',
  'location_access/signage': 'signage',
  'location_access/stairs': 'stairs',
  'location_access/wheelchair access': 'wheelchair access',
  'main_service/activity': 'activity',
  'main_service/apartment': 'apartment',
  'main_service/aromatherapy': 'aromatherapy',
  'main_service/balayage': 'balayage',
  'main_service/beard trim': 'beard trim',
  'main_service/bed': 'bed',
  'main_service/blow dry': 'blow-dry',
  'main_service/boat': 'boat',
  'main_service/body wrap': 'body wrap',
  'main_service/class': 'class',
  'main_service/coaching': 'coaching',
  'main_service/cruise': 'cruise',
  'main_service/day trip': 'day trip',
  'main_service/excursion': 'excursion',
  'main_service/eyebrow': 'eyebrow',
  'main_service/facial': 'facial',
  'main_service/fishing trip': 'fishing trip',
  'main_service/hair colour': 'hair colour',
  'main_service/haircut': 'haircut',
  'main_service/highlight': 'highlights',
  'main_service/hot stone': 'hot stone',
  'main_service/hot tub': 'hot tub',
  'main_service/itinerary': 'itinerary',
  'main_service/lash extension': 'lash extension',
  'main_service/lesson': 'lesson',
  'main_service/manicure': 'manicure',
  'main_service/massage pressure': 'massage pressure',
  'main_service/massage': 'massage',
  'main_service/mattress': 'mattress',
  'main_service/nail polish': 'nail polish',
  'main_service/pedicure': 'pedicure',
  'main_service/personal training': 'personal training',
  'main_service/pilates class': 'pilates class',
  'main_service/pillow': 'pillow',
  'main_service/pool': 'pool',
  'main_service/programme': 'programme',
  'main_service/room': 'room',
  'main_service/route': 'route',
  'main_service/sailing': 'sailing',
  'main_service/sauna': 'sauna',
  'main_service/scrub': 'scrub',
  'main_service/session': 'session',
  'main_service/shave': 'shave',
  'main_service/steam room': 'steam room',
  'main_service/stop': 'stop',
  'main_service/styling': 'styling',
  'main_service/suite': 'suite',
  'main_service/swimming stop': 'swimming stop',
  'main_service/tour': 'tour',
  'main_service/training session': 'training session',
  'main_service/treatment': 'treatment',
  'main_service/trial class': 'trial class',
  'main_service/trip': 'trip',
  'main_service/waxing': 'waxing',
  'main_service/workout': 'workout',
  'main_service/yoga class': 'yoga class',
  'price_billing/bill': 'bill',
  'price_billing/billing': 'billing',
  'price_billing/cancellation fee': 'cancellation fee',
  'price_billing/card payment': 'card payment',
  'price_billing/city tax': 'city tax',
  'price_billing/contract': 'contract',
  'price_billing/cover charge': 'cover charge',
  'price_billing/deposit': 'deposit',
  'price_billing/direct debit': 'direct debit',
  'price_billing/discount': 'discount',
  'price_billing/entrance fee': 'entrance fee',
  'price_billing/extra charge': 'extra charge',
  'price_billing/fee': 'fee',
  'price_billing/fuel charge': 'fuel charge',
  'price_billing/gift voucher': 'gift voucher',
  'price_billing/joining fee': 'joining fee',
  'price_billing/membership': 'membership',
  'price_billing/package': 'package',
  'price_billing/parking fee': 'parking fee',
  'price_billing/refund': 'refund',
  'price_billing/resort fee': 'resort fee',
  'price_billing/service charge': 'service charge',
  'price_billing/tip': 'tip',
  'safety/anchor': 'anchor',
  'safety/balcony': 'balcony',
  'safety/chemical': 'chemicals',
  'safety/deck': 'deck',
  'safety/driving': 'driving',
  'safety/equipment': 'equipment',
  'safety/fire exit': 'fire exit',
  'safety/fire extinguisher': 'fire extinguisher',
  'safety/first aid': 'first aid',
  'safety/fuel': 'fuel',
  'safety/helmet': 'helmet',
  'safety/hot plate': 'hot plate',
  'safety/hot tool': 'hot tool',
  'safety/hot water': 'hot water',
  'safety/ladder': 'ladder',
  'safety/life jacket': 'life jacket',
  'safety/lifebuoy': 'lifebuoy',
  'safety/lock': 'lock',
  'safety/locker': 'locker',
  'safety/machine': 'machine',
  'safety/railing': 'railing',
  'safety/sauna': 'sauna',
  'safety/seat belt': 'seat belt',
  'safety/security': 'security',
  'safety/stairs': 'stairs',
  'safety/weight': 'weights',
  'safety/wet floor': 'wet floor',
  'safety/wiring': 'wiring',
  'speed_waiting/appointment': 'appointment',
  'speed_waiting/bill': 'bill',
  'speed_waiting/check-in': 'check-in',
  'speed_waiting/check-out': 'check-out',
  'speed_waiting/class start': 'class start',
  'speed_waiting/delay': 'delay',
  'speed_waiting/delivery': 'delivery',
  'speed_waiting/departure': 'departure',
  'speed_waiting/drink': 'drinks',
  'speed_waiting/entry': 'entry',
  'speed_waiting/food': 'food',
  'speed_waiting/kitchen': 'kitchen',
  'speed_waiting/laundry': 'laundry',
  'speed_waiting/machine': 'machine',
  'speed_waiting/order': 'order',
  'speed_waiting/pickup': 'pick-up',
  'speed_waiting/queue': 'queue',
  'speed_waiting/reception': 'reception',
  'speed_waiting/repair': 'repair',
  'speed_waiting/return': 'return',
  'speed_waiting/room service': 'room service',
  'speed_waiting/shower': 'shower',
  'speed_waiting/start time': 'start time',
  'speed_waiting/table': 'table',
  'speed_waiting/treatment time': 'treatment time',
  'speed_waiting/waiting time': 'waiting time',
  'speed_waiting/walk-in': 'walk-in',
  'staff_service/assistant': 'assistant',
  'staff_service/attendant': 'attendant',
  'staff_service/barber': 'barber',
  'staff_service/bartender': 'bartender',
  'staff_service/captain': 'captain',
  'staff_service/cashier': 'cashier',
  'staff_service/chef': 'chef',
  'staff_service/coach': 'coach',
  'staff_service/concierge': 'concierge',
  'staff_service/crew': 'crew',
  'staff_service/driver': 'driver',
  'staff_service/front desk': 'front desk',
  'staff_service/guide': 'guide',
  'staff_service/host': 'host',
  'staff_service/housekeeping': 'housekeeping',
  'staff_service/instructor': 'instructor',
  'staff_service/manager': 'manager',
  'staff_service/nail technician': 'nail technician',
  'staff_service/personal trainer': 'personal trainer',
  'staff_service/porter': 'porter',
  'staff_service/skipper': 'skipper',
  'staff_service/stylist': 'stylist',
  'staff_service/therapist': 'therapist',
  'staff_service/tour leader': 'tour leader',
  'staff_service/trainer': 'trainer',
  'staff_service/waiter': 'waiter',
})

/** Each listed cause phrase, as praise or as a complaint, per topic. Unlisted pairs supply no words. */
export const GUEST_VOICE_CAUSE_LABELS: Readonly<
  Partial<Record<ReviewTopicV3, Readonly<Record<Sense, readonly string[]>>>>
> = Object.freeze({
  staff_service: {
    praise: ['friendly', 'helpful', 'attentive', 'professional'],
    complaint: ['rude', 'unhelpful', 'dismissive'],
  },
  speed_waiting: {
    praise: ['quick', 'fast', 'prompt'],
    complaint: ['slow', 'long wait', 'late'],
  },
  booking_arrival: { praise: ['easy', 'smooth'], complaint: ['delayed', 'cancelled'] },
  main_service: {
    praise: ['comfortable', 'spacious'],
    complaint: ['uncomfortable', 'small'],
  },
  food_drink: {
    praise: ['fresh', 'tasty', 'delicious'],
    complaint: ['cold', 'stale', 'burnt'],
  },
  cleanliness: {
    praise: ['clean', 'spotless'],
    complaint: ['dirty', 'dust', 'dusty', 'stained', 'musty'],
  },
  facilities_equipment: {
    praise: ['reliable'],
    complaint: ['broken', 'not working', 'missing'],
  },
  price_billing: {
    praise: ['good value', 'affordable'],
    complaint: ['expensive', 'overcharged'],
  },
  atmosphere_noise: { praise: ['quiet', 'peaceful'], complaint: ['noisy', 'loud'] },
  location_access: { praise: ['convenient', 'central'], complaint: ['hard to find'] },
  communication: {
    praise: ['clear', 'responsive'],
    complaint: ['unclear', 'no reply'],
  },
})

/** A serious report leads with its reason and never names an alleged cause. */
export const GUEST_VOICE_REASON_LABELS: Readonly<Record<ReviewUrgentReasonV3, string>> =
  Object.freeze({
    safety: 'Reported safety concern',
    health: 'Reported health concern',
    discrimination: 'Reported discrimination',
    legal_threat: 'Reported legal threat',
  })

/** One row for every non-empty cause the tables do not list. */
export const GUEST_VOICE_OTHER_DETAILS_LABEL = 'Other details' as const
/** A topic every mentioning review is neutral about: no warning. */
export const GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL = 'Neutral feedback' as const

export type GuestVoiceLabelSource = 'automatic' | 'manager'
export type GuestVoiceDisplayLabel = Readonly<{
  text: string
  source: GuestVoiceLabelSource
}>

export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The literal for a canonical object, or null. Never echoes its input. */
export function objectLabel(
  topic: ReviewTopicV3,
  canonicalThing: string | null,
): string | null {
  // The topic prefix keeps every lookup clear of the object prototype.
  return canonicalThing === null
    ? null
    : (GUEST_VOICE_OBJECT_LABELS[`${topic}/${canonicalThing}`] ?? null)
}

/** The same normalisation cause counts use: trimmed and lower-cased. */
export function normalizedCause(raw: string | null): string {
  return raw?.trim().toLowerCase() ?? ''
}

/** The literal for a cause on this topic in this sense, or null. Never echoes its input. */
export function causeLabel(
  topic: ReviewTopicV3,
  sense: Sense,
  raw: string | null,
): string | null {
  const cause = normalizedCause(raw)
  return GUEST_VOICE_CAUSE_LABELS[topic]?.[sense].find((label) => label === cause) ?? null
}

/** The approved object, else the fixed topic. */
export function automaticIssueName(
  topic: ReviewTopicV3,
  canonicalThing: string | null,
): string {
  const object = objectLabel(topic, canonicalThing)
  return object === null ? REVIEW_TOPIC_LABELS_V3[topic] : sentenceCase(object)
}

/** One label to place in a view: `order` is the stable allocation key (an issue id). */
export type LabelEntry = Readonly<{
  key: string
  order: string
  text: string
  topic: ReviewTopicV3 | null
  source: GuestVoiceLabelSource
}>

function collidingGroups(
  entries: readonly LabelEntry[],
  texts: ReadonlyMap<string, string>,
  managerTexts: ReadonlySet<string>,
): readonly (readonly LabelEntry[])[] {
  const byText = new Map<string, LabelEntry[]>()
  for (const entry of entries) {
    const text = texts.get(entry.key) ?? entry.text
    const group = byText.get(text)
    if (group === undefined) byText.set(text, [entry])
    else group.push(entry)
  }
  return [...byText].flatMap(([text, group]) =>
    group.length > 1 || managerTexts.has(text) ? [group] : [],
  )
}

function byOrder(left: LabelEntry, right: LabelEntry): number {
  return left.order.localeCompare(right.order) || left.key.localeCompare(right.key)
}

/** The topics manager labels claim, by their text. */
function managerTopicsByText(
  managers: readonly LabelEntry[],
): ReadonlyMap<string, ReadonlySet<ReviewTopicV3>> {
  const byText = new Map<string, Set<ReviewTopicV3>>()
  for (const m of managers) {
    if (m.topic === null) continue
    const topics = byText.get(m.text)
    if (topics) topics.add(m.topic)
    else byText.set(m.text, new Set([m.topic]))
  }
  return byText
}

/**
 * Gives each label of one colliding group its fixed topic, into `texts`, when the
 * collision spans topics (with those manager labels of the same text claim) and the
 * topic is new information.
 */
function addTopics(
  group: readonly LabelEntry[],
  managerTopics: ReadonlyMap<string, ReadonlySet<ReviewTopicV3>>,
  texts: Map<string, string>,
): void {
  const topics = new Set(managerTopics.get(group[0]?.text ?? '') ?? [])
  for (const entry of group) if (entry.topic !== null) topics.add(entry.topic)
  if (topics.size < 2) return
  for (const entry of group) {
    const topic = entry.topic === null ? null : REVIEW_TOPIC_LABELS_V3[entry.topic]
    if (topic !== null && topic !== entry.text)
      texts.set(entry.key, `${entry.text} (${topic})`)
  }
}

/** Numbers each colliding group's labels in `order`, into `texts`, skipping any in use. */
function numberGroups(
  colliding: readonly (readonly LabelEntry[])[],
  texts: Map<string, string>,
  occupied: Set<string | undefined>,
): void {
  for (const group of colliding) {
    let n = 0
    for (const entry of [...group].sort(byOrder)) {
      const base = texts.get(entry.key) ?? entry.text
      n += 1
      while (occupied.has(`${base} · ${n}`)) n += 1
      occupied.add(`${base} · ${n}`)
      texts.set(entry.key, `${base} · ${n}`)
    }
  }
}

/**
 * Tells apart equal automatic labels in one view and sentiment. Pass the complete set,
 * collapsed and hidden entries included; the result depends on the set, not its order.
 * Manager labels stay verbatim and occupy their text. A colliding automatic label gains
 * its fixed topic only when the collision spans topics and the topic is new information,
 * then short numbers in `order`, skipping any label already in use.
 */
export function distinguishLabels(
  entries: readonly LabelEntry[],
): ReadonlyMap<string, GuestVoiceDisplayLabel> {
  const managers = entries.filter((e) => e.source === 'manager')
  const automatic = entries.filter((e) => e.source === 'automatic')
  const managerTexts = new Set(managers.map((e) => e.text))
  const managerTopics = managerTopicsByText(managers)
  const texts = new Map(automatic.map((e) => [e.key, e.text]))
  // The groups are found once, before any topic is added.
  for (const group of collidingGroups(automatic, texts, managerTexts))
    addTopics(group, managerTopics, texts)
  const colliding = collidingGroups(automatic, texts, managerTexts)
  const numbered = new Set(colliding.flat().map((e) => e.key))
  const occupied = new Set([
    ...managerTexts,
    ...automatic.filter((e) => !numbered.has(e.key)).map((e) => texts.get(e.key)),
  ])
  numberGroups(colliding, texts, occupied)
  return new Map(
    entries.map((e) => [
      e.key,
      {
        text: e.source === 'manager' ? e.text : (texts.get(e.key) ?? e.text),
        source: e.source,
      },
    ]),
  )
}

const TOPIC_LABELS: ReadonlySet<string> = new Set(Object.values(REVIEW_TOPIC_LABELS_V3))
const CAUSE_LITERALS: ReadonlySet<string> = new Set(
  Object.values(GUEST_VOICE_CAUSE_LABELS).flatMap((senses) =>
    senses ? [...senses.praise, ...senses.complaint] : [],
  ),
)
/** Names an issue can carry before a cause: a fixed topic or a tabled object. */
const ISSUE_NAMES: ReadonlySet<string> = new Set([
  ...TOPIC_LABELS,
  ...Object.values(GUEST_VOICE_OBJECT_LABELS).map(sentenceCase),
])
/** Every whole label: issue names, reasons, cause rows and the two fixed rows. */
const WHOLE_LABELS: ReadonlySet<string> = new Set([
  ...ISSUE_NAMES,
  ...Object.values(GUEST_VOICE_REASON_LABELS),
  ...[...CAUSE_LITERALS].map(sentenceCase),
  GUEST_VOICE_OTHER_DETAILS_LABEL,
  GUEST_VOICE_NEUTRAL_FEEDBACK_LABEL,
])

const NUMBER_SUFFIX = / · [1-9]\d*$/u
// The suffix distinguishes otherwise identical automatic labels. It is not a review count.
export function automaticIssueGroup(text: string) {
  const match = NUMBER_SUFFIX.exec(text)
  return match ? { label: text.slice(0, match.index), number: match[0].slice(3) } : null
}

const TOPIC_SUFFIX = / \(([^()]+)\)$/u
const CAUSE_SEPARATOR = ' — '

/**
 * Whether Guest Voice could have printed this text automatically: a fixed or tabled
 * label, `Name — cause`, with an optional topic and number. Manager names are not
 * automatic labels and are checked as such by the reader's contract.
 */
export function isApprovedAutomaticLabel(text: string): boolean {
  const numbered = text.replace(NUMBER_SUFFIX, '')
  const topic = TOPIC_SUFFIX.exec(numbered)
  if (topic !== null && !TOPIC_LABELS.has(topic[1] ?? '')) return false
  const base = topic === null ? numbered : numbered.slice(0, topic.index)
  if (WHOLE_LABELS.has(base)) return true
  const at = base.indexOf(CAUSE_SEPARATOR)
  return (
    at > 0 &&
    ISSUE_NAMES.has(base.slice(0, at)) &&
    CAUSE_LITERALS.has(base.slice(at + CAUSE_SEPARATOR.length))
  )
}
