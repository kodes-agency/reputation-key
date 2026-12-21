import { digestOf } from '../ai-operation/ai-digest'
import {
  AI_REVIEW_SOURCE_CONTRACT_VERSION,
  MAX_AI_REVIEW_SENTENCES_V1,
  type CanonicalAiReviewSentence,
  canonicalizeRawAiReviewSentences,
  canonicalizeRawAiReviewSource,
} from '../ai-review-source/ai-review-source-contract'
import { AI_SOURCE_CANONICALIZER_DIGEST_V1 } from '../ai-review-source/ai-source-profile'
import {
  REVIEW_SENTENCES_DIGEST,
  REVIEW_SENTENCES_VERSION,
} from '../ai-review-source/review-sentences'
import {
  AI_REDACTION_PROFILE_DIGEST,
  AI_REDACTION_PROFILE_VERSION,
  redactAiReviewSentences,
  redactAiReviewText,
} from './ai-deterministic-redactor'
import {
  AI_STRUCTURED_MARKER_DETECTORS_DIGEST,
  AI_STRUCTURED_MARKER_DETECTORS_VERSION,
} from './ai-structured-marker-detectors'
import {
  findCueIntervals,
  type CueOptions,
  type ReplyInputLanguage,
} from './reply-input-redaction-cues'
import {
  compileReplyInputIdentities,
  findIdentityMatches,
  MAX_REPLY_INPUT_IDENTITIES,
  MAX_REPLY_INPUT_IDENTITY_LENGTH,
  type CompiledReplyInputIdentities,
} from './reply-input-redaction-identities'
import * as lexicon from './reply-input-redaction-lexicon'
import {
  capitalisationIsReliable,
  comparableRendering,
  countPlaceholders,
  countProse,
  mergeIntervals,
  renderSentences,
  renderWhole,
} from './reply-input-redaction-text'

// The guest source of the new reply operations (reply-scenario-v1 and
// reply-suggestion-v3): the original written review, numbered by
// review-sentences-v1 before anything is removed, redacted by the shared
// deterministic redactor and then by this profile's own checks for known
// identities, residual names, spelled-out contacts and raw identifiers.
//
// It is independent of the v2 drafting and Guest voice redaction: neither calls
// it, and it pins the shared family it builds on, so a change there refuses these
// operations until this profile is reviewed again. Every failure is a refusal
// with a fixed reason and nothing from the input; it never throws and never logs.

export const REPLY_INPUT_REDACTION_VERSION = 'reply-input-redaction-v1' as const

/** The supported reply languages and the one script each is written in. */
const LANGUAGE_SCRIPTS = Object.freeze({ en: 'Latn', es: 'Latn', bg: 'Cyrl' } as const)
const REGION_SUBTAG = /^(?:[A-Z]{2}|\d{3})$/u
const COUNTRY_CODE = /^[A-Z]{2}$/u
const MAX_MASKED_SPANS = 64
const MAX_MASKED_SHARE_NUMERATOR = 3
const MAX_MASKED_SHARE_DENOMINATOR = 5

/** The reviewed shared family. A drift in any pin refuses every request. */
const DEPENDENCY_PINS = Object.freeze({
  sourceContract: 'ai-source-v1',
  sourceCanonicalizerDigest:
    'b1bc2fefc65ac62fd46dbc6e834c5043792dc287a8f49696ffa413302b0b9d49',
  segmenterVersion: 'review-sentences-v1',
  segmenterDigest: 'b7e81ba1117905c6ef567418dba1696af46fa11ab0b2a87c33100214b8fc451a',
  redactorVersion: 'gbp-review-global-v1',
  redactorDigest: '6596406117004bce574f309c39ea4eba81f4856a08722a0f4b5fb09b6832702a',
  detectorVersion: 'structured-marker-detectors-v1',
  detectorDigest: 'b1b9fb7cd70cf6c1216cff2771fb50623c10602db9029efc8580dd8af879fe6f',
})

const REPLY_INPUT_REDACTION_BLOCK_REASONS = Object.freeze([
  'profile_mismatch',
  'language_unsupported',
  'country_invalid',
  'identities_invalid',
  'source_invalid',
  'no_written_text',
  'source_mismatch',
  'base_redaction_blocked',
  'redaction_disagreement',
  'ambiguous_name',
  'no_usable_text',
  'redaction_limit_exceeded',
  'redaction_unstable',
  'identity_residual',
  'redaction_unavailable',
] as const)

