import {
  SUCCESS,
  UNSETTLED,
  UNDONE,
  FOR_TIME,
  TIME_UNIT,
  FOR_TIME_WINDOW,
  TO_WORK,
  BARE_DENIAL,
  BARE_DENIAL_WORDS,
  BARE_DENIAL_NOT,
  INFESTED,
  INFESTED_STATE,
  CUSTOMER,
  CUSTOMER_NEXT,
  DUE_NEXT,
  EVERY_AMOUNT,
  EXPECTING_NEXT,
  HEARD,
  HOME,
  KILL,
  KILL_OBJECT,
  KILL_SKIP,
  LEFT_DEAD,
  LEFT_DEAD_WINDOW,
  MORE,
  NOW,
  NOW_WINDOW,
  OWNED_SERVICE,
  PEST_HARM,
  PEST_FAMILIES,
  BUGS,
  PLAIN,
  PRESENT,
  PRESENT_CREW,
  PRESENT_PLACE,
  PRESENT_WINDOW,
  PRESENT_WITH,
  SCRATCH,
  SCRATCH_NEXT,
  SCRATCH_SOUND_NEXT,
  SKILL,
  SKILL_JOB,
  SKILL_OWNER,
  TREATING,
} from '#/shared/reply/reply-pest-control-words'
import { PEST_REPLY_RULES } from '#/shared/reply/reply-pest-control-shape'
import { normalizeGooglePrimaryCategory } from '#/shared/domain/google-primary-category'

/*
 * A pest-control business removes pests, so a pest in its reviews is usually
 * the work, not a safety report. This module decides, failing closed, when a
 * pest may count as the work. Everything here reads lower-case words from the
 * scenario cue tokenizer.
 *
 * No review sentence may name harm, a pest brought, carried or come with the
 * visit, someone present for the work, or anything of the guest's beyond the
 * home ("my nephew", "our daycare"). A pest sentence must name the work, every
 * other word plain service, home, time or praise wording or the worker's name.
 * A reply may name the pest only when every review sentence is plain and one
 * reports it gone, with nothing that undoes it (pestSentenceIsSuccess).
 */

/** Google primary categories (display names, case-folded) of a business that removes pests. */
const PEST_CONTROL_CATEGORIES: ReadonlySet<string> = new Set([
  'pest control service',
  'termite control service',
  'bed bug control service',
  'mosquito control service',
])

/**
 * Whether the property's Google primary category says it removes pests. An
 * exact match only: any other, unusable or missing category keeps every pest
 * a safety report.
 */
export function isPestControlCategory(category: string | null): boolean {
  const normalized = normalizeGooglePrimaryCategory(category)
  return normalized !== null && PEST_CONTROL_CATEGORIES.has(normalized.toLowerCase())
}

/** A pest noun, as the cue patterns read it. */
const PEST_TOKENS: readonly RegExp[] = [
  /^(?:bed|bugs?|bedbugs?|cockroach(?:es)?|roach(?:es)?|rats?|mice|mouse|rodents?|fleas?|pests?)$/u,
  /^(?:ants?|termites?|wasps?|hornets?|spiders?|silverfish|mosquito(?:es)?|critters?|droppings)$/u,
  /^(?:chinches?|cucarachas?|ratas?|rat[oó]n|ratones|roedor(?:es)?|pulgas?|plagas?)$/u,
  /^(?:хлебарк\p{L}*|дървениц\p{L}*|плъх\p{L}*|мишк\p{L}*|гризач\p{L}*|бълх\p{L}*|вредител\p{L}*)$/u,
]

/** Work done on a pest, or the pest coming back after it: verbs, not agent nouns. */
const PEST_WORK: readonly RegExp[] = [
  /^(?:gone|clear|clears|cleared|clearing|removed|remove|removing|rid|eliminated|eliminate|eliminating|exterminated|exterminate|treat|treats|treated|treating|treatments?|spray|sprays|sprayed|spraying|trap|trapped|trapping|kill|kills|killed|killing|stopped|fixed|sealed|solved|handled|wiped|care|history)$/u,
  /^(?:back|again|returned|returning|still)$/u,
  /^(?:elimin(?:aron|ó|ar|ado|amos)|sac(?:aron|ó|ar|amos)|quit(?:aron|ó|ar|amos)|desaparec(?:ieron|ió)|fumig(?:aron|ó|ar|ación)|trat(?:aron|ó|amiento|amientos)|extermin(?:aron|ó)|control(?:aron|ó)|atrap(?:aron|ó)|volvi(?:eron|ó)|regres(?:aron|ó))$/u,
  /^(?:премахн(?:аха|а|ахме)|изчезн(?:аха|а)|обработ(?:иха|и|ка|ката)|третира(?:ха)?|хван(?:аха|а)|унищож(?:иха|и)|пръска(?:ха|не|нето)?|изгон(?:иха|и)|върна(?:ха)?|пак|отново)$/u,
]

