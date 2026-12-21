import {
  AMBIGUOUS_GIVEN_NAMES,
  CAPITALISED_NAME_CUES,
  EXPLICIT_NAME_CUES,
  GRATITUDE_CUES,
  HOMETOWN_LEADS,
  JOURNEY_PARTICLES,
  ORIGIN_PREPOSITIONS,
  PLACE_GIVEN_NAMES,
  PLACE_PREPOSITIONS,
  SENTENCE_START_ADVERBS,
  SENTENCE_START_NAME_CUES,
  SENTENCE_START_WORD_SENSES,
  SIGN_OFF_CUES,
  SIGN_OFF_ENDINGS,
  SUBJECT_PRONOUNS,
  THING_DETERMINERS,
  TOWN_FOLLOWERS,
  TOWN_JOURNEY_WORDS,
  TOWN_LEADS,
  US_STATE_CODES,
  US_STATES,
} from './reply-input-redaction-lexicon'
import { contactIntervals } from './reply-input-redaction-contacts'
import {
  ABBREVIATED,
  afterClitic,
  AMPERSAND_GAP,
  CONJUNCTIONS,
  type Context,
  DETERMINERS,
  familyStart,
  FULL,
  gap,
  GIVEN,
  HYPHEN_GAP,
  isFamilyName,
  isGivenName,
  isMaskingRole,
  isTitleCaseFamily,
  joinedNameStart,
  longestPhraseEnd,
  lowerCaseNameReading,
  LY_ADVERB,
  MAX_LISTED_NAMES,
  MAX_NAME_TOKENS,
  type Name,
  nameEndingAt,
  nameFrom,
  nameWithConjuncts,
  occasionWithin,
  PAST_TENSE,
  phraseEndsAt,
  PLACE_PREFIX_WORDS,
  PLACES,
  PLURAL_FOLLOWERS,
  possessedFamily,
  POSSESSIVE_GAP,
  possessiveBefore,
  PRESENT_TENSE,
  privacyFamilyConjunct,
  type ReplyInputLanguage,
  startsSentence,
  thingAfterFamily,
  toPhrases,
  toSet,
  WHITESPACE_GAP,
  writtenAt,
} from './reply-input-redaction-name-runs'
import {
  tokenize,
  type ReplyInputInterval,
  type ReplyInputToken,
} from './reply-input-redaction-text'

export type { ReplyInputLanguage } from './reply-input-redaction-name-runs'

// Personal detail no caller can list: a name after a role, title, possessed
// family word, thanks or an explicit naming phrase, a name before its role or
// family word, and the contacts and identifiers of
// `reply-input-redaction-contacts.ts`. A family member's name is masked again
// wherever else the review names them. In privacy mode, also a common
// given name wherever it stands. The current detectors miss names in ordinary
// prose; this covers the phrasings reviews use for staff and contacts, not every
// name.