export type ReplyInputRedactionBlockReason =
  (typeof REPLY_INPUT_REDACTION_BLOCK_REASONS)[number]

// A provider path is private even if none of its components are in the
// property's directory. Match raw and percent-escaped separators.
const SOURCE_PATH = /\b(?:accounts|locations|reviews)(?:\/|%2f)[\p{L}\p{N}]/iu
const PROFILE_MANIFEST = Object.freeze({
  version: REPLY_INPUT_REDACTION_VERSION,
  dependencies: DEPENDENCY_PINS,
  evidence: 'require-original-canonical-lines-v1',
  staffNames: 'caller-keeps-names-after-job-titles-and-thanks-but-not-sign-offs-v5',
  titledNames: 'everyday-words-after-titles-are-names-but-a-business-noun-ends-them-v2',
  familyNames:
    'possessed-family-words-introduce-listed-names-but-not-occasions-or-things-v3',
  familyNameMentions:
    'a-family-members-first-name-is-masked-at-every-capitalised-mention-and-a-listed-unambiguous-one-in-lower-case-where-no-article-or-modified-noun-makes-it-a-word-unless-a-place-name-or-an-everyday-word-at-a-sentence-start-or-after-a-subject-pronoun-but-the-persons-own-place-is-masked-added-to-unchanged-privacy-masks-v4',
  familyNameConjunct:
    'privacy-only-unlisted-family-repeat-and-single-capitalised-name-v1',
  givenNames: 'privacy-mode-masks-common-given-names-and-names-listed-between-them-v5',
  forbiddenSourcePath: SOURCE_PATH.toString(),
  languages: LANGUAGE_SCRIPTS,
  limits: {
    maximumIdentities: MAX_REPLY_INPUT_IDENTITIES,
    maximumIdentityLength: MAX_REPLY_INPUT_IDENTITY_LENGTH,
    maximumMaskedSpans: MAX_MASKED_SPANS,
    maximumMaskedShareNumerator: MAX_MASKED_SHARE_NUMERATOR,
    maximumMaskedShareDenominator: MAX_MASKED_SHARE_DENOMINATOR,
  },
  placeholders: ['[PERSON]', '[CONTACT]', '[IDENTIFIER]'],
  lexicon: {
    abbreviatedTitles: lexicon.ABBREVIATED_TITLES,
    fullTitles: lexicon.FULL_TITLES,
    titledNameStopWords: lexicon.TITLED_NAME_STOP_WORDS,
    roleWords: lexicon.ROLE_WORDS,
    roleAbbreviations: lexicon.ROLE_ABBREVIATIONS,
    roleStems: lexicon.ROLE_STEMS,
    personWords: lexicon.PERSON_WORDS,
    personStems: lexicon.PERSON_STEMS,
    roleDeterminers: lexicon.ROLE_DETERMINERS,
    nameConjunctions: lexicon.NAME_CONJUNCTIONS,
    familyWords: lexicon.FAMILY_WORDS,
    familyPhrases: lexicon.FAMILY_PHRASES,
    familyAcronyms: lexicon.FAMILY_ACRONYMS,
    myOnlyFamilyWords: lexicon.MY_ONLY_FAMILY_WORDS,
    firstPersonFamilyWords: lexicon.FIRST_PERSON_FAMILY_WORDS,
    firstPersonPossessives: lexicon.FIRST_PERSON_POSSESSIVES,
    familyPrefixes: lexicon.FAMILY_PREFIXES,
    familyPossessives: lexicon.FAMILY_POSSESSIVES,
    calendarWords: lexicon.CALENDAR_WORDS,
    occasionWords: lexicon.OCCASION_WORDS,
    givingVerbs: lexicon.GIVING_VERBS,
    nameFollowingWords: lexicon.NAME_FOLLOWING_WORDS,
    holidayTails: lexicon.HOLIDAY_TAILS,
    familySuffix: lexicon.FAMILY_SUFFIX,
    familyClitics: lexicon.FAMILY_CLITICS,
    gratitudeCues: lexicon.GRATITUDE_CUES,
    signOffCues: lexicon.SIGN_OFF_CUES,
    signOffEndings: lexicon.SIGN_OFF_ENDINGS,
    hometownLeads: lexicon.HOMETOWN_LEADS,
    capitalisedNameCues: lexicon.CAPITALISED_NAME_CUES,
    explicitNameCues: lexicon.EXPLICIT_NAME_CUES,
    contactCueWords: lexicon.CONTACT_CUE_WORDS,
    contactCueStems: lexicon.CONTACT_CUE_STEMS,
    socialCueWords: lexicon.SOCIAL_CUE_WORDS,
    socialConnectors: lexicon.SOCIAL_CONNECTORS,
    emailAtWords: lexicon.EMAIL_AT_WORDS,
    emailDotWords: lexicon.EMAIL_DOT_WORDS,
    emailTopLevelDomains: lexicon.EMAIL_TOP_LEVEL_DOMAINS,
    functionWords: lexicon.FUNCTION_WORDS,
    genericWords: lexicon.GENERIC_WORDS,
    givenNames: lexicon.GIVEN_NAMES,
    bulgarianGivenNames: lexicon.BULGARIAN_GIVEN_NAMES,
    ambiguousGivenNames: lexicon.AMBIGUOUS_GIVEN_NAMES,
    sentenceStartNameCues: lexicon.SENTENCE_START_NAME_CUES,
    sentenceStartAdverbs: lexicon.SENTENCE_START_ADVERBS,
    sentenceStartWordSenses: lexicon.SENTENCE_START_WORD_SENSES,
    pluralNounFollowers: lexicon.PLURAL_NOUN_FOLLOWERS,
    subjectPronouns: lexicon.SUBJECT_PRONOUNS,
    placePrepositions: lexicon.PLACE_PREPOSITIONS,
    placeGivenNames: lexicon.PLACE_GIVEN_NAMES,
    townLeads: lexicon.TOWN_LEADS,
    townFollowers: lexicon.TOWN_FOLLOWERS,
    originPrepositions: lexicon.ORIGIN_PREPOSITIONS,
    townJourneyWords: lexicon.TOWN_JOURNEY_WORDS,
    journeyParticles: lexicon.JOURNEY_PARTICLES,
    usStates: lexicon.US_STATES,
    usStateCodes: lexicon.US_STATE_CODES,
    thingDeterminers: lexicon.THING_DETERMINERS,
    placePrefixes: lexicon.PLACE_PREFIXES,
    placeWords: lexicon.PLACE_WORDS,
    cyrillicToLatin: lexicon.CYRILLIC_TO_LATIN,
    skeletonVariants: lexicon.SKELETON_VARIANTS,
  },
  reasons: REPLY_INPUT_REDACTION_BLOCK_REASONS,
})

