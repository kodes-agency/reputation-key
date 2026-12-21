import { PEST_HARM, UNSETTLED, UNDONE } from './reply-pest-control-words'

/*
 * The one shape a praise reply may name the pest in, in English: "we're glad"
 * + who did the work + the work + the pest, or "the <pest> (in your <room>)
 * are gone", then at most two of a room, a time or "quickly", and the end of
 * the sentence. Anything more ("for good", "the ones we missed", "is on us")
 * leaves the pest to the older damaging-word check.
 */
const GLAD =
  "we(?:'re|\\sare)\\s(?:(?:so|really|very)\\s)?(?:glad|happy|pleased|thrilled)\\s(?:that\\s)?"
const REPLY_PESTS =
  '(?:bed\\sbugs?|bedbugs?|cockroach(?:es)?|roach(?:es)?|rats?|mice|mouse|rodents?|fleas?|ants|termites|wasps|spiders|pests)'
const REPLY_ROOMS =
  '(?:in|from)\\s(?:your|the)\\s(?:kitchen|attic|garage|basement|pantry|bathroom|bedroom|bedrooms|home|house|apartment|crawlspace|crawl\\sspace|yard|backyard|garden|walls|cabinets|laundry\\sroom|living\\sroom)'
const REPLY_WHO =
  '(?:we|he|she|our\\s(?:team|tech|technician|crew|treatment)|the\\s(?:team|treatment))'
const REPLY_WORK =
  '(?:cleared(?:\\sout)?|got\\srid\\sof|removed|eliminated|treated|took\\scare\\sof|trapped)'
const REPLY_TIME =
  '(?:in|within|after)\\s(?:just\\s)?(?:one|a|a\\ssingle|two|three|four)\\s(?:visits?|treatments?|days?|weeks?)'
const REPLY_SPEED = '(?:so\\s)?quickly|for\\syou'
export const PEST_REPLY_SHAPE = new RegExp(
  `^${GLAD}(?:${REPLY_WHO}\\s${REPLY_WORK}\\s(?:the|your)\\s${REPLY_PESTS}|the\\s${REPLY_PESTS}(?:\\s${REPLY_ROOMS})?\\s(?:are|is)\\sgone)(?:\\s(?:${REPLY_ROOMS}|${REPLY_TIME}|${REPLY_SPEED}))?(?:\\s(?:${REPLY_ROOMS}|${REPLY_TIME}|${REPLY_SPEED}))?[.!]$`,
  'u',
)

/*
 * The room, time and speed a reply adds must come from the review: "in one
 * visit" when the review says two, "in your kitchen" when it says the garage,
 * or "so quickly" when it says it took months, all state a fact the guest did
 * not give. The home itself ("in your home") adds nothing.
 */
const ROOM_SLOT = new RegExp(`${REPLY_ROOMS}`, 'gu')
const TIME_SLOT =
  /(?:in|within|after)\s(?:just\s)?(one|a|a\ssingle|two|three|four)\s(visit|treatment|day|week)s?/gu
const GENERIC_ROOM = /^(?:home|house|apartment)$/u
const ONE = ['one', '1', 'a', 'an', 'single'] as const
const SAME_COUNT: Readonly<Record<string, readonly string[]>> = {
  one: ONE,
  a: ONE,
  'a single': ONE,
  two: ['two', '2'],
  three: ['three', '3'],
  four: ['four', '4'],
}
const QUICK =
  /(?<![\p{L}])(?:quick\p{L}*|fast|same\sday|right\saway|promptly|immediately|next\sday|in\sno\stime|speedy)(?![\p{L}])/u
const SLOW =
  /(?<![\p{L}])(?:slow\p{L}*|months|forever|took\s(?:a\s)?(?:while|weeks|ages)|delay\p{L}*|late)(?![\p{L}])/u
const wordsOf = (text: string) => text.split(/[^\p{L}\p{N}]+/u)