const GRATITUDE = toPhrases(GRATITUDE_CUES)
const SIGN_OFF = toPhrases(SIGN_OFF_CUES)
const SIGN_OFF_END = toPhrases(SIGN_OFF_ENDINGS)
const HOMETOWN = toSet(HOMETOWN_LEADS)
const SENTENCE_START_CUES = toPhrases(SENTENCE_START_NAME_CUES)
const ADVERBS = toSet(SENTENCE_START_ADVERBS)
const WORD_SENSES = toPhrases(SENTENCE_START_WORD_SENSES)
const CAPITALISED_CUES = toPhrases(CAPITALISED_NAME_CUES)
const EXPLICIT_CUES = toPhrases(EXPLICIT_NAME_CUES)
const AMBIGUOUS_EVERYWHERE = AMBIGUOUS_GIVEN_NAMES.en
const AMBIGUOUS = Object.freeze({
  en: toSet(AMBIGUOUS_EVERYWHERE),
  es: toSet([...AMBIGUOUS_EVERYWHERE, ...AMBIGUOUS_GIVEN_NAMES.es]),
  bg: toSet([...AMBIGUOUS_EVERYWHERE, ...AMBIGUOUS_GIVEN_NAMES.bg]),
})
const PLACE_LEADS = toSet(PLACE_PREPOSITIONS)
// Matched as written: Bulgarian "и" ("and") has the skeleton of "i".
const PRONOUNS: ReadonlySet<string> = new Set(SUBJECT_PRONOUNS)
const TOWNS = toSet(PLACE_GIVEN_NAMES)
const TOWN_LEAD = toPhrases(TOWN_LEADS)
const TOWN_FOLLOW = toPhrases(TOWN_FOLLOWERS)
const ORIGINS = toSet(ORIGIN_PREPOSITIONS)
const JOURNEYS = toSet(TOWN_JOURNEY_WORDS)
const PARTICLES = toSet(JOURNEY_PARTICLES)
const STATES = toPhrases(US_STATES)
// Matched as written: only capitals are a state ("TX", not "ok").
const STATE_CODES: ReadonlySet<string> = new Set(US_STATE_CODES)
// Matched as written: Bulgarian "а" ("and", "but") has the skeleton of "a".
const ARTICLES: ReadonlySet<string> = new Set(THING_DETERMINERS)
const MAX_APPOSITIVE_WORDS = 3
const MAX_SKIPPED_ADVERBS = 2
const MAX_JOURNEY_PARTICLES = 3
const CUE_GAP = /^\s*[,:]?\s*$/u
const TITLE_GAP = /^\.?\s+$/u
const BEFORE_ROLE_GAP = /^\s*,?\s+$/u
const COMMA_GAP = /^\s*,\s*$/u
const APPOSITIVE_CLOSE = /^\s*,/u
const FAMILY_CLOSE = /^\s*[,;.!?…]/u
// What may follow a sign-off name: anything but a word or an exclamation mark.
const SIGN_OFF_TAIL = /^[^\p{L}\p{N}!]*$/u
// Between a sign-off name and its ending: "Jennifer xx", "Jen & family".
const SIGN_OFF_ENDING_GAP = /^\s*[,&-]?\s*$/u
// A note in brackets after a sign-off name: "Jennifer Smith (Room 12 guest)".
const SIGN_OFF_NOTE = /^\s*\([^()!]{0,60}\)[^\p{L}\p{N}!]*$/u
// The end of the sentence after a town: "from Austin.", "in Austin!".
const PLACE_END = /^\s*[.!?…]/u
// After a sentence-start name, besides the English verb endings of the name
// runs: a verb in Spanish -ó ("atendió") or Bulgarian -ше ("помагаше").
const SPANISH_PRETERITE = /^\p{Ll}{2,}ó$/u
const BULGARIAN_IMPERFECT = /^\p{Ll}{3,}ше$/u

export type CueOptions = Readonly<{
  /**
   * Outside privacy mode: a name a staff job title or thanks introduce is not a
   * cue, unless it is the guest's sign-off ("Thanks, Jennifer" ending the review).
   */
  keepStaffNames?: boolean
  /**
   * The review's language. Outside privacy mode a noun after a family member's
   * name is read in English only ("my daughter Elsa dress").
   */
  language?: ReplyInputLanguage
  /**
   * Privacy mode only: a common given name is a name wherever it stands, in lower
   * case too unless it is also an everyday word in the review's language.
   */
  givenNames?: Readonly<{ language: ReplyInputLanguage }>
}>

/**
 * A capitalised name set off by commas after a role and a few lower-case words:
 * "El chico de recepción, Pablo, fue amable", "the waiter at the bar, Tom, was".
 */
function appositiveAfterRole(context: Context, role: number): ReplyInputInterval[] {
  for (let words = 1; words <= MAX_APPOSITIVE_WORDS; words += 1) {
    const between = context.tokens[role + words]
    if (
      between === undefined ||
      between.masked ||
      between.capitalised ||
      !between.hasLetter
    ) {
      return []
    }
    if (!WHITESPACE_GAP.test(gap(context, role + words - 1))) return []
    if (!COMMA_GAP.test(gap(context, role + words))) continue
    const name = nameFrom(context, role + words + 1, true)
    if (name === null || !APPOSITIVE_CLOSE.test(gap(context, name.lastToken))) return []
    return [name.interval]
  }
  return []
}