export const REPLY_INPUT_REDACTION_DIGEST = digestOf(
  'repkey-reply-input-redaction-profile-v1\0',
  PROFILE_MANIFEST,
)

export type ReplyInputRedactionInput = Readonly<{
  /** The original written guest text, before any translation. */
  text: string
  /** Required with identity-minimised, flattened text. Raw text is split only once. */
  sentences?: readonly CanonicalAiReviewSentence[]
  /** ISO 3166-1 alpha-2 country the phone scanner reads numbers for. */
  countryCode: string
  /** Canonical tag of a supported reply language: en-Latn-US, es-Latn, bg-Cyrl. */
  languageCode: string
  /** Every name, business, contact and raw ID known locally, as plain literals. */
  identities: readonly string[]
  /**
   * True only outside privacy mode: a name a staff job title or thanks introduce
   * ("Coach Tess", "Carlos, our waiter", "Thank you Maria!") is kept, as the live
   * replies keep it. Names after Mr., Ms., Miss or Dr., after people and family
   * words, after requests and naming phrases, a sign-off after thanks that ends
   * the review ("Thanks, Jennifer"), every other mention of a name a family word
   * introduced ("my son Theo … Theo now calls it"), and every known
   * identity are masked whatever this says.
   */
  keepStaffNames?: boolean
  /**
   * True only in privacy mode: a common given name is masked wherever it stands
   * ("Linda at the front desk"). It overrides `keepStaffNames`.
   */
  maskGivenNames?: boolean
}>

/** The name rules for a business: staff names kept outside privacy mode, given names masked in it. */
export function replyInputNameFlags(
  privacyMode: boolean,
): Readonly<{ keepStaffNames?: true; maskGivenNames?: true }> {
  return privacyMode === false ? { keepStaffNames: true } : { maskGivenNames: true }
}