/** Every room, count and speed in a shaped reply sentence appears in the review (lower case). */
export function shapeDetailsReported(part: string, review: string): boolean {
  const words = wordsOf(review)
  const said = (word: string) => words.includes(word) || words.includes(`${word}s`)
  const rooms = [...part.matchAll(ROOM_SLOT)].map((m) => m[0].split(' ').at(-1) ?? '')
  if (!rooms.every((room) => GENERIC_ROOM.test(room) || said(room))) return false
  for (const [, count = '', unit = ''] of part.matchAll(TIME_SLOT)) {
    const same = SAME_COUNT[count] ?? []
    const counted = words.some(
      (word, index) =>
        same.includes(word) &&
        [words[index + 1], words[index + 2]].some(
          (next) => next === unit || next === `${unit}s`,
        ),
    )
    if (!counted) return false
  }
  return !/quickly/u.test(part) || (QUICK.test(review) && !SLOW.test(review))
}

/*
 * The only other sentence such a reply may hold: thanks, for the words or the
 * review, about the team ("about our tech") or about one name the review gives
 * the person who did the work (see PEST_THANKS_NAME). Nothing open: "about our
 * safe spray" and "about the free retreatment" are not thanks.
 */
const THANKS = '(?:thank\\syou|thanks)(?:\\s(?:so|very)\\smuch)?'
const THANKS_FOR =
  '\\sfor\\s(?:the|your)\\s(?:(?:kind|lovely|great|wonderful|generous|thoughtful|warm|glowing|nice|positive)\\s)?(?:words|review|feedback|note|praise|comments)'
const THANKS_ABOUT =
  '\\sabout\\s(?:our|the)\\s(?:team|tech|technician|technicians|crew|staff|service|work|visit)'
export const PEST_THANKS_SHAPE = new RegExp(
  `^${THANKS}(?:${THANKS_FOR}(?:${THANKS_ABOUT})?)?[.!]$`,
  'u',
)
/** "Thank you for the kind words about Mike.": the name must be one the review gives. */
export const PEST_THANKS_NAME = new RegExp(
  `^${THANKS}${THANKS_FOR}\\sabout\\s(\\p{L}[\\p{L}'-]*)[.!]$`,
  'u',
)