/**
 * The guest's own sign-off ("Thanks, Jennifer" at the end of the review), masked
 * even where thanked staff names are kept. "Thank you Maria!" is not one.
 */
function signOffAfter(context: Context, index: number): ReplyInputInterval[] {
  const end = longestPhraseEnd(context, index, SIGN_OFF)
  if (end < 0 || !CUE_GAP.test(gap(context, end))) return []
  const names = nameWithConjuncts(context, end + 1, true)
  const last = names.at(-1)
  if (last === undefined) return []
  const lastToken = context.tokens.findIndex((token) => token.end === last.end)
  return endsSignOff(context, lastToken) ? names : []
}

/**
 * Whether only a sign-off's trimmings follow the name ending at token `last`:
 * punctuation, kisses, the family, a note in brackets or a hometown of
 * capitalised words ("Jennifer from Ohio"), and no "!" ("Thank you Maria!").
 */
function endsSignOff(context: Context, last: number): boolean {
  const rest = context.text.slice(context.tokens[last]!.end)
  if (SIGN_OFF_TAIL.test(rest) || SIGN_OFF_NOTE.test(rest)) return true
  if (rest.includes('!') || !SIGN_OFF_ENDING_GAP.test(gap(context, last))) return false
  const ending = longestPhraseEnd(context, last + 1, SIGN_OFF_END)
  if (ending >= 0) {
    return SIGN_OFF_TAIL.test(context.text.slice(context.tokens[ending]!.end))
  }
  const hometown = context.tokens.slice(last + 2)
  return (
    HOMETOWN.has(context.tokens[last + 1]?.skeleton ?? '') &&
    hometown.length > 0 &&
    hometown.length <= MAX_NAME_TOKENS &&
    hometown.every((token) => token.capitalised)
  )
}

/** The names the cues at a token introduce, and those of them a family word introduces. */
type CuedNames = Readonly<{
  names: readonly ReplyInputInterval[]
  family: readonly ReplyInputInterval[]
}>

function namesAfterCues(context: Context, index: number): CuedNames {
  const after = (
    end: number,
    gapPattern: RegExp,
    requireCapital: boolean,
    titled = false,
  ): ReplyInputInterval[] =>
    end < 0 || !gapPattern.test(gap(context, end))
      ? []
      : nameWithConjuncts(context, end + 1, requireCapital, titled)
  const found = [
    ...after(longestPhraseEnd(context, index, ABBREVIATED), TITLE_GAP, false, true),
    ...after(longestPhraseEnd(context, index, FULL), TITLE_GAP, true, true),
    ...(context.keepStaffNames
      ? signOffAfter(context, index)
      : after(longestPhraseEnd(context, index, GRATITUDE), CUE_GAP, true)),
    ...after(longestPhraseEnd(context, index, CAPITALISED_CUES), CUE_GAP, true),
    ...after(longestPhraseEnd(context, index, EXPLICIT_CUES), CUE_GAP, false),
  ]
  const family = possessedFamily(context, index)
  const role = isMaskingRole(context, index)
  if (!role && !family) return { names: found, family: [] }
  const end = afterClitic(context, index)
  const following =
    family && thingAfterFamily(context, index, end + 1) ? [] : after(end, CUE_GAP, true)
  const appositives = appositiveAfterRole(context, index)
  const familyAppositives = appositives.filter((name) => isFamilyName(context, name))
  return {
    names: [...found, ...following, ...(role ? appositives : familyAppositives)],
    family: family ? [...following, ...familyAppositives] : [],
  }
}

/** "Carlos, our waiter", "Carlos the waiter", "Мария, управителката". */
function nameBeforeRole(context: Context, role: number): ReplyInputInterval | null {
  const before = context.tokens[role - 1]
  let end = -1
  if (
    before !== undefined &&
    DETERMINERS.has(before.skeleton) &&
    WHITESPACE_GAP.test(gap(context, role - 1)) &&
    BEFORE_ROLE_GAP.test(gap(context, role - 2))
  ) {
    end = role - 2
  } else if (COMMA_GAP.test(gap(context, role - 1))) {
    end = role - 1
  }
  return nameEndingAt(context, end)
}