export type ReplyInputSentence = Readonly<{ n: number; text: string }>

export type ReplyInputRedactionResult =
  | Readonly<{ status: 'redacted'; sentences: readonly ReplyInputSentence[] }>
  | Readonly<{ status: 'blocked'; reason: ReplyInputRedactionBlockReason }>

type Blocked = Extract<ReplyInputRedactionResult, { status: 'blocked' }>

const blocked = (reason: ReplyInputRedactionBlockReason): Blocked =>
  Object.freeze({ status: 'blocked' as const, reason })

function dependenciesArePinned(): boolean {
  return (
    AI_REVIEW_SOURCE_CONTRACT_VERSION === DEPENDENCY_PINS.sourceContract &&
    AI_SOURCE_CANONICALIZER_DIGEST_V1 === DEPENDENCY_PINS.sourceCanonicalizerDigest &&
    REVIEW_SENTENCES_VERSION === DEPENDENCY_PINS.segmenterVersion &&
    REVIEW_SENTENCES_DIGEST === DEPENDENCY_PINS.segmenterDigest &&
    AI_REDACTION_PROFILE_VERSION === DEPENDENCY_PINS.redactorVersion &&
    AI_REDACTION_PROFILE_DIGEST === DEPENDENCY_PINS.redactorDigest &&
    AI_STRUCTURED_MARKER_DETECTORS_VERSION === DEPENDENCY_PINS.detectorVersion &&
    AI_STRUCTURED_MARKER_DETECTORS_DIGEST === DEPENDENCY_PINS.detectorDigest
  )
}

function isSupportedLanguage(languageCode: unknown): boolean {
  if (typeof languageCode !== 'string') return false
  const [language, script, region, ...rest] = languageCode.split('-')
  if (!Object.hasOwn(LANGUAGE_SCRIPTS, language ?? '') || rest.length > 0) return false
  return (
    LANGUAGE_SCRIPTS[language as keyof typeof LANGUAGE_SCRIPTS] === script &&
    (region === undefined || REGION_SUBTAG.test(region))
  )
}

type Canonical = Readonly<{ whole: string; sentences: readonly string[] }>

/** The whole canonical text and its review-sentences-v1 segments, or null if refused. */
function canonicalize(text: string): Canonical | null {
  const raw = {
    text,
    rating: 5,
    languageCode: null,
    reviewedAtEpochMillis: 0,
    reviewerDisplayName: null,
  }
  try {
    const whole = canonicalizeRawAiReviewSource(raw).text ?? ''
    const sentences = canonicalizeRawAiReviewSentences(raw).map(
      (sentence) => sentence.text,
    )
    return { whole, sentences }
  } catch {
    return null
  }
}

/** The shared deterministic redaction of both renderings, required to agree. */
function baseRedaction(
  source: Canonical,
  countryCode: string,
): Canonical | ReplyInputRedactionBlockReason {
  const profile = {
    countryCode,
    expectedRedactionProfileVersion: AI_REDACTION_PROFILE_VERSION,
    expectedRedactionProfileDigest: AI_REDACTION_PROFILE_DIGEST,
    expectedDetectorProfileVersion: AI_STRUCTURED_MARKER_DETECTORS_VERSION,
    expectedDetectorProfileDigest: AI_STRUCTURED_MARKER_DETECTORS_DIGEST,
  }
  const whole = redactAiReviewText({ text: source.whole, ...profile })
  const sentences = redactAiReviewSentences({ sentences: source.sentences, ...profile })
  if (whole.status !== 'redacted' || sentences.status !== 'redacted') {
    return 'base_redaction_blocked'
  }
  if (!renderingsAgree(whole.text, sentences.sentences)) return 'redaction_disagreement'
  return { whole: whole.text, sentences: sentences.sentences }
}

function renderingsAgree(whole: string, sentences: readonly string[]): boolean {
  return comparableRendering(whole) === comparableRendering(sentences.join(' '))
}

/** Both trusted source readers and the gateway reject missing evidence before
 * detecting language. A translation envelope cannot be separated after
 * canonicalisation has erased its delimiters. */
