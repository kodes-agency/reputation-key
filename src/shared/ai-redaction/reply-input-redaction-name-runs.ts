import {
  ABBREVIATED_TITLES,
  AMBIGUOUS_GIVEN_NAMES,
  BULGARIAN_GIVEN_NAMES,
  CALENDAR_WORDS,
  FAMILY_ACRONYMS,
  FAMILY_CLITICS,
  FAMILY_PHRASES,
  FAMILY_POSSESSIVES,
  FAMILY_PREFIXES,
  FAMILY_SUFFIX,
  FAMILY_WORDS,
  FIRST_PERSON_FAMILY_WORDS,
  FIRST_PERSON_POSSESSIVES,
  FULL_TITLES,
  FUNCTION_WORDS,
  GENERIC_WORDS,
  GIVEN_NAMES,
  GIVING_VERBS,
  TITLED_NAME_STOP_WORDS,
  HOLIDAY_TAILS,
  MY_ONLY_FAMILY_WORDS,
  NAME_CONJUNCTIONS,
  NAME_FOLLOWING_WORDS,
  OCCASION_WORDS,
  PERSON_STEMS,
  PERSON_WORDS,
  PLACE_PREFIXES,
  PLACE_WORDS,
  PLURAL_NOUN_FOLLOWERS,
  ROLE_ABBREVIATIONS,
  ROLE_DETERMINERS,
  ROLE_STEMS,
  ROLE_WORDS,
} from './reply-input-redaction-lexicon'
import {
  gapAfter,
  skeletonOf,
  stemMatches,
  type ReplyInputInterval,
  type ReplyInputToken,
} from './reply-input-redaction-text'

// The words a name run is read from and the run itself: roles, possessed family
// words, titles, the capitalised words and initials of a name, and whether a
// run after a family word is a family member's name or a thing. The cues of
// `reply-input-redaction-cues.ts` decide where a run is a name.

export type Phrase = readonly string[]

export const toSet = (list: readonly string[]): ReadonlySet<string> =>
  new Set(list.map(skeletonOf))
export const toPhrases = (list: readonly Phrase[]): readonly Phrase[] =>
  list.map((phrase) => phrase.map(skeletonOf))