/**
 * "Nora, my daughter, loved it", "Мария, дъщеря ми, ...": a name set off by
 * commas before a possessed family word. Without the closing comma it is an
 * opener ("Today, my daughter had a checkup").
 */
function nameBeforeFamily(context: Context, word: number): ReplyInputInterval | null {
  if (isTitleCaseFamily(context, word)) return null
  const last = afterClitic(context, word)
  if (context.tokens[last + 1] !== undefined && !FAMILY_CLOSE.test(gap(context, last)))
    return null
  const first = familyStart(context, word)
  const lead = possessiveBefore(context, first, word)
    ? first - 1
    : last > word
      ? first
      : -1
  if (lead < 1 || !COMMA_GAP.test(gap(context, lead - 1))) return null
  const name = nameEndingAt(context, lead - 1)
  if (name === null || occasionWithin(context, name)) return null
  return isFamilyName(context, name) ? name : null
}

/** A town name standing alone: "Austin", not "Austin Reed" or "Jordan’s". */
function isLoneTown(context: Context, name: Name, index: number): boolean {
  return (
    name.lastToken === index &&
    TOWNS.has(context.tokens[index]!.skeleton) &&
    !POSSESSIVE_GAP.test(gap(context, index))
  )
}

/**
 * Whether a lone town after a place preposition reads as the town: after "near"
 * or "in from", or before the end of the sentence, a state, "area", "to" or "and
 * back". "From Jordan at the desk", "from Logan sorted it", "from Savannah and
 * Kevin" are names.
 */
function townReading(context: Context, index: number): boolean {
  if (givenNameJoins(context, index + 1)) return false
  if (TOWN_LEAD.some((phrase) => phraseEndsAt(context, index - 1, phrase))) return true
  const between = gap(context, index)
  if (context.tokens[index + 1] === undefined || PLACE_END.test(between))
    return journeyBefore(context, index - 1)
  if (COMMA_GAP.test(between)) {
    const state = context.tokens[index + 1]!
    return (
      STATE_CODES.has(context.text.slice(state.start, state.end)) ||
      longestPhraseEnd(context, index + 1, STATES) >= 0
    )
  }
  return (
    WHITESPACE_GAP.test(between) && longestPhraseEnd(context, index + 1, TOWN_FOLLOW) >= 0
  )
}

/**
 * Whether a town that ends the sentence after the place preposition at
 * `preposition` reads as a town: after "in" or "near" it does, after "from" only
 * after a journey or an origin ("We drove up from Austin.", "I’m from Tyler.",
 * but "Got a call back from Tyler.").
 */
function journeyBefore(context: Context, preposition: number): boolean {
  if (!ORIGINS.has(context.tokens[preposition]!.skeleton)) return true
  const nearest = preposition - 1
  for (let at = nearest; at >= nearest - MAX_JOURNEY_PARTICLES; at -= 1) {
    const token = context.tokens[at]
    if (token === undefined || token.masked || !WHITESPACE_GAP.test(gap(context, at)))
      return false
    if (JOURNEYS.has(token.skeleton)) return true
    if (!PARTICLES.has(token.skeleton)) return false
  }
  return false
}

/**
 * "from Austin", "the Lincoln office", "San Antonio", "X-Ray". A possessive never
 * makes a thing ("Our Jessica"), and after a place preposition only a lone town
 * name read as a town is a place ("from Jessica", "from Austin Reed" are names).
 */
function placeOrThingBefore(context: Context, name: Name, index: number): boolean {
  const before = context.tokens[index - 1]
  if (before === undefined || before.masked) return false
  const between = gap(context, index - 1)
  if (HYPHEN_GAP.test(between)) return true
  if (WHITESPACE_GAP.test(between)) {
    const written = context.text.slice(before.start, before.end).toLowerCase()
    if (ARTICLES.has(written)) return true
    if (PLACE_LEADS.has(before.skeleton) && isLoneTown(context, name, index))
      return townReading(context, index)
  }
  // "Elm St. Pam" is a street and then a name, "St. Luke's" a place.
  const streetBefore =
    context.tokens[index - 2]?.capitalised === true &&
    WHITESPACE_GAP.test(gap(context, index - 2))
  return (
    TITLE_GAP.test(between) && PLACE_PREFIX_WORDS.has(before.skeleton) && !streetBefore
  )
}