export function isNumberedReplyOriginal(
  text: string,
  sentences: readonly CanonicalAiReviewSentence[] | undefined,
): sentences is readonly CanonicalAiReviewSentence[] {
  return (
    !!sentences &&
    sentences.length > 0 &&
    sentences.length <= MAX_AI_REVIEW_SENTENCES_V1 &&
    !text.includes('(Translated by Google)') &&
    sentences.every(
      (piece, i) => piece.number === i + 1 && typeof piece.text === 'string',
    ) &&
    renderingsAgree(
      text,
      sentences.map((piece) => piece.text),
    )
  )
}

type Masking = Readonly<{
  intervals: ReturnType<typeof mergeIntervals>
  ambiguous: boolean
}>

function maskingOf(
  text: string,
  identities: CompiledReplyInputIdentities,
  reliableCapitals: boolean,
  names: CueOptions,
): Masking {
  const known = findIdentityMatches(text, identities)
  const cues = findCueIntervals(text, names)
  return {
    intervals: mergeIntervals(text, [...known.intervals, ...cues]),
    ambiguous: known.ambiguous && !reliableCapitals,
  }
}

/** This profile's masking of both renderings, required to agree. */
function profileRedaction(
  base: Canonical,
  identities: CompiledReplyInputIdentities,
  reliableCapitals: boolean,
  names: CueOptions,
): Canonical | ReplyInputRedactionBlockReason {
  const joined = base.sentences.join(' ')
  const sentenceMasking = maskingOf(joined, identities, reliableCapitals, names)
  const wholeMasking = maskingOf(base.whole, identities, reliableCapitals, names)
  if (sentenceMasking.ambiguous || wholeMasking.ambiguous) return 'ambiguous_name'
  const sentences = renderSentences(base.sentences, sentenceMasking.intervals)
  const whole = renderWhole(base.whole, wholeMasking.intervals)
  if (!renderingsAgree(whole, sentences)) return 'redaction_disagreement'
  return { whole, sentences }
}

/** The limits a redacted review must keep, and a second pass that must find nothing. */
function checkRedacted(
  source: Canonical,
  redacted: Canonical,
  identities: CompiledReplyInputIdentities,
  names: CueOptions,
): ReplyInputRedactionBlockReason | null {
  const remaining = countProse(redacted.whole)
  if (remaining.letters === 0) return 'no_usable_text'
  const original = countProse(source.whole).wordScalars
  const masked = original - remaining.wordScalars
  if (
    countPlaceholders(redacted.whole) > MAX_MASKED_SPANS ||
    masked * MAX_MASKED_SHARE_DENOMINATOR > original * MAX_MASKED_SHARE_NUMERATOR
  ) {
    return 'redaction_limit_exceeded'
  }
  // Each sentence is what the provider reads, so each is checked for a known
  // identity; the cues need the context across sentences the two renderings keep.
  const joined = redacted.sentences.join(' ')
  for (const rendering of [redacted.whole, joined, ...redacted.sentences]) {
    if (
      SOURCE_PATH.test(rendering) ||
      findIdentityMatches(rendering, identities).intervals.length > 0
    )
      return 'identity_residual'
  }
  if (
    findCueIntervals(redacted.whole, names).length > 0 ||
    findCueIntervals(joined, names).length > 0
  ) {
    return 'redaction_unstable'
  }
  return null
}

/**
 * The cue options for a request. Only an explicit true keeps staff names or
 * masks given names; masking given names wins over keeping staff names.
 */
function nameRules(input: ReplyInputRedactionInput): CueOptions {
  const language = input.languageCode.split('-')[0] as ReplyInputLanguage
  if (input.maskGivenNames !== true)
    return { keepStaffNames: input.keepStaffNames === true, language }
  return { givenNames: { language } }
}