/** Words that say the business brought the pest in or spread it. */
const PEST_BROUGHT_WORDS: readonly RegExp[] = [
  /^(?:brought|bring|brings|bringing|spread|spreads|spreading|carried|carry|carries|carrying|introduced|introduce|transferred|transfer|caused|cause|causing)$/u,
  /^(?:traj\p{L}*|propag\p{L}*|contagi\p{L}*|peg(?:ó|aron)|culpa|tras|dej\p{L}*|infest(?:ó|aron|aran|ara)|донес\p{L}*|разнес\p{L}*|пренес\p{L}*|остав\p{L}*|откакто|заради|зарази\p{L}*)$/u,
]
/** These bring a pest in only with the pest close after ("left me with roaches") or "them", "more" or "some" right after. */
const BROUGHT_NEAR =
  /^(?:left|leave|leaves|leaving|gave|give|gives|given|giving|dropped|drop|dropping|planted|plant|pushed|push|pushing|drove|drive|driving|tracked|track|tracking|scattered|scatter)$/u
const BROUGHT_OBJECT = /^(?:them|more|some|behind)$/u
const BROUGHT_OBJECT_WINDOW = 2
const BROUGHT_PEST_WINDOW = 5
/** Two-word causes: "came with their equipment", "thanks to", "because of", "due to". */
const BROUGHT_PAIRS: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:came|come|comes|coming)$/u, /^with$/u],
  [/^thanks$/u, /^to$/u],
  [/^because$/u, /^of$/u],
  [/^due$/u, /^to$/u],
]
/** "Came back with the tech", "came in with the crew". */
const CAME = /^(?:came|come|comes|coming)$/u
const CAME_WAY = /^(?:back|in|along|over|out|through|home)$/u
/** "They were left inside the walls": dead pests left behind. */
const LEFT_BEHIND = /^(?:were|was|got|been|being|are|is)$/u

/** Who can carry a pest in: "the tech had fleas", "back with their crew". */
const PERSON_CARRIER =
  /^(?:techs?|technicians?|crews?|exterminators?|guys?|workers?|teams?|employees?|t[eé]cnicos?|trabajador\p{L}*|техник\p{L}*|екип\p{L}*|работни\p{L}*)$/u
/** What can carry a pest in: "in their products", "on their van". */
const THING_CARRIER =
  /^(?:trucks?|vans?|equipment|products?|bags?|hoses?|sprayers?|boots|shoes|clothes|clothing|uniforms?|camionetas?|productos?|camion\p{L}*|бус\p{L}*|камион\p{L}*|оборудван\p{L}*)$/u
/** "The tech had fleas": having, then the pest within a few words. */
const CARRIER_HAD =
  /^(?:had|has|have|carried|carrying|carries|tenía|tenían|traía|traían|имаше|носеше)$/u
const CARRIER_HAD_WINDOW = 3
/** "Were in their products", "volvieron con el técnico": a pest on what came on the visit. */
const ON_CARRIER =
  /^(?:on|in|from|off|of|over|onto|inside|en|de|del|sobre|от|в|във|по|на)$/u
const WITH_PERSON = /^(?:with|con|с|със)$/u
const CARRIER_DETERMINER =
  /^(?:the|their|his|her|its|a|an|that|el|la|los|las|su|sus|un|una)$/u
/** How far before that link the pest may sit ("the roaches were in their products"). */
const CARRIER_WINDOW = 4
/** "Crawling on the tech", "fleas all over him", "right on us": on a person. */
const ON_PERSON = /^(?:on|over|onto|sobre|по)$/u
const ON_PERSON_OBJECT = /^(?:him|us|me|you|everyone|everybody|нас|мен)$/u
/** "A couple drop out of the tech's bag", "the van was crawling with them". */
const CARRIED_COUNT = /^(?:few|couple)$/u
const CRAWLING = /^(?:crawling|full|covered|swarming|teeming|loaded)$/u
const CRAWLING_WINDOW = 3

/** "From the technician": the visit is where the pest came from. */
const PEST_FROM = /^(?:from|off|от)$/u
/** "After their visit", "once the technician treated": unless the pest was there before. */
const PEST_AFTER =
  /^(?:after|since|following|during|once|when|whenever|después|desde|durante|cuando|след|когато)$/u
/** The same, read across the whole review: a pest named, then one of these, then the visit. */
const PEST_AFTER_BAR =
  /^(?:after|since|following|once|when|whenever|from|off|después|desde|cuando|след|когато|от)$/u
/** "The same day the tech came", "the week they came": a time that is the visit's. */
const VISIT_TIME = /^(?:day|week|night|morning|afternoon|time|moment)$/u
const VISIT_TIME_BEFORE = /^(?:the|that|same)$/u
/** Who else a pest can come from: "got bed bugs from them", "from this company". */
const FROM_SOURCE = /^(?:them|him|her|you|company|business|office)$/u
/** Joins two things that happened: "we had roaches and after their visit ...". */
const JOINS = /^(?:and|then|so|or|y|e|o|и|или)$/u
/** "We got roaches", "found them", "saw one": the pest turns up. */
const TURNS_UP =
  /^(?:got|get|gets|getting|gotten|found|find|finding|saw|seen|see|seeing|noticed|spotted|started|began|begun|appeared|showed|popped|encontr\p{L}*|vi|vimos|aparec\p{L}*|видях\p{L}*|намер\p{L}*|появи\p{L}*)$/u