/** Whether the abbreviated title at `index` takes a name ("Pam Dr. Lee"), so it is not "Drive". */
function titleTakesName(context: Context, index: number): boolean {
  const end = longestPhraseEnd(context, index, ABBREVIATED)
  const next = context.tokens[end + 1]
  return (
    end >= 0 &&
    next !== undefined &&
    TITLE_GAP.test(gap(context, end)) &&
    (next.masked || nameFrom(context, end + 1, false, true) !== null)
  )
}

function isPlaceWord(context: Context, index: number): boolean {
  const token = context.tokens[index]
  if (token === undefined || token.masked || !PLACES.has(token.skeleton)) return false
  return !titleTakesName(context, index)
}

/** "Jackson County", "Mary Washington Hospital", "St. Luke's Hospital". */
function placeAfter(context: Context, name: Name, first: number): boolean {
  for (let index = first + 1; index <= name.lastToken; index += 1) {
    if (isPlaceWord(context, index)) return true
  }
  let next = name.lastToken + 1
  if (
    POSSESSIVE_GAP.test(gap(context, name.lastToken)) &&
    context.tokens[next]?.skeleton === 's'
  ) {
    next += 1
  }
  return WHITESPACE_GAP.test(gap(context, next - 1)) && isPlaceWord(context, next)
}

/** Whether the given name at `index` reads as a name where it stands. */
function readsAsGivenName(context: Context, index: number): boolean {
  const rule = context.givenNames
  const token = context.tokens[index]!
  if (rule === null || !GIVEN.has(token.skeleton)) return false
  const ambiguous = rule.ambiguous.has(token.skeleton)
  if (!token.capitalised) return !ambiguous
  if (!ambiguous || !startsSentence(context, index)) return true
  return nameCueFollows(
    context,
    index,
    nameFrom(context, index, false)?.lastToken ?? index,
  )
}

/**
 * Whether the name `first`..`last` that starts a sentence reads as a name: a
 * comma, a possessive, a second given name, a verb or a staff phrase follows it
 * ("Heather, thank you", "Amber’s care", "Holly and Dawn", "Mark fixed", "Carol
 * at the desk"), and it is not an everyday sense ("Will never go back").
 */
function nameCueFollows(context: Context, first: number, last: number): boolean {
  const between = gap(context, last)
  const next = context.tokens[last + 1]
  if (next === undefined) return false
  if (POSSESSIVE_GAP.test(between)) return next.skeleton === 's'
  if (COMMA_GAP.test(between)) return true
  if (AMPERSAND_GAP.test(between)) return isGivenName(next)
  if (!WHITESPACE_GAP.test(between)) return false
  if (givenNameJoins(context, last + 1)) return true
  const sense = first === last ? longestPhraseEnd(context, first, WORD_SENSES) : -1
  if (sense >= 0) return verbAt(context, sense + 1)
  return cueAfterAdverbs(context, last + 1)
}

/**
 * A staff phrase, a modal or a verb at `index` or after up to two adverbs
 * ("Carol at", "Grant will take", "Mark also fixed", "Robin quickly got").
 */
function cueAfterAdverbs(context: Context, index: number): boolean {
  for (let at = index; at <= index + MAX_SKIPPED_ADVERBS; at += 1) {
    if (longestPhraseEnd(context, at, SENTENCE_START_CUES) >= 0 || verbAt(context, at))
      return true
    if (!isAdverbAt(context, at)) return false
  }
  return false
}

/** A lower-case adverb before a verb ("also", "just", any word in -ly). */
function isAdverbAt(context: Context, index: number): boolean {
  const token = context.tokens[index]
  if (
    token === undefined ||
    token.masked ||
    token.capitalised ||
    !WHITESPACE_GAP.test(gap(context, index))
  ) {
    return false
  }
  return ADVERBS.has(token.skeleton) || LY_ADVERB.test(writtenAt(context, index))
}