function redactUnchecked(input: ReplyInputRedactionInput): ReplyInputRedactionResult {
  if (!dependenciesArePinned()) return blocked('profile_mismatch')
  if (!isSupportedLanguage(input.languageCode)) return blocked('language_unsupported')
  if (typeof input.countryCode !== 'string' || !COUNTRY_CODE.test(input.countryCode)) {
    return blocked('country_invalid')
  }
  const identities = compileReplyInputIdentities(input.identities)
  if (identities === null) return blocked('identities_invalid')
  if (typeof input.text !== 'string') return blocked('source_invalid')

  // The trusted read already canonicalised and masked the reviewer's name.
  // Re-canonicalising that text would escape [PERSON] and lose line breaks.
  if (
    input.sentences !== undefined &&
    !isNumberedReplyOriginal(input.text, input.sentences)
  )
    return blocked('source_mismatch')
  const source =
    input.sentences === undefined
      ? canonicalize(input.text)
      : { whole: input.text, sentences: input.sentences.map((piece) => piece.text) }
  if (source === null) return blocked('source_invalid')
  if (source.sentences.length === 0 || source.whole.trim().length === 0) {
    return blocked('no_written_text')
  }
  if (!renderingsAgree(source.whole, source.sentences)) return blocked('source_mismatch')

  const reliableCapitals = capitalisationIsReliable(source.sentences)
  const names = nameRules(input)
  const base = baseRedaction(source, input.countryCode)
  if (typeof base === 'string') return blocked(base)
  const redacted = profileRedaction(base, identities, reliableCapitals, names)
  if (typeof redacted === 'string') return blocked(redacted)
  const refusal = checkRedacted(source, redacted, identities, names)
  if (refusal !== null) return blocked(refusal)

  return Object.freeze({
    status: 'redacted' as const,
    sentences: Object.freeze(
      redacted.sentences.map((text, index) => Object.freeze({ n: index + 1, text })),
    ),
  })
}

/**
 * The numbered, redacted guest sentences the reply classifier and writer may
 * read, or a refusal. Sentence `n` is segment `n` of the original text under
 * review-sentences-v1 whatever was removed from it; a segment masking emptied of
 * prose keeps its number and its placeholders, so it supports no observation.
 */
export function redactReplyInput(
  input: ReplyInputRedactionInput,
): ReplyInputRedactionResult {
  try {
    return redactUnchecked(input)
  } catch {
    return blocked('redaction_unavailable')
  }
}

const JSON_ESCAPE = /\\(u[0-9a-fA-F]{4}|["\\/bfnrt])/gu
const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: ' ',
  f: ' ',
  n: ' ',
  r: ' ',
  t: ' ',
}
const MAX_NESTED_JSON_DEPTH = 3

function decodeJsonEscapes(value: string): string {
  return value
    .replace(JSON_ESCAPE, (_match, escape: string) =>
      escape.startsWith('u')
        ? String.fromCharCode(Number.parseInt(escape.slice(1), 16))
        : (SIMPLE_ESCAPES[escape] ?? ' '),
    )
    .toWellFormed()
}

function collectStrings(value: unknown, into: string[], depth: number): void {
  if (typeof value === 'string') {
    into.push(value)
    if (depth < MAX_NESTED_JSON_DEPTH && /^\s*[[{"]/u.test(value)) {
      try {
        collectStrings(JSON.parse(value), into, depth + 1)
      } catch {
        // Not JSON: the string itself is already collected.
      }
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, into, depth)
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      into.push(key)
      collectStrings(item, into, depth)
    }
  }
}

/** Every reading of a serialized payload a provider could decode: raw, unescaped and parsed. */
function payloadReadings(serialized: string): readonly string[] {
  const readings = [serialized, decodeJsonEscapes(serialized)]
  readings.push(decodeJsonEscapes(readings[1]!))
  try {
    const strings: string[] = []
    collectStrings(JSON.parse(serialized), strings, 0)
    for (const value of strings) readings.push(value, decodeJsonEscapes(value))
  } catch {
    // Not JSON: the raw and unescaped readings stand.
  }
  return readings.map((reading) => reading.normalize('NFKC'))
}

/**
 * The final outbound check: whether a serialized provider payload carries none of
 * the known identities, in the payload's raw bytes, after JSON unescaping, in any
 * parsed key or value, or in JSON nested inside a string. It finds what the
 * redaction would remove (a known name or a capitalised part of one, a contact,
 * an identifier, a phone number however separated), so schema text and reviewed
 * synthetic examples that name nobody known pass. It refuses when it cannot check.
 */
export function replyPayloadSafe(
  serialized: string,
  identities: readonly string[],
): boolean {
  try {
    if (typeof serialized !== 'string' || !serialized.isWellFormed()) return false
    const compiled = compileReplyInputIdentities(identities)
    if (compiled === null) return false
    return payloadReadings(serialized).every(
      (reading) =>
        !SOURCE_PATH.test(reading) &&
        (compiled.entries.length === 0 ||
          findIdentityMatches(reading, compiled).intervals.length === 0),
    )
  } catch {
    return false
  }
}