export const ABBREVIATED = toPhrases(ABBREVIATED_TITLES)
export const FULL = toPhrases(FULL_TITLES)
const ROLES = toSet(ROLE_WORDS)
// Matched as written: only capitals are an abbreviation ("PA", not Spanish "pa").
const ROLE_ABBREVIATION_SET: ReadonlySet<string> = new Set(ROLE_ABBREVIATIONS)
const ROLE_STEM_SKELETONS = ROLE_STEMS.map(skeletonOf)
const PEOPLE = toSet(PERSON_WORDS)
const PERSON_STEM_SKELETONS = PERSON_STEMS.map(skeletonOf)
const FAMILY = toSet(FAMILY_WORDS)
const FAMILY_MULTIWORD = toPhrases(FAMILY_PHRASES)
const MY_ONLY = toSet(MY_ONLY_FAMILY_WORDS)
const FIRST_PERSON_ONLY = toSet(FIRST_PERSON_FAMILY_WORDS)
// Matched as written: "my" and "our" ("mi" is Bulgarian "ми" too).
const FIRST_PERSON: ReadonlySet<string> = new Set(FIRST_PERSON_POSSESSIVES)
// Matched as written: only capitals are an abbreviation ("SO", not "so").
const FAMILY_ACRONYM_SET: ReadonlySet<string> = new Set(FAMILY_ACRONYMS)
const PREFIXES = toSet(FAMILY_PREFIXES)
// Matched as written: Spanish "mi" and Bulgarian "ми" share a skeleton.
const POSSESSIVES: ReadonlySet<string> = new Set(FAMILY_POSSESSIVES)
const CALENDAR = toSet(CALENDAR_WORDS)
const OCCASIONS = toSet(OCCASION_WORDS)
const TAILS = toSet(HOLIDAY_TAILS)
const IN_LAW = FAMILY_SUFFIX.map(skeletonOf)
// Matched as written: their skeletons are Latin words ("mi", "si", "i").
const CLITICS: ReadonlySet<string> = new Set(FAMILY_CLITICS)
export const DETERMINERS = toSet(ROLE_DETERMINERS)
export const CONJUNCTIONS = toSet(NAME_CONJUNCTIONS)
const GENERIC = toSet(GENERIC_WORDS)
const NOT_A_NAME = new Set([...GENERIC, ...DETERMINERS])
/** What a capitalised word after a title still may not be ("Mr. and Mrs. Park"). */
const TITLED_STOPS = new Set([...toSet(TITLED_NAME_STOP_WORDS)])
const NOT_A_TITLED_NAME = new Set([...toSet(FUNCTION_WORDS), ...DETERMINERS])
export const MAX_NAME_TOKENS = 4
const MAX_JOINED_NAMES = 4
const PHRASE_GAP = /^(?:\s+|-|['’])$/u
const NAME_GAP = /^(?:\s+|-|['’])$/u
const INITIAL_GAP = /^\.\s*$/u
export const AMPERSAND_GAP = /^\s*&\s*$/u
// Only punctuation: the whole rendering is flattened, so a line break is a space there.
const SENTENCE_BREAK = /[.!?…]\s/u
export const HYPHEN_GAP = /^-$/u
const PREFIX_GAP = /^(?:\s+|-)$/u
export const POSSESSIVE_GAP = /^['’]$/u
export const WHITESPACE_GAP = /^\s+$/u
export const GIVEN = toSet([
  ...GIVEN_NAMES,
  ...BULGARIAN_GIVEN_NAMES,
  ...AMBIGUOUS_GIVEN_NAMES.en,
  ...AMBIGUOUS_GIVEN_NAMES.es,
  ...AMBIGUOUS_GIVEN_NAMES.bg,
])
const GIVING = toSet(GIVING_VERBS)
export const PLACE_PREFIX_WORDS = toSet(PLACE_PREFIXES)
export const PLACES = toSet(PLACE_WORDS)
export const PLURAL_FOLLOWERS = toSet(PLURAL_NOUN_FOLLOWERS)
const FOLLOWING = toSet(NAME_FOLLOWING_WORDS)
// Capitalised words that end a name and start an organisation ("Ronald McDonald House").
const ORGANISATIONS: ReadonlySet<string> = new Set([...GENERIC, ...PLACES])
export const MAX_LISTED_NAMES = 4
// After a name: a verb in -ed (not "need"), in -s (not "less", "this", "focus"),
// an adverb in -ly or a participle in -ing.
export const PAST_TENSE = /^\p{Ll}{2,}[^e]ed$/u
export const PRESENT_TENSE = /^\p{Ll}{2,}[^isu]s$/u
export const LY_ADVERB = /^\p{Ll}{2,}ly$/u
const PARTICIPLE = /^\p{Ll}{2,}ing$/u

export type ReplyInputLanguage = keyof typeof AMBIGUOUS_GIVEN_NAMES

export type Context = Readonly<{
  text: string
  tokens: readonly ReplyInputToken[]
  keepStaffNames: boolean
  /** The review's language, where the caller gave it. */
  language: ReplyInputLanguage | null
  givenNames: Readonly<{
    language: ReplyInputLanguage
    ambiguous: ReadonlySet<string>
  }> | null
}>

export const gap = (context: Context, index: number): string =>
  gapAfter(context.text, context.tokens, index) ?? ''

/** Token `index` as written, in lower case and composed: "Mi" is "mi", never Bulgarian "ми". */
export function writtenAt(context: Context, index: number): string {
  const word = context.tokens[index]
  return word === undefined
    ? ''
    : context.text.slice(word.start, word.end).toLowerCase().normalize('NFC')
}

/** Token `index` exactly as written. */
function asWritten(context: Context, index: number): string {
  const word = context.tokens[index]
  return word === undefined ? '' : context.text.slice(word.start, word.end)
}

/** A staff job title; "PA" and "NP" only after a determiner ("Ed, the PA", not "Erie, PA"). */
function isStaffRole(context: Context, index: number): boolean {
  const token = context.tokens[index]
  if (token === undefined || token.masked) return false
  if (ROLES.has(token.skeleton) || stemMatches(token.skeleton, ROLE_STEM_SKELETONS))
    return true
  return (
    ROLE_ABBREVIATION_SET.has(asWritten(context, index)) &&
    DETERMINERS.has(context.tokens[index - 1]?.skeleton ?? '') &&
    WHITESPACE_GAP.test(gap(context, index - 1))
  )
}

function isRole(context: Context, index: number): boolean {
  const token = context.tokens[index]
  if (token === undefined || token.masked) return false
  return (
    isStaffRole(context, index) ||
    PEOPLE.has(token.skeleton) ||
    stemMatches(token.skeleton, PERSON_STEM_SKELETONS)
  )
}

/** A role whose neighbouring name is masked: every role unless the caller keeps staff names. */
export function isMaskingRole(context: Context, index: number): boolean {
  return (
    isRole(context, index) && !(context.keepStaffNames && isStaffRole(context, index))
  )
}

function isFamily(context: Context, index: number): boolean {
  const token = context.tokens[index]
  if (token === undefined || token.masked) return false
  return (
    FAMILY.has(token.skeleton) ||
    FIRST_PERSON_ONLY.has(token.skeleton) ||
    FAMILY_ACRONYM_SET.has(asWritten(context, index))
  )
}

/**
 * The first token of the "<word>-in-law" or "<family word> in law" that ends at
 * `index`, else -1: "my career in law" is no family word.
 */
function inLawStart(context: Context, index: number): number {
  const start = index - IN_LAW.length
  if (start < 0 || context.tokens[start]!.masked) return -1
  const words = IN_LAW.map((_, offset) => context.tokens[start + 1 + offset]!)
  if (words.some((token, offset) => token.masked || token.skeleton !== IN_LAW[offset]))
    return -1
  const gaps = IN_LAW.map((_, offset) => gap(context, start + offset))
  if (gaps.every((between) => HYPHEN_GAP.test(between))) return start
  const spaced = gaps.every((between) => WHITESPACE_GAP.test(between))
  return spaced && FAMILY.has(context.tokens[start]!.skeleton) ? start : -1
}

/** The first token of the family word itself that ends at `index`, else -1. */
function familyWordStart(context: Context, index: number): number {
  if (isFamily(context, index)) return index
  const inLaw = inLawStart(context, index)
  if (inLaw >= 0) return inLaw
  const phrase = FAMILY_MULTIWORD.find((words) => phraseEndsAt(context, index, words))
  return phrase === undefined ? -1 : index - phrase.length + 1
}

/**
 * The first token of the family word that ends at `index` ("son", "mother-in-law",
 * "other half") with its prefixes ("step-mom", "great-great-grandma", "oldest
 * son"), else -1.
 */
export function familyStart(context: Context, index: number): number {
  let first = familyWordStart(context, index)
  while (
    first > 0 &&
    !context.tokens[first - 1]!.masked &&
    PREFIXES.has(context.tokens[first - 1]!.skeleton) &&
    PREFIX_GAP.test(gap(context, first - 1))
  ) {
    first -= 1
  }
  return first
}

/**
 * A family word that ends at `index` written with a capital mid-sentence names a
 * thing ("our Baby Shower", "Your Kids Eat Free"), unless it is an abbreviation
 * ("my BFF Kayla").
 */
export function isTitleCaseFamily(context: Context, index: number): boolean {
  return (
    context.tokens[index]!.capitalised &&
    !startsSentence(context, index) &&
    !FAMILY_ACRONYM_SET.has(asWritten(context, index))
  )
}

/** The Bulgarian clitic right after a family word or role ("дъщеря ми"), else `index`. */
export function afterClitic(context: Context, index: number): number {
  if (!WHITESPACE_GAP.test(gap(context, index))) return index
  return CLITICS.has(writtenAt(context, index + 1)) ? index + 1 : index
}

/**
 * A possessive right before the family word `first`..`index`; "partner" takes
 * "my" only, "youngest" and its kind "my" or "our".
 */
export function possessiveBefore(
  context: Context,
  first: number,
  index: number,
): boolean {
  const before = context.tokens[first - 1]
  if (
    before === undefined ||
    before.masked ||
    !WHITESPACE_GAP.test(gap(context, first - 1))
  )
    return false
  const written = writtenAt(context, first - 1)
  const word = context.tokens[index]!.skeleton
  if (MY_ONLY.has(word)) return written === 'my'
  if (FIRST_PERSON_ONLY.has(word)) return FIRST_PERSON.has(written)
  return POSSESSIVES.has(written)
}

/**
 * Whether the family word that ends at `index` introduces a name: a possessive
 * before it ("my daughter"), a Bulgarian clitic after it ("дъщеря ми"), or "and"
 * after a family word that has one ("our son Eli and daughter Mia").
 */
export function possessedFamily(context: Context, index: number): boolean {
  const first = familyStart(context, index)
  if (first < 0 || isTitleCaseFamily(context, index)) return false
  if (afterClitic(context, index) > index || possessiveBefore(context, first, index))
    return true
  const conjunction = first - 1
  if (
    !CONJUNCTIONS.has(context.tokens[conjunction]?.skeleton ?? '') ||
    !WHITESPACE_GAP.test(gap(context, conjunction)) ||
    !WHITESPACE_GAP.test(gap(context, conjunction - 1))
  ) {
    return false
  }
  // Back over the earlier family word's name, if it has one, to the word itself.
  let end = conjunction - 1
  for (let names = 0; names <= MAX_NAME_TOKENS; names += 1) {
    if (familyStart(context, end) >= 0) return possessedFamily(context, end)
    const token = context.tokens[end]
    if (token?.capitalised !== true || !NAME_GAP.test(gap(context, end - 1))) return false
    end -= 1
  }
  return false
}

/**
 * Whether the capitalised words of `interval` name an occasion, not a person:
 * one is a day, month, holiday or occasion ("Black Friday", "Spring Break") or a
 * holiday's last word ("Christmas Eve"). "Eve" alone is a name.
 */
export function occasionWithin(context: Context, interval: ReplyInputInterval): boolean {
  const first = firstTokenFrom(context.tokens, interval.start)
  for (let index = first; index < context.tokens.length; index += 1) {
    const token = context.tokens[index]!
    if (token.end > interval.end) break
    if (
      CALENDAR.has(token.skeleton) ||
      OCCASIONS.has(token.skeleton) ||
      (index > first && TAILS.has(token.skeleton))
    )
      return true
  }
  return false
}

/** The index of the first token that starts at or after `offset`, by binary search. */
function firstTokenFrom(tokens: readonly ReplyInputToken[], offset: number): number {
  let low = 0
  let high = tokens.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (tokens[middle]!.start < offset) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * Whether the run `name` after a family word names an occasion: by its own words,
 * by the occasion after it ("Pinewood Derby weekend") or by a holiday's last word
 * after its "’s" ("Valentine’s Day", "New Year’s Eve").
 */
function isOccasion(context: Context, name: Name): boolean {
  if (occasionWithin(context, name.interval)) return true
  const between = gap(context, name.lastToken)
  const next = context.tokens[name.lastToken + 1]
  if (next === undefined || next.masked) return false
  if (WHITESPACE_GAP.test(between)) return OCCASIONS.has(next.skeleton)
  return (
    POSSESSIVE_GAP.test(between) &&
    next.skeleton === 's' &&
    WHITESPACE_GAP.test(gap(context, name.lastToken + 1)) &&
    TAILS.has(context.tokens[name.lastToken + 2]?.skeleton ?? '')
  )
}

/**
 * Whether the capitalised run at `start` after a family word, or a run joined to
 * it, names an occasion ("my kids Memorial Day weekend", "my kids Trunk or Treat").
 */
function occasionAt(context: Context, start: number): boolean {
  let name = nameFrom(context, start, true)
  for (let names = 0; name !== null && names < MAX_JOINED_NAMES; names += 1) {
    if (isOccasion(context, name)) return true
    const next = joinedNameStart(context, name.lastToken)
    name = next < 0 ? null : nameFrom(context, next, true)
  }
  return false
}

/** Whether `phrase` ends at token `end`. */
export function phraseEndsAt(context: Context, end: number, phrase: Phrase): boolean {
  const start = end - phrase.length + 1
  return start >= 0 && phraseEnd(context, start, phrase) === end
}

/** The index of the last token of `phrase` when it starts at `index`, else -1. */
function phraseEnd(context: Context, index: number, phrase: Phrase): number {
  for (const [offset, word] of phrase.entries()) {
    const token = context.tokens[index + offset]
    if (token === undefined || token.masked || token.skeleton !== word) return -1
    if (offset > 0 && !PHRASE_GAP.test(gap(context, index + offset - 1))) return -1
  }
  return index + phrase.length - 1
}

export function longestPhraseEnd(
  context: Context,
  index: number,
  list: readonly Phrase[],
): number {
  return Math.max(-1, ...list.map((phrase) => phraseEnd(context, index, phrase)))
}

function isTitleStart(context: Context, index: number): boolean {
  return (
    longestPhraseEnd(context, index, ABBREVIATED) >= 0 ||
    longestPhraseEnd(context, index, FULL) >= 0
  )
}

/** The pronoun "I" (and Bulgarian "и"), never a name or an initial joined to one. */
function isLoneI(token: ReplyInputToken): boolean {
  return token.skeleton === 'i' && token.end - token.start === 1
}

/**
 * A capital letter before "." or, unless it is "I", at the end of the text: an
 * initial whatever its spelling ("Jennifer S.", "Ana Y.", "Мария В.").
 */
function isInitialAt(context: Context, index: number): boolean {
  const token = context.tokens[index]
  if (token === undefined || token.masked || !token.capitalised) return false
  if (token.end - token.start !== 1) return false
  if (context.tokens[index + 1] !== undefined)
    return INITIAL_GAP.test(gap(context, index))
  return context.text.startsWith('.', token.end) || !isLoneI(token)
}

/**
 * After a title (`titled`) a capitalised everyday word is a name too ("Ms.
 * Park"); a family word may only continue (`joined`) a name ("Big Daddy").
 */
function canBeName(
  context: Context,
  index: number,
  titled = false,
  joined = false,
): boolean {
  const token = context.tokens[index]
  if (token === undefined || token.masked || !token.hasLetter || token.hasDigit)
    return false
  const notAName = titled && token.capitalised ? NOT_A_TITLED_NAME : NOT_A_NAME
  return (
    !isLoneI(token) &&
    !(titled && joined && TITLED_STOPS.has(token.skeleton)) &&
    !notAName.has(token.skeleton) &&
    !isRole(context, index) &&
    (joined || !isFamily(context, index)) &&
    !isTitleStart(context, index)
  )
}

export type Name = Readonly<{ interval: ReplyInputInterval; lastToken: number }>

/** The name that starts at `index`: one word, or up to four capitalised words and initials. */
export function nameFrom(
  context: Context,
  index: number,
  requireCapital: boolean,
  titled = false,
): Name | null {
  const first = context.tokens[index]
  if (first === undefined || !canBeName(context, index, titled)) return null
  if (requireCapital && !first.capitalised) return null
  if (!first.capitalised && first.skeleton.length < 2) return null
  let last = index
  while (first.capitalised && last - index + 1 < MAX_NAME_TOKENS) {
    const next = context.tokens[last + 1]
    const between = gap(context, last)
    const isInitial = context.tokens[last]!.end - context.tokens[last]!.start === 1
    const joined = NAME_GAP.test(between) || (isInitial && INITIAL_GAP.test(between))
    // "I" joins a name only as an initial ("Ivan I. Petrov"), never as "Linda I think".
    if (
      next === undefined ||
      !next.capitalised ||
      !joined ||
      !(canBeName(context, last + 1, titled, true) || isInitialAt(context, last + 1))
    ) {
      break
    }
    last += 1
  }
  const interval = {
    start: first.start,
    end: context.tokens[last]!.end,
    placeholder: '[PERSON]',
  } as const
  return { interval, lastToken: last }
}

/** A name and the capitalised names joined to it ("Kim and Lee", "Ana y Pablo"). */
export function nameWithConjuncts(
  context: Context,
  index: number,
  requireCapital: boolean,
  titled = false,
): ReplyInputInterval[] {
  const found: ReplyInputInterval[] = []
  let name = nameFrom(context, index, requireCapital, titled)
  while (name !== null && found.length < MAX_JOINED_NAMES) {
    found.push(name.interval)
    const next = joinedNameStart(context, name.lastToken)
    if (next < 0) break
    name = nameFrom(context, next, true)
  }
  return found
}

/** Where a name joined to the one ending at `last` starts ("and Lee", "& Bob"), else -1. */
export function joinedNameStart(context: Context, last: number): number {
  if (AMPERSAND_GAP.test(gap(context, last))) return last + 1
  const conjunction = last + 1
  return CONJUNCTIONS.has(context.tokens[conjunction]?.skeleton ?? '') &&
    WHITESPACE_GAP.test(gap(context, last)) &&
    WHITESPACE_GAP.test(gap(context, conjunction))
    ? conjunction + 1
    : -1
}

/** The capitalised name of up to four words that ends at token `end`, or null. */
export function nameEndingAt(context: Context, end: number): ReplyInputInterval | null {
  if (end < 0 || !canBeName(context, end) || !context.tokens[end]!.capitalised)
    return null
  let start = end
  while (
    end - start + 1 < MAX_NAME_TOKENS &&
    context.tokens[start - 1]?.capitalised === true &&
    NAME_GAP.test(gap(context, start - 1)) &&
    canBeName(context, start - 1)
  ) {
    start -= 1
  }
  return {
    start: context.tokens[start]!.start,
    end: context.tokens[end]!.end,
    placeholder: '[PERSON]',
  }
}

export function startsSentence(context: Context, index: number): boolean {
  return index === 0 || SENTENCE_BREAK.test(gap(context, index - 1))
}

/**
 * Whether the capitalised run at `start` after the family word ending at
 * `family` names a thing, not a person: an occasion ("my kids Memorial Day"),
 * outside privacy mode anything but a family member's name (`familyNameAt`), or
 * after a giving verb what was given ("got my kids Happy Meals"), unless it is a
 * listed given name or a determiner follows it ("got my son Eli a cake").
 */
export function thingAfterFamily(
  context: Context,
  family: number,
  start: number,
): boolean {
  if (occasionAt(context, start)) return true
  if (context.givenNames === null && !familyNameAt(context, family, start)) return true
  if (!afterGivingVerb(context, family)) return false
  const name = nameFrom(context, start, true)
  if (name === null || GIVEN.has(context.tokens[start]!.skeleton)) return false
  const next = context.tokens[name.lastToken + 1]
  return !(
    WHITESPACE_GAP.test(gap(context, name.lastToken)) &&
    DETERMINERS.has(next?.skeleton ?? '')
  )
}

function afterGivingVerb(context: Context, family: number): boolean {
  return GIVING.has(context.tokens[familyStart(context, family) - 2]?.skeleton ?? '')
}

/**
 * Outside privacy mode, whether the capitalised run at `start` after the family
 * word ending at `family` is a family member's name: each name of it, and each
 * joined to it, is made of listed given names (`listedName`), and none is a thing
 * by what follows it (`thingAfterName`). Every other run there is a brand, a
 * product or a place ("my parents Honda", "my husband Arnold Palmer", "my mom Mt.
 * Juliet").
 */
function familyNameAt(context: Context, family: number, start: number): boolean {
  const giving = afterGivingVerb(context, family)
  let at = start
  for (let names = 0; names < MAX_LISTED_NAMES; names += 1) {
    const name = nameFrom(context, at, true)
    if (name === null) return names > 0
    if (!listedName(context, at, name.lastToken)) return false
    const ampersand = names > 0 && AMPERSAND_GAP.test(gap(context, at - 1))
    if (thingAfterName(context, name, at, giving, ampersand)) return false
    at = joinedNameStart(context, name.lastToken)
    if (at < 0) return true
  }
  return true
}

/**
 * Whether the words `first`..`last` are listed given names, or initials after
 * one, and the first is no place prefix ("Ruth Ann", "Eli J", but not "Arnold
 * Palmer" or "St. Louis").
 */
function listedName(context: Context, first: number, last: number): boolean {
  if (first < 0 || PLACE_PREFIX_WORDS.has(context.tokens[first]?.skeleton ?? ''))
    return false
  for (let index = first; index <= last; index += 1) {
    const token = context.tokens[index]!
    const initial = index > first && token.capitalised && token.end - token.start === 1
    if (!initial && !isGivenName(token)) return false
  }
  return true
}

/** Outside privacy mode, whether a name a family word introduces is made of listed given names. */
export function isFamilyName(context: Context, name: ReplyInputInterval): boolean {
  if (context.givenNames !== null) return true
  return listedName(
    context,
    context.tokens.findIndex((token) => token.start === name.start),
    context.tokens.findIndex((token) => token.end === name.end),
  )
}

/**
 * Whether what follows the name `start`..`name.lastToken` after a family word
 * makes it a thing: a business possessive ("Wendy’s on Main", "Jack Daniel’s
 * ribs", "Ben & Jerry’s"), after a giving verb a second word with no determiner
 * after it ("got my husband Jim Beam and a beer", not "got my son Eli Ray a
 * cake"), an organisation word ("Ronald McDonald House") or a noun ("my daughter
 * Elsa dress").
 */
function thingAfterName(
  context: Context,
  name: Name,
  start: number,
  giving: boolean,
  ampersand: boolean,
): boolean {
  const last = name.lastToken
  const words = last > start
  const next = context.tokens[last + 1]
  if (
    next !== undefined &&
    POSSESSIVE_GAP.test(gap(context, last)) &&
    next.skeleton === 's'
  )
    return words || ampersand || !wordAfterPossessive(context, last + 1)
  const after =
    next !== undefined && !next.masked && WHITESPACE_GAP.test(gap(context, last))
      ? next
      : undefined
  if (giving && words && !DETERMINERS.has(after?.skeleton ?? '')) return true
  if (after === undefined) return false
  if (after.capitalised) return ORGANISATIONS.has(after.skeleton)
  return nounAt(context, last + 1, giving)
}

/**
 * Whether a lower-case word that is no grammar word follows the "’s" at `s`
 * ("Mia’s graduation", not "Wendy’s on" or "Ruth’s Chris").
 */
function wordAfterPossessive(context: Context, s: number): boolean {
  const word = context.tokens[s + 1]
  return (
    word !== undefined &&
    !word.capitalised &&
    WHITESPACE_GAP.test(gap(context, s)) &&
    !FOLLOWING.has(word.skeleton)
  )
}

/**
 * Whether the lower-case English word at `index` right after a name is a noun:
 * no word of NAME_FOLLOWING_WORDS, number, verb in -ed or -ing or adverb in -ly,
 * and a word in -s only after a giving verb or before a plural's verb ("got my
 * kids Mickey waffles", but "my daughter Lucy crawls").
 */
function nounAt(context: Context, index: number, giving: boolean): boolean {
  const token = context.tokens[index]!
  if (context.language !== 'en' || token.hasDigit || FOLLOWING.has(token.skeleton))
    return false
  const word = writtenAt(context, index)
  if (PAST_TENSE.test(word) || PARTICIPLE.test(word) || LY_ADVERB.test(word)) return false
  if (!PRESENT_TENSE.test(word) || giving) return true
  return (
    WHITESPACE_GAP.test(gap(context, index)) &&
    PLURAL_FOLLOWERS.has(context.tokens[index + 1]?.skeleton ?? '')
  )
}

export function isGivenName(token: ReplyInputToken | undefined): boolean {
  return (
    token !== undefined && !token.masked && token.capitalised && GIVEN.has(token.skeleton)
  )
}

/** In privacy mode a repeated family name can introduce a second unlisted
 * name. Require a single capitalised word on each side and keep the usual
 * exceptions for products, places and occasions. */
export function privacyFamilyConjunct(
  context: Context,
  index: number,
  name: Name,
): ReplyInputInterval | null {
  const first = context.tokens[index]!
  if (
    context.givenNames === null ||
    !first.capitalised ||
    name.lastToken !== index ||
    GIVEN.has(first.skeleton)
  )
    return null
  const at = joinedNameStart(context, index)
  if (at < 0) return null
  const next = nameFrom(context, at, true)
  if (
    next === null ||
    next.lastToken !== at ||
    PLACES.has(context.tokens[at]!.skeleton) ||
    occasionWithin(context, next.interval) ||
    thingAfterName(context, next, at, false, AMPERSAND_GAP.test(gap(context, index)))
  )
    return null
  return next.interval
}

/**
 * Whether the lower-case word at `index` reads as a name, not as an everyday
 * word: no article or possessive before it ("a mason jar", "my jean jacket"),
 * and after it punctuation, "’s", a grammar word, a verb in -ed or -ing, an
 * adverb in -ly or a verb in -s more words follow ("gave theo a treat", "theo
 * says he"), not a noun it modifies ("graham crackers.").
 */
export function lowerCaseNameReading(context: Context, index: number): boolean {
  const before = context.tokens[index - 1]
  if (
    before !== undefined &&
    !before.masked &&
    WHITESPACE_GAP.test(gap(context, index - 1)) &&
    DETERMINERS.has(before.skeleton)
  )
    return false
  const next = context.tokens[index + 1]
  if (
    next === undefined ||
    next.masked ||
    next.capitalised ||
    !WHITESPACE_GAP.test(gap(context, index))
  )
    return true
  if (context.language !== 'en' || FOLLOWING.has(next.skeleton)) return true
  const word = writtenAt(context, index + 1)
  if (PAST_TENSE.test(word) || PARTICIPLE.test(word) || LY_ADVERB.test(word)) return true
  const after = context.tokens[index + 2]
  return (
    PRESENT_TENSE.test(word) &&
    after !== undefined &&
    WHITESPACE_GAP.test(gap(context, index + 1)) &&
    !PLURAL_FOLLOWERS.has(after.skeleton)
  )
}