/** A verb after a sentence-start name, by its ending in the review's language. */
function verbAt(context: Context, index: number): boolean {
  const token = context.tokens[index]
  if (
    token === undefined ||
    token.masked ||
    token.capitalised ||
    token.hasDigit ||
    !WHITESPACE_GAP.test(gap(context, index - 1))
  ) {
    return false
  }
  const word = writtenAt(context, index)
  switch (context.givenNames?.language) {
    case 'en':
      return (
        PAST_TENSE.test(word) ||
        (PRESENT_TENSE.test(word) &&
          !PLURAL_FOLLOWERS.has(context.tokens[index + 1]?.skeleton ?? ''))
      )
    case 'es':
      return SPANISH_PRETERITE.test(word)
    case 'bg':
      return BULGARIAN_IMPERFECT.test(word)
    default:
      return false
  }
}

/** "and Dawn": a conjunction and a capitalised given name after it. */
function givenNameJoins(context: Context, conjunction: number): boolean {
  return (
    CONJUNCTIONS.has(context.tokens[conjunction]?.skeleton ?? '') &&
    WHITESPACE_GAP.test(gap(context, conjunction)) &&
    isGivenName(context.tokens[conjunction + 1])
  )
}

/**
 * Privacy mode: a common given name wherever it stands, with a surname after it
 * and the names joined to it ("Linda at the desk", "Pam and Tomas"), unless it
 * names a place, a thing or an organisation.
 */
function givenNameAt(context: Context, index: number): ReplyInputInterval[] {
  if (!readsAsGivenName(context, index)) return []
  const name = nameFrom(context, index, false)
  if (
    name === null ||
    placeOrThingBefore(context, name, index) ||
    placeAfter(context, name, index)
  ) {
    return []
  }
  return nameWithConjuncts(context, index, false)
}

/**
 * Every residual name, contact and identifier span the cues find in `text`.
 * With `keepStaffNames`, a name a staff job title or thanks introduce is not one
 * of them; with `givenNames` (privacy mode, which never keeps staff names), a
 * common given name is.
 */
export function findCueIntervals(
  text: string,
  options: CueOptions = {},
): readonly ReplyInputInterval[] {
  const { givenNames } = options
  const context: Context = {
    text,
    tokens: tokenize(text),
    keepStaffNames: options.keepStaffNames === true && givenNames === undefined,
    language: givenNames?.language ?? options.language ?? null,
    givenNames:
      givenNames === undefined
        ? null
        : { language: givenNames.language, ambiguous: AMBIGUOUS[givenNames.language] },
  }
  const found: ReplyInputInterval[] = [...contactIntervals(context)]
  const family: ReplyInputInterval[] = []
  for (const [index, token] of context.tokens.entries()) {
    if (token.masked) continue
    const cued = namesAfterCues(context, index)
    found.push(...cued.names)
    family.push(...cued.family)
    if (isMaskingRole(context, index)) {
      const before = nameBeforeRole(context, index)
      if (before !== null) found.push(before)
    } else if (familyStart(context, index) >= 0) {
      const before = nameBeforeFamily(context, index)
      if (before !== null) {
        found.push(before)
        family.push(before)
      }
    }
  }
  // The privacy-mode masks are read as before, without the repeated family
  // names: a repeat read as masked would hide the name joined to it ("Theo and
  // Zayla"). A second reading with the repeats masked finds what the check of
  // the redacted text would ("[PERSON], Oaklyn and [PERSON]").
  const given = givenNameIntervals(context, found)
  const repeats = repeatedFamilyNames(context, family, [...found, ...given])
  const withRepeats =
    repeats.length === 0
      ? []
      : givenNameIntervals(context, [...found, ...given, ...repeats])
  return Object.freeze([...found, ...given, ...repeats, ...withRepeats])
}