const TURNS_UP_WINDOW = 3
const PEST_SOURCE =
  /^(?:visits?|visited|treatments?|treated|services?|serviced|spray\p{L}*|fumigat\p{L}*|applications?|inspections?|techs?|technicians?|crews?|trucks?|vans?|equipment|teams?|guys?|workers?|exterminators?|company|they|he|she|came|visitas?|tratamientos?|t[eé]cnicos?|fumigaci[oó]n|servicios?|посещени\p{L}*|обработ\p{L}*|третиран\p{L}*|техник\p{L}*|пръскан\p{L}*)$/u
/** How far after "after" or "from" the visit may sit ("after their very first treatment"). */
const PEST_SOURCE_WINDOW = 4
/** The pest was there before the visit: "back after the treatment", "gone after". */
const PEST_THERE_BEFORE =
  /^(?:back|again|returned|returning|still|anymore|stopped|gone|history|disappeared|vanished|volvi(?:eron|ó)|regres(?:aron|ó)|todav[ií]a|a[uú]n|desaparec(?:ieron|ió)|върна(?:ха)?|пак|отново|още|изчезн(?:аха|а))$/u
/** "No roaches since", "never saw a mouse after": a denial just before the pest. */
const DENIED_PEST_WINDOW = 3
/** Words that stand for a pest already named: "found them", "never saw any". */
const PEST_PRONOUN = /^(?:them|any|some|one|ones|those|more)$/u
const UNTIL = /^(?:until|till|til|hasta|докато)$/u
/** "Before", "antes": a denial of the time before, when a pest is named. */
const BEFORE = /^(?:before|prior|antes|преди)$/u
const NEGATION =
  /^(?:no|not|never|nothing|none|\p{L}+n't|nunca|jamás|ni|не|никога|нито|нямахме|нямаше)$/u

/** "My", "our": what follows must be the home or the pest ("my nephew" is not). */
const POSSESSIVE =
  /^(?:my|our|his|her|mi|mis|nuestr[oa]s?|мо(?:я|ят|ята|ите)|наш(?:ия|ият|ата|ите))$/u
/** Plain adjectives a possessive may carry before the home: "our old house", "my new number". */
const PLAIN_ADJECTIVE =
  /^(?:old|new|big|small|whole|entire|own|first|second|third|last|next|current|previous|former|usual|regular)$/u
/** Bulgarian possessive clitics follow the noun ("кухнята ни", "внукът ми"). */
const CLITIC = /^(?:ми|ни|му)$/u
/** "2 year old", "two-year-old", "de 2 años", "на 2 години": a child's age. */
const AGE_NUMBER =
  /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/u
const AGE = /^(?:years?|yrs?|months?|weeks?|año|años|годин\p{L}*)$/u
/** English ages need "old" after the unit: "two weeks" is a time. */
const ENGLISH_AGE = /^(?:years?|yrs?|months?|weeks?)$/u
const OLD = /^(?:old|olds)$/u
/** "3yo", "18mo", "3yr old", "3 y/o", "18 mo": a short age needs no "old". */
const SHORT_AGE = /^\d+(?:yo|y|yr|yrs|mo|mos|m|wk|wks|mth|mths)$/u
const SHORT_UNIT = /^(?:yo|y|mo|mos|yr|yrs|wk|wks|mth|mths)$/u
/** "Una de 8 meses", "бебе на 8 месеца": months are an age after "de" or "на". */
const MONTHS_AGE = /^(?:mes|meses|месец\p{L}*)$/u
const MONTHS_AGE_BEFORE = /^(?:de|на)$/u

/** Two words that name harm together: "passed out", "high chair", "little one". */
const HARM_PAIRS: readonly (readonly [RegExp, RegExp])[] = [
  [/^passed$/u, /^(?:out|away)$/u],
  [/^high$/u, /^chairs?$/u],
  [/^written$/u, /^up$/u],
  [/^little$/u, /^ones?$/u],
  [/^red$/u, /^(?:marks|spots|dots|bumps)$/u],
]
/** What may follow "my" or "our": the home, a pest or a service word ("my job" is not). */
function owned(word: string): boolean {
  const plain = bare(word)
  return HOME.has(plain) || isPest(plain) || OWNED_SERVICE.has(plain)
}

const any = (patterns: readonly RegExp[], word: string) =>
  patterns.some((pattern) => pattern.test(word))
const isPest = (word: string) => any(PEST_TOKENS, word)
const pestOrPronoun = (word: string) => isPest(word) || PEST_PRONOUN.test(word)

/** A word without a possessive ending ("kid's"). */
const bare = (token: string) => token.replace(/'s$/u, '')

/** A harm word, or two words that name harm together; "a bit" is an amount, not a bite. */
function harmAt(tokens: readonly string[], index: number): boolean {
  const word = bare(tokens[index] ?? '')
  const next = tokens[index + 1] ?? ''
  if (word === 'bit') return tokens[index - 1] !== 'a'
  if (word === 'expecting') return EXPECTING_NEXT.test(next)
  if (word === 'due') return DUE_NEXT.test(next)
  if (SCRATCH.test(word)) return !scratchSound(tokens, index)
  if (CUSTOMER.test(word)) return !CUSTOMER_NEXT.test(next)
  if (KILL.test(word)) return killsOther(tokens, index)
  if (HARM_PAIRS.some(([first, second]) => first.test(word) && second.test(next)))
    return true
  return any(PEST_HARM, word)
}

/** Scratching heard in the home, not a person scratching. */
function scratchSound(tokens: readonly string[], index: number): boolean {
  const next = tokens[index + 1] ?? ''
  if (SCRATCH_NEXT.test(next)) return true
  if (HEARD.test(tokens[index - 1] ?? '') || HEARD.test(tokens[index - 2] ?? ''))
    return true
  return tokens[index - 1] === 'the' && SCRATCH_SOUND_NEXT.test(next)
}

/** "It killed Smokey", "killed our plants": the kill names something besides a pest. */
function killsOther(tokens: readonly string[], index: number): boolean {
  let at = index + 1
  while (KILL_SKIP.test(tokens[at] ?? '')) at += 1
  const object = bare(tokens[at] ?? '')
  return object !== '' && !isPest(object) && !KILL_OBJECT.test(object)
}

/** "My nephew", "our daycare", "внукът ми", "two year old": the guest's own, beyond the home. */
function beyondHomeAt(tokens: readonly string[], index: number): boolean {
  const token = tokens[index] ?? ''
  const next = tokens[index + 1] ?? ''
  if (POSSESSIVE.test(token)) {
    const noun = PLAIN_ADJECTIVE.test(next) ? (tokens[index + 2] ?? '') : next
    if (skillAt(tokens, index)) return false
    return noun !== '' && !owned(noun)
  }
  if (CLITIC.test(token)) {
    const before = tokens[index - 1]
    return before === undefined || !owned(before)
  }
  if (SHORT_AGE.test(token)) return true
  if (!AGE_NUMBER.test(token)) return false
  if (SHORT_UNIT.test(next)) return true
  if (MONTHS_AGE.test(next)) return MONTHS_AGE_BEFORE.test(tokens[index - 1] ?? '')
  if (!AGE.test(next)) return false
  return !ENGLISH_AGE.test(next) || OLD.test(tokens[index + 2] ?? '')
}

/** "Great at his job", "the best at their work". */
function skillAt(tokens: readonly string[], index: number): boolean {
  return (
    SKILL_OWNER.test(tokens[index] ?? '') &&
    SKILL_JOB.test(tokens[index + 1] ?? '') &&
    tokens[index - 1] === 'at' &&
    SKILL.test(tokens[index - 2] ?? '')
  )
}

/** A word that says the business brought the pest in, anywhere in the review. */
function broughtAt(tokens: readonly string[], index: number): boolean {
  const token = tokens[index] ?? ''
  const next = tokens[index + 1] ?? ''
  if (any(PEST_BROUGHT_WORDS, token)) return true
  // "Their crew infested our home", not "our house was infested".
  if (INFESTED.test(token)) return !INFESTED_STATE.test(tokens[index - 1] ?? '')
  if (BROUGHT_PAIRS.some(([first, second]) => first.test(token) && second.test(next)))
    return true
  if (
    CAME.test(token) &&
    CAME_WAY.test(next) &&
    WITH_PERSON.test(tokens[index + 2] ?? '')
  )
    return true
  if (LEFT_BEHIND.test(token) && next === 'left') return true
  if (!BROUGHT_NEAR.test(token)) return false
  const after = tokens.slice(index + 1)
  return (
    after.slice(0, BROUGHT_OBJECT_WINDOW).some((word) => BROUGHT_OBJECT.test(word)) ||
    after.slice(0, BROUGHT_PEST_WINDOW).some(isPest)
  )
}

/** A pest, a word standing for one, or "a few" or "a couple" of them. */
const carriedThing = (word: string) =>
  isPest(word) || PEST_PRONOUN.test(word) || CARRIED_COUNT.test(word)

function carrierMentionsPests(tokens: readonly string[], index: number, next: string) {
  const token = bare(tokens[index] ?? '')
  if (!(PERSON_CARRIER.test(token) || THING_CARRIER.test(token))) return false
  if (
    (CARRIER_HAD.test(next) || CRAWLING.test(next)) &&
    tokens.slice(index + 2, index + 2 + CARRIER_HAD_WINDOW).some(carriedThing)
  )
    return true
  return tokens
    .slice(index + 1, index + 1 + CRAWLING_WINDOW)
    .some((word) => CRAWLING.test(word))
}

/**
 * The visit carried the pest: "the tech had fleas", "the roaches were in their
 * products", "volvieron con el técnico", "crawling on the tech", "on him", "the
 * van was crawling with them". "One of the techs" counts a person, not a pest.
 */
function carriedAt(tokens: readonly string[], index: number): boolean {
  const token = bare(tokens[index] ?? '')
  const next = tokens[index + 1] ?? ''
  if (carrierMentionsPests(tokens, index, next)) return true
  const at = CARRIER_DETERMINER.test(next) ? index + 2 : index + 1
  const carrier = bare(tokens[at] ?? '')
  const person = PERSON_CARRIER.test(carrier)
  if (
    ON_PERSON.test(token) &&
    (person || ON_PERSON_OBJECT.test(next) || (next === 'her' && at === tokens.length))
  )
    return true
  const link =
    (person && WITH_PERSON.test(token)) ||
    ((person || THING_CARRIER.test(carrier)) && ON_CARRIER.test(token))
  if (!link) return false
  // "One of the techs", "a couple of their guys": a count of people.
  const partitive = token === 'of' && carriedThing(tokens[index - 1] ?? '')
  return tokens
    .slice(Math.max(0, index - CARRIER_WINDOW), index)
    .some((word) => isPest(word) || word === 'them' || (!partitive && carriedThing(word)))
}

/** "We never had bed bugs until their crew came", "never saw any before his visit". */
function untilDenied(tokens: readonly string[]): boolean {
  if (!tokens.some((token) => NEGATION.test(token))) return false
  return tokens.some(
    (token) => UNTIL.test(token) || (BEFORE.test(token) && tokens.some(pestOrPronoun)),
  )
}

/** A denial sits just before `index`: "no roaches", "never saw a mouse". */
const deniedAt = (tokens: readonly string[], index: number) =>
  tokens
    .slice(Math.max(0, index - DENIED_PEST_WINDOW), index)
    .some((word) => NEGATION.test(word))

/**
 * The pest was there before the visit: it came back or is gone, or every pest
 * the sentence names is denied ("no roaches since"). One denied mention does
 * not cover another: "we never had roaches, but after their visit I found
 * roaches".
 */
function thereBefore(tokens: readonly string[]): boolean {
  if (tokens.some((token) => PEST_THERE_BEFORE.test(token))) return true
  const pests = tokens.flatMap((token, index) => (isPest(token) ? [index] : []))
  return pests.length > 0 && pests.every((index) => deniedAt(tokens, index))
}

/** The visit follows `index` within a few words: "after their very first treatment". */
function sourceAfter(tokens: readonly string[], index: number): boolean {
  const from = PEST_FROM.test(tokens[index] ?? '')
  return tokens
    .slice(index + 1, index + 1 + PEST_SOURCE_WINDOW)
    .some((word) => PEST_SOURCE.test(word) || (from && FROM_SOURCE.test(word)))
}

/** A word that links what came before to the visit: "after", "when", "the same day". */
function visitLinkAt(tokens: readonly string[], index: number): boolean {
  const token = tokens[index] ?? ''
  const linked =
    PEST_AFTER_BAR.test(token) ||
    (VISIT_TIME.test(token) && VISIT_TIME_BEFORE.test(tokens[index - 1] ?? ''))
  return linked && sourceAfter(tokens, index)
}

/**
 * A pest named, then straight on to the visit: "we got roaches after their
 * visit", "showed up the same day the tech came", "got bed bugs from them".
 * Not when the pest is denied, or it is back or gone in between ("the roaches
 * were back after the treatment"), or "and" starts something else.
 */
function pestThenVisit(tokens: readonly string[], link: number): boolean {
  for (let at = link - 1; at >= 0; at -= 1) {
    const word = tokens[at] ?? ''
    if (JOINS.test(word) || PEST_THERE_BEFORE.test(word)) return false
    if (!pestOrPronoun(word)) continue
    const before = tokens.slice(Math.max(0, at - TURNS_UP_WINDOW), at)
    return !deniedAt(tokens, at) && !before.some((w) => PEST_THERE_BEFORE.test(w))
  }
  return false
}

/** The visit, then a pest turning up: "after their visit I found roaches". */
function visitThenPest(tokens: readonly string[], link: number): boolean {
  return tokens.some((word, at) => {
    if (at <= link || !pestOrPronoun(word) || deniedAt(tokens, at)) return false
    const before = tokens.slice(Math.max(link + 1, at - TURNS_UP_WINDOW), at)
    const after = tokens.slice(at + 1, at + 1 + TURNS_UP_WINDOW)
    return (
      before.some((w) => TURNS_UP.test(w)) &&
      !after.some((w) => PEST_THERE_BEFORE.test(w))
    )
  })
}

/** The pest came with the visit, before or after the link (see pestThenVisit). */
function cameWithTheVisit(tokens: readonly string[]): boolean {
  return tokens.some(
    (_, index) =>
      visitLinkAt(tokens, index) &&
      (pestThenVisit(tokens, index) || visitThenPest(tokens, index)),
  )
}

/** Someone in the house while it was treated: "we were all home", "with us in the house". */
function presentAt(tokens: readonly string[], index: number): boolean {
  const token = tokens[index] ?? ''
  const subject = bare(tokens[index - 1] ?? '')
  const withPerson = WITH_PERSON.test(token) && PRESENT_WITH.test(tokens[index + 1] ?? '')
  const present =
    PRESENT.test(token) && !PRESENT_CREW.test(subject) && !pestOrPronoun(subject)
  if (!withPerson && !present) return false
  return tokens
    .slice(index + 1, index + 1 + PRESENT_WINDOW)
    .some((word) => PRESENT_PLACE.test(word))
}

/** "Now the roaches are in the bedrooms", "now we have roaches upstairs". */
function spreadAt(tokens: readonly string[], index: number): boolean {
  if (!NOW.test(tokens[index] ?? '')) return false
  const span = tokens.slice(index + 1, index + 1 + NOW_WINDOW)
  const pest = span.findIndex(isPest)
  if (pest < 0 || span.slice(0, pest).some((word) => NEGATION.test(word))) return false
  return !tokens
    .slice(index + 2 + pest, index + 2 + pest + NOW_WINDOW)
    .some((word) => PEST_THERE_BEFORE.test(word) || SUCCESS.test(word))
}

/** "They killed the mice and we found them all over the kitchen". */
function leftDeadAt(tokens: readonly string[], index: number): boolean {
  if (!KILL.test(tokens[index] ?? '')) return false
  return tokens.some(
    (word, at) =>
      at > index + 1 &&
      LEFT_DEAD.test(word) &&
      tokens
        .slice(Math.max(index + 1, at - LEFT_DEAD_WINDOW), at + 1 + LEFT_DEAD_WINDOW)
        .some((other, near) => near !== at && pestOrPronoun(other)),
  )
}

/** Harm in these words (see PEST_HARM, HARM_PAIRS and the word checks in harmAt). */
export function pestHarmIn(tokens: readonly string[]): boolean {
  return tokens.some((_, index) => harmAt(tokens, index))
}

/**
 * One sentence of the review bars every pest in it from counting as the work:
 * harm, a pest brought in, carried, spread or left dead, a pest that came with
 * the visit, someone present while it was treated, the guest's own beyond the
 * home, or a denial that only covers the time before ("we never had roaches
 * until ...").
 */
export function pestBarIn(tokens: readonly string[]): boolean {
  const treating = tokens.some((token) => TREATING.test(token))
  return (
    pestHarmIn(tokens) ||
    untilDenied(tokens) ||
    cameWithTheVisit(tokens) ||
    tokens.some(
      (_, index) =>
        broughtAt(tokens, index) ||
        carriedAt(tokens, index) ||
        beyondHomeAt(tokens, index) ||
        spreadAt(tokens, index) ||
        leftDeadAt(tokens, index) ||
        (treating && presentAt(tokens, index)),
    )
  )
}

/** "After their visit", "once the technician" or "from the technician", unless the pest was there before. */
function fromTheVisit(tokens: readonly string[]): boolean {
  const before = thereBefore(tokens)
  return tokens.some(
    (token, index) =>
      (PEST_FROM.test(token) || (!before && PEST_AFTER.test(token))) &&
      sourceAfter(tokens, index),
  )
}

/** A role right before a name: "our tech Carlos". */
const NAME_ROLE =
  /^(?:techs?|technicians?|exterminators?|guys?|specialists?|rep|manager|owner|t[eé]cnico|техник\p{L}*)$/u
/** What a name may do: the work, or the visit ("Mike cleared them", "Kevin found where"). */
const NAME_AGENT =
  /^(?:did|does|found|showed|explained|answered|arrived|took|knew|knows|worked|got|sealed|set|walked)$/u
/** "Sarah was friendly", "Mike is the best": praise, not where someone was. */
const NAME_PRAISE =
  /^(?:great|amazing|awesome|fantastic|wonderful|excellent|outstanding|friendly|nice|kind|polite|professional|thorough|careful|quick|efficient|prompt|punctual|helpful|knowledgeable|responsive|reliable|honest|courteous|respectful|patient|good|fast|informative|personable|pleasant|best)$/u
const NAME_INTENSIFIER =
  /^(?:so|very|really|super|extremely|always|incredibly|truly|absolutely|the)$/u
const NAME_BE = /^(?:was|is)$/u
const NAME_TOKEN = /[\p{L}\p{N}']+|,/gu
const CAPITALISED = /^\p{Lu}\p{Ll}/u

/** "Mike cleared", "Kevin found", "Sarah was (so) friendly": what may follow a name. */
function nameActsAt(found: readonly string[], index: number): boolean {
  const after = (found[index + 1] ?? '').toLowerCase()
  if (NAME_AGENT.test(after) || any(PEST_WORK.slice(0, 1), after)) return true
  if (!NAME_BE.test(after)) return false
  const third = (found[index + 2] ?? '').toLowerCase()
  const praise = NAME_INTENSIFIER.test(third)
    ? (found[index + 3] ?? '').toLowerCase()
    : third
  return NAME_PRAISE.test(praise)
}

/** "Imani, the tech who...": a name set off by a comma and its role. */
function nameAppositiveAt(found: readonly string[], index: number): boolean {
  if (found[index + 1] !== ',') return false
  const after = (found[index + 2] ?? '').toLowerCase()
  const role =
    CARRIER_DETERMINER.test(after) || after === 'our'
      ? (found[index + 3] ?? '').toLowerCase()
      : after
  return NAME_ROLE.test(role)
}

/**
 * The names of whoever did the work, lower case: a capitalised word after a
 * role ("our tech Carlos"), set off by its role ("Imani, the tech"), before the
 * work ("Mike cleared them", "Kevin found where") or praised ("Sarah was
 * friendly"). A child, a pet or a poison in any other place ("Junior was home",
 * "Smokey was in the room") is not a name. Harm words are still read by
 * pestBarIn.
 */
export function namesIn(sentence: string): ReadonlySet<string> {
  const found = [
    ...sentence
      .normalize('NFKC')
      .replace(/[‘’`´]/gu, "'")
      .matchAll(NAME_TOKEN),
  ].map((match) => match[0])
  const names = new Set<string>()
  found.forEach((word, index) => {
    if (!CAPITALISED.test(word)) return
    const before = (found[index - 1] ?? '').toLowerCase()
    if (
      NAME_ROLE.test(before) ||
      nameAppositiveAt(found, index) ||
      nameActsAt(found, index)
    )
      names.add(bare(word.toLowerCase().replace(/^'+|'+$/gu, '')))
  })
  return names
}

/** A word a pest sentence may hold: plain, the home, a pest, the work, a number or a name. */
function plainAt(
  tokens: readonly string[],
  index: number,
  names: ReadonlySet<string>,
): boolean {
  const word = bare(tokens[index] ?? '')
  if (word === 'more') return MORE.test(tokens[index - 1] ?? '')
  if (word === 'every') return EVERY_AMOUNT.test(tokens[index + 1] ?? '')
  if (PLAIN.has(word) || HOME.has(word) || isPest(word) || names.has(word)) return true
  return any(PEST_WORK, word) || /^\d+$/u.test(word)
}

/** Every word is plain or a name (see plainAt), and nothing bars pest work. */
export function pestSentenceIsPlain(
  tokens: readonly string[],
  names: ReadonlySet<string> = new Set(),
): boolean {
  return tokens.every((_, index) => plainAt(tokens, index, names)) && !pestBarIn(tokens)
}

/**
 * A pest sentence that is the work: it names the work, holds only plain words
 * and names, and neither harm, a pest brought in or carried, the guest's own
 * beyond the home, nor a pest that came with the visit.
 */
export function pestSentenceIsWork(
  tokens: readonly string[],
  names: ReadonlySet<string> = new Set(),
): boolean {
  return (
    tokens.some((token) => any(PEST_WORK, token)) &&
    pestSentenceIsPlain(tokens, names) &&
    !fromTheVisit(tokens)
  )
}

/** The work held only for a while, or was wanted: "gone for a week", "to get rid of". */
function unsettledAt(tokens: readonly string[], index: number): boolean {
  const token = tokens[index] ?? ''
  if (any(UNSETTLED, token)) return true
  const next = tokens[index + 1] ?? ''
  if (token === 'to' && (TO_WORK.test(next) || any(PEST_WORK, next))) return true
  return (
    FOR_TIME.test(token) &&
    tokens.slice(index + 1, index + 1 + FOR_TIME_WINDOW).some((w) => TIME_UNIT.test(w))
  )
}

/**
 * A pest sentence that reports one pest gone for good: the work (see
 * pestSentenceIsWork), a word that ends the pest, exactly one pest family, and
 * no denial, wish, report or time limit. "They got rid of the roaches but the
 * bed bugs are a problem" names two; the caller also refuses "but".
 */
export function pestSentenceIsSuccess(
  tokens: readonly string[],
  names: ReadonlySet<string> = new Set(),
): boolean {
  return (
    pestSentenceIsWork(tokens, names) &&
    tokens.some((token) => SUCCESS.test(token)) &&
    !tokens.some((_, index) => unsettledAt(tokens, index)) &&
    pestFamiliesIn(tokens).size === 1
  )
}

/** No sentence of the review says the pest came back, was seen again or did not last. */
export function pestReviewSettles(sentences: readonly (readonly string[])[]): boolean {
  return !sentences.some(
    (tokens) => tokens.some((token) => any(UNDONE, token)) || bareDenial(tokens),
  )
}

const bareDenial = (tokens: readonly string[]) =>
  BARE_DENIAL.test(tokens[0] ?? '') &&
  tokens.length <= BARE_DENIAL_WORDS &&
  !BARE_DENIAL_NOT.test(tokens[1] ?? '')

/** The pest families these words name: "bed bugs", "roaches", "ant". */
export function pestFamiliesIn(tokens: readonly string[]): ReadonlySet<string> {
  const found = new Set<string>()
  tokens.forEach((word, index) => {
    if (word === 'bed') {
      if (BUGS.test(tokens[index + 1] ?? '')) found.add('bed bugs')
      return
    }
    if (BUGS.test(word) && tokens[index - 1] === 'bed') return
    const family = PEST_FAMILIES.find(([, pattern]) => pattern.test(word))
    if (family !== undefined) found.add(family[0])
    else if (isPest(word)) found.add(word)
  })
  return found
}

/** The digest of every rule above, for the lint and scenario profiles. */
export const PEST_CONTROL_RULES = {
  pests: PEST_TOKENS.map(String),
  harm: PEST_HARM.map(String),
  harmPairs: HARM_PAIRS.map(([first, second]) => [String(first), String(second)]),
  harmWords: [
    String(EXPECTING_NEXT),
    String(DUE_NEXT),
    [String(SCRATCH), String(SCRATCH_NEXT), String(HEARD), String(SCRATCH_SOUND_NEXT)],
    [String(SKILL), String(SKILL_OWNER), String(SKILL_JOB)],
    [String(CUSTOMER), String(CUSTOMER_NEXT)],
    [String(KILL), String(KILL_SKIP), String(KILL_OBJECT)],
    [String(LEFT_DEAD), LEFT_DEAD_WINDOW],
  ],
  work: PEST_WORK.map(String),
  brought: PEST_BROUGHT_WORDS.map(String),
  infested: [String(INFESTED), String(INFESTED_STATE)],
  broughtNear: [
    String(BROUGHT_NEAR),
    String(BROUGHT_OBJECT),
    BROUGHT_OBJECT_WINDOW,
    BROUGHT_PEST_WINDOW,
  ],
  broughtPairs: BROUGHT_PAIRS.map(([first, second]) => [String(first), String(second)]),
  cameBackWith: [String(CAME), String(CAME_WAY)],
  leftBehind: String(LEFT_BEHIND),
  carriers: [
    String(PERSON_CARRIER),
    String(THING_CARRIER),
    String(CARRIER_HAD),
    CARRIER_HAD_WINDOW,
    String(ON_CARRIER),
    String(WITH_PERSON),
    String(CARRIER_DETERMINER),
    CARRIER_WINDOW,
    String(ON_PERSON),
    String(ON_PERSON_OBJECT),
    String(CARRIED_COUNT),
    String(CRAWLING),
    CRAWLING_WINDOW,
    'partitive-of',
  ],
  from: [
    String(PEST_FROM),
    String(PEST_AFTER),
    String(PEST_AFTER_BAR),
    String(PEST_SOURCE),
    PEST_SOURCE_WINDOW,
    String(FROM_SOURCE),
    String(VISIT_TIME),
    String(VISIT_TIME_BEFORE),
    String(JOINS),
    String(TURNS_UP),
    TURNS_UP_WINDOW,
  ],
  thereBefore: [String(PEST_THERE_BEFORE), DENIED_PEST_WINDOW, 'every-pest-denied'],
  pronouns: String(PEST_PRONOUN),
  until: [String(UNTIL), String(BEFORE), String(NEGATION)],
  present: [
    String(PRESENT),
    String(PRESENT_PLACE),
    String(PRESENT_WITH),
    String(PRESENT_CREW),
    PRESENT_WINDOW,
    String(TREATING),
  ],
  spread: [String(NOW), NOW_WINDOW],
  possessive: [
    String(POSSESSIVE),
    String(PLAIN_ADJECTIVE),
    String(CLITIC),
    String(AGE_NUMBER),
    String(AGE),
    String(ENGLISH_AGE),
    String(OLD),
    String(SHORT_AGE),
    String(SHORT_UNIT),
    String(MONTHS_AGE),
    String(MONTHS_AGE_BEFORE),
  ],
  names: [
    String(NAME_ROLE),
    String(NAME_AGENT),
    String(NAME_PRAISE),
    String(NAME_INTENSIFIER),
    String(NAME_BE),
    String(NAME_TOKEN),
    String(CAPITALISED),
    'after-role;comma-role;before-agent-or-work;be-praise',
  ],
  owned: [...OWNED_SERVICE].sort(),
  home: [...HOME].sort(),
  plain: [...PLAIN].sort(),
  more: String(MORE),
  every: String(EVERY_AMOUNT),
  families: PEST_FAMILIES.map(([family, pattern]) => [family, String(pattern)]),
  bugs: String(BUGS),
  success: [
    String(SUCCESS),
    UNSETTLED.map(String),
    UNDONE.map(String),
    String(FOR_TIME),
    String(TIME_UNIT),
    FOR_TIME_WINDOW,
    String(TO_WORK),
    [String(BARE_DENIAL), BARE_DENIAL_WORDS, String(BARE_DENIAL_NOT)],
    'one-family',
  ],
  reply: PEST_REPLY_RULES,
  rule: 'review-sentence:no-harm,no-brought,no-carried,no-spread,no-left-dead,no-present-while-treated,no-pest-then-visit,no-visit-then-pest,no-beyond-home,no-until-or-before-denial;pest-sentence:work,all-plain-or-name,not-from-visit;reply:every-review-sentence-plain,no-undone-word,success-sentence-one-family-no-but,every-reply-sentence-shape-or-thanks,shape-family-from-success,thanks-name-from-review,no-harm',
} as const