/** A reply sentence as the shape reads it: lower case, straight apostrophes, single spaces. */
export function replyShapeText(sentence: string): string {
  return sentence
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’`´]/gu, "'")
    .replace(/\s+/gu, ' ')
    .trim()
}

/*
 * Review-only evidence. A reported hazard such as chewing, bait or transport
 * is ambiguous in isolation. Require the complete sequence, including who
 * caused it, the work praised and any result. Only the opening pest mention
 * can be excused. This supplies no evidence for naming a pest in a reply.
 */
const COUNT = '(?:one|two|three|four|five|six|seven|eight|nine|ten|[1-9][0-9]?)'
const WORKER_NAME =
  /(?<=(?:^| )(?:[Tt]ech(?:nician)?|[Mm](?:r|s|rs)\.|[Tt]hank(?: you|s) to) )\p{Lu}\p{Ll}+(?= (?:found|sealed|came|and|for) )/gu
const NOT_WORKER = /^(?:hardly|barely|almost|nearly|allegedly|only)$/u
const BLOCKED_NAMES = [...PEST_HARM, ...UNSETTLED, ...UNDONE, NOT_WORKER]
const TITLE = /^(?:mr|ms|mrs)\.$/iu
const END_MARK = /[.!]$/u
const VEHICLE_REPAIR_COST = /(?<= (?:car|truck|van)) [–—-] \$[\d,]+ repair$/u

function accountText(text: string): string {
  const marked = text.replace(WORKER_NAME, (name) =>
    BLOCKED_NAMES.some((word) => word.test(name.toLowerCase())) ? name : '[PERSON]',
  )
  return replyShapeText(marked).replace(END_MARK, '').replace(VEHICLE_REPAIR_COST, '')
}

// Keep optional descriptions local to the observation they qualify. E.g. a
// scatter when the kitchen light comes on is different from spread after work.
const SIGHTING =
  '(?:,? (?:like |when )?(?:you )?(?:flip|turn) on the (?:kitchen |bathroom )?light and (?:watch|see) them (?:run|scatter))?'
const REACTION =
  "(?:, which (?:is|was) (?:honestly )?the most (?:disgusting|awful|unpleasant) thing that's (?:ever )?happened to (?:me|us))?"
const PREPARATION =
  '(?:,? (?:and )?for (?:a|the) (?:clear |helpful )?(?:prep checklist|instructions)(?: that (?:actually )?made sense)?)?'
const REASSURANCE = '(?:,? and for not making (?:me|us) feel (?:judged|ashamed))?'
// A location on its own says nothing about who was responsible. Require the
// guest's own discovery or move, a compatible intervention and a clear outcome.
const ROOM = '(?:kitchen|bathroom|pantry|basement|garage|bedroom|apartment|house|condo)'
const DWELLING = '(?:apartment|house|condo)'
const MOVE_IN = '(?:(?:i|we) )?moved into (?:an? |our |my )(?:older |new )?' + DWELLING
const AT_MOVE =
  '(?:' +
  MOVE_IN +
  ' and the (?:cock)?roaches were|(?:our|my) new ' +
  DWELLING +
  ' had (?:cock)?roaches) (?:awful|unreal|terrible|everywhere)' +
  SIGHTING
const TREATMENT =
  '(?:' +
  COUNT +
  ' treatments?(?: with gel bait)?|(?:they|the tech|the technician) treated (?:the|our|my) ' +
  ROOM +
  '(?: once| twice| ' +
  COUNT +
  ' times)?)'
const NO_SIGHTINGS =
  " and (?:i|we) haven't seen (?:one|any|a single one) (?:since|in (?:a|" +
  COUNT +
  ') (?:weeks?|months?))'
const HOME_PEST_ACCOUNTS: readonly (readonly RegExp[])[] = [
  [
    /^(?:(?:the )?(?:mice|rats) got into (?:our|my) (?:garage|shed)(?: over the (?:summer|winter))? and chewed through the wiring (?:on|in) (?:our|my) (?:car|truck|van)|(?:i|we) (?:found|saw|spotted) (?:mice|rats) (?:behind|under) (?:our|my) (?:dishwasher|fridge|stove|sink))$/u,
    new RegExp(
      '^(?:the |our )?tech(?:nician)?(?: \\[person\\])? (?:found ' +
        COUNT +
        " entry points?(?: (?:i|we)'d never have (?:seen|noticed))?,? )?sealed (?:them|the entry points)(?: with steel wool(?: and foam)?)?,? and set traps$",
      'u',
    ),
    /^(?:(?:i|we) )?haven't seen (?:a (?:single )?dropping|any droppings) since(?: january| february| march| april| may| june| july| august| september| october| november| december)?$/u,
  ],
  [
    new RegExp(
      '^(?:' + AT_MOVE + '|' + MOVE_IN + ' with (?:cock)?roaches in the ' + ROOM + ')$',
      'u',
    ),
    new RegExp('^' + TREATMENT + NO_SIGHTINGS + '$', 'u'),
  ],
  [
    new RegExp(
      '^(?:(?:i|we) )?brought bed ?bugs (?:home|back) from a (?:hotel|motel)' +
        REACTION +
        '$',
      'u',
    ),
    new RegExp(
      '^(?:thank you|thanks)(?: to \\[person\\](?: and (?:his|her) partner)?)? for the heat treatment' +
        PREPARATION +
        REASSURANCE +
        '$',
      'u',
    ),
    new RegExp(
      '^' + COUNT + " (?:weeks?|months?) clean(?: and i'm sleeping again)?$",
      'u',
    ),
  ],
  [
    /^(?:(?:(?:mr|ms|mrs)\. )?\[person\]|(?:the|our) tech(?:nician)?) came out for (?:what turned out to be )?a family of (?:mice|rats) living behind (?:my|our) (?:dishwasher|fridge|stove)$/u,
    /^(?:he|she|they) (?:(?:was|were) patient with (?:my|our) (?:questions|endless questions),(?: showed (?:me|us) the droppings trail, | )and )?came back (?:once |twice )?(?:at no charge )?to check the traps$/u,
  ],
]
const SERVICE_PRAISE = [
  /^(?:(?:highly |definitely )?recommend|(?:great|excellent|old[- ]school) service|(?:i )?wish i'd called sooner)$/u,
  /^(?:the )?(?:office |front desk )?(?:staff|team|crew) (?:was|were) (?:friendly|great|helpful|excellent|amazing)(?: too)?$/u,
  /^(?:i|we) can (?:finally |now )?leave (?:a dish|dishes) in the sink(?: overnight)? without (?:panicking|worrying)$/u,
]

/** A title can be split from the worker's name by sentence numbering. */
export function priorPestWork(
  source: ReadonlyMap<number, string>,
  primary: readonly number[],
): number | undefined {
  const sentences = [...source.values()]
  const title = TITLE.test(sentences[0] ?? '') ? sentences.shift() : undefined
  const n = title ? 2 : 1
  if (primary[0] !== n + 1 || ![...source.keys()].every((key, i) => key === i + 1))
    return undefined
  if (title) sentences[0] = title + ' ' + (sentences[0] ?? '')
  const parts = sentences.map(accountText)
  const matches = HOME_PEST_ACCOUNTS.some(
    (account) =>
      account.every((pattern, i) => pattern.test(parts[i] ?? '')) &&
      parts
        .slice(account.length)
        .every((part) => SERVICE_PRAISE.some((pattern) => pattern.test(part))),
  )
  return matches ? n : undefined
}

/** Treatment around a child or pet can be hazardous even without a pest noun. */
const SPRAY = /\b(?:spray(?:s|ing|ed)?|fumigat(?:e|ed|ing)|fogged|fogging)\b/u
const VULNERABLE =
  /\b(?:child(?:ren)?|kids?|toddlers?|bab(?:y|ies)|infants?|newborns?|sons?|daughters?|pregnan\p{L}*|pets?|cats?|dogs?|pupp(?:y|ies)|kittens?|(?:\d+|one|two|three|four|five)[- ](?:years?|yrs?)[- ]old)\b/u
const PRODUCT_DESCRIPTOR = /\b(?:pet|child|kid)[- ](?:safe|friendly)\b/gu
export function possiblePestExposure(sentence: string): boolean {
  const text = replyShapeText(sentence)
  return SPRAY.test(text) && VULNERABLE.test(text.replace(PRODUCT_DESCRIPTOR, ''))
}

/** The digest of the reply shapes, for the lint profile. */
export const PEST_REPLY_RULES = {
  exposure: [String(SPRAY), String(VULNERABLE), String(PRODUCT_DESCRIPTOR)],
  priorWork: {
    accounts: HOME_PEST_ACCOUNTS.map((account) => account.map(String)),
    praise: SERVICE_PRAISE.map(String),
    worker: [String(WORKER_NAME), String(NOT_WORKER), 'exclude-harm-unsettled-undone'],
    title: String(TITLE),
    end: String(END_MARK),
    vehicleRepair: String(VEHICLE_REPAIR_COST),
    rule: 'review-only;clear-complete-praise;work-first-primary;ordered-full-sentences;first-pest-only',
  },
  replyShape: String(PEST_REPLY_SHAPE),
  thanksShape: String(PEST_THANKS_SHAPE),
  thanksName: String(PEST_THANKS_NAME),
  replyText: 'nfkc;lower;straight-apostrophe;single-space;trim',
  details: [
    String(TIME_SLOT),
    String(GENERIC_ROOM),
    JSON.stringify(SAME_COUNT),
    String(QUICK),
    String(SLOW),
  ],
} as const