/**
 * Every other capitalised mention, before or after its cue, of a name a family
 * word introduced ("My aunt Carol … Fine, Aunt Carol", "my son Theo … Theo now
 * calls it"): its first word with the capitalised words joined to it, in every
 * mode, even where a staff title would keep it ("Groomer Tasha"). One pass over
 * the tokens. In lower case only a listed given name that is no everyday word
 * is masked; written as a place, the word stays.
 */
function repeatedFamilyNames(
  context: Context,
  family: readonly ReplyInputInterval[],
  found: readonly ReplyInputInterval[],
): ReplyInputInterval[] {
  const firstWords = familyFirstWords(context, family)
  if (firstWords.size === 0) return []
  const covered = coveredTokens(context.tokens, found)
  const mentions: ReplyInputInterval[] = []
  for (const [index, token] of context.tokens.entries()) {
    if (token.masked || covered[index] || !firstWords.has(token.skeleton)) continue
    const name = token.capitalised
      ? nameFrom(context, index, true)
      : lowerCaseMention(context, index)
    if (name === null) continue
    const joined = privacyFamilyConjunct(context, index, name)
    if (!mentionReadsAsName(context, name, index, joined !== null)) continue
    mentions.push(name.interval)
    if (joined !== null) mentions.push(joined)
  }
  return mentions
}

/**
 * A lower-case mention of a family member's name ("They gave theo a treat"):
 * only a listed given name that is no everyday word in the review's language,
 * where it reads as a name (`lowerCaseNameReading`).
 */
function lowerCaseMention(context: Context, index: number): Name | null {
  const language = context.givenNames?.language ?? context.language
  const skeleton = context.tokens[index]!.skeleton
  if (
    language === null ||
    !GIVEN.has(skeleton) ||
    AMBIGUOUS[language].has(skeleton) ||
    !lowerCaseNameReading(context, index)
  )
    return null
  return nameFrom(context, index, false)
}

/** The skeletons of the first word of each family member's name, initials left out. */
function familyFirstWords(
  context: Context,
  family: readonly ReplyInputInterval[],
): ReadonlySet<string> {
  if (family.length === 0) return new Set()
  const byStart = new Map(context.tokens.map((token) => [token.start, token]))
  const words = family.flatMap((name) => {
    const first = byStart.get(name.start)
    return first !== undefined && first.end - first.start > 1 ? [first.skeleton] : []
  })
  return new Set(words)
}

/** Which tokens an interval of `intervals` overlaps, in one sweep. */
function coveredTokens(
  tokens: readonly ReplyInputToken[],
  intervals: readonly ReplyInputInterval[],
): readonly boolean[] {
  const sorted = [...intervals].sort((left, right) => left.start - right.start)
  let next = 0
  let reach = -1
  return tokens.map((token) => {
    while (next < sorted.length && sorted[next]!.start < token.end) {
      reach = Math.max(reach, sorted[next]!.end)
      next += 1
    }
    return reach > token.start
  })
}

/**
 * Whether a mention of a family member's first name reads as that person: not
 * as a place or a thing ("from Austin.", "Jordan County", "St. Luke’s
 * Hospital", "the Rose Bowl"), though their own place is them ("Mia’s
 * school"); an everyday word not after a subject pronoun ("We Will be back");
 * and at the start of a sentence, where an everyday word is capitalised too,
 * only a listed given name that is no everyday word, or one a name reading
 * follows ("Will says", not "Will definitely come back").
 */
function mentionReadsAsName(
  context: Context,
  name: Name,
  index: number,
  joined: boolean,
): boolean {
  if (
    placeOrThingBefore(context, name, index) ||
    (placeAfter(context, name, index) && !ownPlaceAfter(context, name, index)) ||
    occasionWithin(context, name.interval)
  )
    return false
  const language = context.givenNames?.language ?? context.language
  const skeleton = context.tokens[index]!.skeleton
  const everyday = language === null || AMBIGUOUS[language].has(skeleton)
  if (everyday && afterSubjectPronoun(context, index)) return false
  if (joined || !startsSentence(context, index)) return true
  if (!everyday && GIVEN.has(skeleton)) return true
  const reading: Context =
    context.givenNames !== null || language === null
      ? context
      : { ...context, givenNames: { language, ambiguous: AMBIGUOUS[language] } }
  return nameCueFollows(reading, index, name.lastToken)
}

/**
 * Whether the one-word name at `index` owns the lower-case place after its
 * "’s" ("Mia’s school"); a capitalised one is a place's name ("Theo’s Medical
 * Center").
 */
function ownPlaceAfter(context: Context, name: Name, index: number): boolean {
  const s = context.tokens[index + 1]
  const place = context.tokens[index + 2]
  return (
    name.lastToken === index &&
    s?.skeleton === 's' &&
    POSSESSIVE_GAP.test(gap(context, index)) &&
    place !== undefined &&
    !place.capitalised &&
    WHITESPACE_GAP.test(gap(context, index + 1))
  )
}

/** "We Will", "I Hope": a subject pronoun right before the word at `index`. */
function afterSubjectPronoun(context: Context, index: number): boolean {
  const before = context.tokens[index - 1]
  return (
    before !== undefined &&
    !before.masked &&
    WHITESPACE_GAP.test(gap(context, index - 1)) &&
    PRONOUNS.has(writtenAt(context, index - 1))
  )
}

/**
 * The given names, read with every span the other cues found already masked, as
 * the second pass over the redacted text reads them: "Dr. from Linda" masks
 * "from" first, so "Linda" no longer follows "from".
 */
function givenNameIntervals(
  context: Context,
  found: readonly ReplyInputInterval[],
): ReplyInputInterval[] {
  if (context.givenNames === null) return []
  const tokens = context.tokens.map((token) =>
    !token.masked &&
    found.some((interval) => interval.start < token.end && token.start < interval.end)
      ? Object.freeze({ ...token, masked: true })
      : token,
  )
  const masked: Context = { ...context, tokens }
  const given = tokens.flatMap((token, index) =>
    token.masked ? [] : givenNameAt(masked, index),
  )
  return [...given, ...namesListedBetween(context, [...found, ...given])]
}

/**
 * Privacy mode: a capitalised name listed between two masked names ("Sandy,
 * Oaklyn and Misty", "Pam, Zayla or Linda"), read with every span `found` masked.
 */
function namesListedBetween(
  context: Context,
  found: readonly ReplyInputInterval[],
): ReplyInputInterval[] {
  const covering = (token: ReplyInputToken) =>
    found.filter((interval) => interval.start < token.end && token.start < interval.end)
  const person = context.tokens.map((token) =>
    token.masked
      ? context.text.slice(token.start, token.end) === 'PERSON'
      : covering(token).some((interval) => interval.placeholder === '[PERSON]'),
  )
  const tokens = context.tokens.map((token) =>
    !token.masked && covering(token).length > 0
      ? Object.freeze({ ...token, masked: true })
      : token,
  )
  const read: Context = { ...context, tokens }
  return tokens.flatMap((_, index) =>
    person[index] === true && COMMA_GAP.test(gap(read, index))
      ? namesListedFrom(read, index + 1, person)
      : [],
  )
}

/** The names listed from `start` up to a masked name (", Oaklyn and [PERSON]"), else none. */
function namesListedFrom(
  context: Context,
  start: number,
  person: readonly boolean[],
): ReplyInputInterval[] {
  const listed: ReplyInputInterval[] = []
  let at = start
  for (let names = 0; names < MAX_LISTED_NAMES; names += 1) {
    const name = nameFrom(context, at, true)
    if (name === null) return []
    listed.push(name.interval)
    const last = name.lastToken
    const joined = joinedNameStart(context, last)
    if (joined >= 0) return person[joined] === true ? listed : []
    if (!COMMA_GAP.test(gap(context, last))) return []
    const next = last + 1
    if (person[next] === true) return listed
    // An Oxford comma: ", and [PERSON]".
    if (
      CONJUNCTIONS.has(context.tokens[next]?.skeleton ?? '') &&
      WHITESPACE_GAP.test(gap(context, next))
    )
      return person[next + 1] === true ? listed : []
    at = next
  }
  return []
}
