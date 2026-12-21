import type { WrittenScenario } from '../reply/reply-scenario-cases'
import {
  MIN_REPLY_LANGUAGE_LETTERS_V1,
  parseCanonicalReplyLanguageTag,
} from '../reply-language-catalogue'
import {
  LOCAL_REPLY_CATALOGUE,
  normalizePhrase,
  type LocalReplyCatalogue,
  type LocalReplyOpening,
  type LocalReplyOrder,
  type LocalReplyRegister,
  type LocalWording,
  type RatingWording,
} from './local-reply-catalogue'
import {
  BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
  isBuiltinReplyVoiceLanguageGroup,
  type BuiltinReplyVoiceLanguageGroup,
} from './reply-voice-language-groups'
import { firstNameForGreeting } from './reviewer-first-name'
import type { BodyStyle } from './scenario-settings'

export type LocalBodyRoute = 'phrase' | 'rating' | 'fallback'

export type ShortPhraseMatch = Readonly<{
  id: string
  case: WrittenScenario
  sourceLanguage: BuiltinReplyVoiceLanguageGroup
}>

export type LocalBodyInput = Readonly<{
  route: LocalBodyRoute
  /** Only local illustrations may use copy awaiting review. */
  illustration?: boolean
  rating: number
  /** Full reply tag; the result keeps it, lookups use its language group. */
  languageTag: string
  /** Null for a rating; the decided case for a fallback; optional check for a phrase. */
  scenario: WrittenScenario | null
  /** Already resolved, including any one-time tone and the applicable length. */
  style: BodyStyle
  /** The guest's whole text on the phrase route. It is matched again here. */
  phrase?: string
  /** Rotation starts after this wording when the style asks for variety. */
  previousId?: string
  /**
   * Leave out when the property places no name in the sentence. Otherwise pass the
   * guarded first name, or null when there is none: a reviewed named pattern is then
   * preferred and its unnamed equivalent is used unless the name is safe and fits.
   */
  firstName?: string | null
  /** Revalidates one exact wording instead of choosing. */
  wordingId?: string
}>

export type LocalBodyUnavailableReason =
  | 'invalid_request'
  | 'language_unavailable'
  | 'phrase_not_recognised'
  | 'case_mismatch'
  | 'no_wording'
  | 'wording_unavailable'
  | `${LocalBodyRoute}_opening_unavailable`
  | `${LocalBodyRoute}_style_unavailable`

export type LocalBodyResult =
  | Readonly<{
      status: 'ready'
      id: string
      revision: number
      body: string
      languageTag: string
    }>
  | Readonly<{ status: 'unavailable'; reason: LocalBodyUnavailableReason }>

type Candidate = Readonly<{
  id: string
  revision: number
  wording: LocalWording
  registers: readonly LocalReplyRegister[]
  openings: readonly LocalReplyOpening[]
  detail: BodyStyle['detail'] | null
  order: LocalReplyOrder | null
}>
type Option = Readonly<{
  id: string
  revision: number
  body: string
  fromNamedPattern: boolean
}>

const WORD = /\p{Letter}[\p{Letter}\p{Mark}'’_-]*/gu
const LETTER = /\p{Letter}/gu

/** Counts words in a body alone; a contraction or hyphenated word counts once. */
export function bodyWordCount(text: string): number {
  return (text.match(WORD) ?? []).length
}

function validRating(rating: number): boolean {
  return Number.isInteger(rating) && rating >= 1 && rating <= 5
}

function validRange(min: number, max: number): boolean {
  return validRating(min) && validRating(max) && min <= max
}

/** The reviewed meaning of a whole short comment, or null when it is not exact and unambiguous. */
export function matchShortPhrase(
  text: string,
  catalogue: LocalReplyCatalogue = LOCAL_REPLY_CATALOGUE,
): ShortPhraseMatch | null {
  if ((text.match(LETTER) ?? []).length >= MIN_REPLY_LANGUAGE_LETTERS_V1) return null
  const matches = catalogue.phrases.flatMap((phrase) =>
    BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.filter((group) => {
      const input = normalizePhrase(text, group)
      return (
        input.length > 0 &&
        (phrase.forms[group] ?? []).some((form) => normalizePhrase(form, group) === input)
      )
    }).map((group) => ({ id: phrase.id, case: phrase.case, sourceLanguage: group })),
  )
  return matches.length === 1 ? matches[0]! : null
}

function validStyle(style: BodyStyle): boolean {
  const { min, max } = style.length
  return Number.isInteger(min) && Number.isInteger(max) && min >= 1 && min <= max
}

type Candidates =
  | Readonly<{ candidates: readonly Candidate[]; point: boolean }>
  | LocalBodyUnavailableReason

function candidatesFor(
  input: LocalBodyInput,
  group: BuiltinReplyVoiceLanguageGroup,
  catalogue: LocalReplyCatalogue,
): Candidates {
  const inLanguage = <
    T extends { text: Readonly<Partial<Record<string, LocalWording>>> },
  >(
    entries: readonly T[],
  ) =>
    entries.flatMap((entry) => {
      const wording = entry.text[group]
      return wording === undefined ||
        (!input.illustration && wording.review !== 'approved')
        ? []
        : [{ entry, wording }]
    })

  if (input.route === 'rating') {
    if (input.scenario !== null) return 'invalid_request'
    const bodies = catalogue.ratingBodies.filter((body) =>
      body.stars.includes(input.rating),
    )
    const candidates = inLanguage(bodies).map(({ entry, wording }) => ({
      ...entry,
      wording,
      detail: null,
      order: null,
    }))
    return { candidates, point: false }
  }
  if (input.route === 'fallback') {
    if (input.scenario === null) return 'invalid_request'
    const templates = catalogue.caseTemplates.filter(
      (entry) => entry.case === input.scenario,
    )
    const candidates = inLanguage(templates).map(({ entry, wording }) => ({
      ...entry,
      wording,
      detail: null,
    }))
    return { candidates, point: false }
  }
  if (input.phrase === undefined) return 'invalid_request'
  const match = matchShortPhrase(input.phrase, catalogue)
  if (match === null) return 'phrase_not_recognised'
  if (input.scenario !== null && input.scenario !== match.case) return 'case_mismatch'
  const phrase = catalogue.phrases.find((entry) => entry.id === match.id)
  const responses = catalogue.phraseResponses.filter(
    (entry) => entry.phrases.includes(match.id) && entry.stars.includes(input.rating),
  )
  const candidates = inLanguage(responses).map(({ entry, wording }) => ({
    ...entry,
    wording,
    order: null,
  }))
  return { candidates, point: phrase?.point ?? false }
}

/** Named only when the caller's name passes the same guard unchanged. */
function safeName(
  firstName: string | null | undefined,
  group: BuiltinReplyVoiceLanguageGroup,
): string | null {
  if (typeof firstName !== 'string') return null
  return firstNameForGreeting(firstName, group) === firstName ? firstName : null
}

function fitsLength(body: string, style: BodyStyle): boolean {
  const words = bodyWordCount(body)
  return words >= style.length.min && words <= style.length.max
}

function fitsShape(candidate: Candidate, style: BodyStyle, point: boolean): boolean {
  const detail =
    candidate.detail === null ||
    candidate.detail === style.detail ||
    // "Specific" adds a point only when the phrase has one to mention.
    (style.detail === 'specific' && !point && candidate.detail === 'brief')
  const order =
    candidate.order === null || style.order === null || candidate.order === style.order
  return (
    detail && order && candidate.registers.some((register) => register === style.register)
  )
}

function optionFor(
  candidate: Candidate,
  style: BodyStyle,
  name: string | null,
): Option | null {
  const { named, text } = candidate.wording
  if (named !== null && name !== null) {
    const body = named.replace('{first_name}', name)
    if (fitsLength(body, style)) {
      return {
        id: candidate.id,
        revision: candidate.revision,
        body,
        fromNamedPattern: true,
      }
    }
  }
  if (!fitsLength(text, style)) return null
  return {
    id: candidate.id,
    revision: candidate.revision,
    body: text,
    fromNamedPattern: named !== null,
  }
}

function rotate(options: readonly Option[], input: LocalBodyInput): Option {
  if (!input.style.variety || input.previousId === undefined) return options[0]!
  const previous = options.findIndex((option) => option.id === input.previousId)
  return options[(previous + 1) % options.length]!
}

/**
 * Chooses one reviewed local body for a rating, a recognised short phrase or the
 * checked template for a decided case. It never relaxes a setting to find a match.
 */
export function chooseLocalBody(
  input: LocalBodyInput,
  catalogue: LocalReplyCatalogue = LOCAL_REPLY_CATALOGUE,
): LocalBodyResult {
  const unavailable = (reason: LocalBodyUnavailableReason): LocalBodyResult => ({
    status: 'unavailable',
    reason,
  })
  if (!validRating(input.rating) || !validStyle(input.style)) {
    return unavailable('invalid_request')
  }
  const language = parseCanonicalReplyLanguageTag(input.languageTag)
  if (language === null || !isBuiltinReplyVoiceLanguageGroup(language.templateGroup)) {
    return unavailable('language_unavailable')
  }
  const group = language.templateGroup
  const found = candidatesFor(input, group, catalogue)
  if (typeof found === 'string') return unavailable(found)
  if (found.candidates.length === 0) return unavailable('no_wording')

  const { style } = input
  const name = safeName(input.firstName, group)
  const shaped = found.candidates.filter((candidate) =>
    fitsShape(candidate, style, found.point),
  )
  const options = shaped
    .filter((candidate) => candidate.openings.includes(style.opening))
    .flatMap((candidate) => optionFor(candidate, style, name) ?? [])
  if (options.length === 0) {
    const openingOnly = shaped.some(
      (candidate) => optionFor(candidate, style, name) !== null,
    )
    return unavailable(
      openingOnly
        ? `${input.route}_opening_unavailable`
        : `${input.route}_style_unavailable`,
    )
  }

  const placed =
    input.firstName === undefined
      ? []
      : options.filter((option) => option.fromNamedPattern)
  const pool = placed.length > 0 ? placed : options
  const chosen =
    input.wordingId === undefined
      ? rotate(pool, input)
      : pool.find((option) => option.id === input.wordingId)
  if (chosen === undefined) return unavailable('wording_unavailable')
  return {
    status: 'ready',
    id: chosen.id,
    revision: chosen.revision,
    body: chosen.body,
    languageTag: language.tag,
  }
}

function normalizeWording(text: string): string {
  return text.normalize('NFC').replaceAll('’', "'").replaceAll(/\s+/gu, ' ').trim()
}

/** Reviewed neutral rating bodies valid at every star from `starsMin` to `starsMax`. */
export function ratingWordingChoices(
  languageGroup: string,
  starsMin: number,
  starsMax: number,
): readonly string[] {
  if (
    !isBuiltinReplyVoiceLanguageGroup(languageGroup) ||
    !validRange(starsMin, starsMax)
  ) {
    return []
  }
  const stars = Array.from(
    { length: starsMax - starsMin + 1 },
    (_, index) => starsMin + index,
  )
  const texts = LOCAL_REPLY_CATALOGUE.ratingBodies
    .filter((body) => stars.every((star) => body.stars.includes(star)))
    .flatMap((body) => {
      const value = body.text[languageGroup]
      return value?.review === 'approved' ? value.text : []
    })
  return [...new Set(texts)]
}

/** Whether a manual star-only body is one of the reviewed choices for the whole range. */
export function ratingWordingAllowed(
  body: string,
  languageGroup: string,
  starsMin: number,
  starsMax: number,
): boolean {
  const wanted = normalizeWording(body)
  return ratingWordingChoices(languageGroup, starsMin, starsMax).some(
    (choice) => normalizeWording(choice) === wanted,
  )
}

function partsFor(
  entries: readonly RatingWording[],
  group: BuiltinReplyVoiceLanguageGroup,
  rating: number,
  illustration: boolean,
): readonly string[] {
  return entries
    .filter((entry) => entry.stars.includes(rating))
    .flatMap((entry) => {
      const value = entry.text[group]
      return value && (illustration || value.review === 'approved') ? value.text : []
    })
}

/**
 * Reviewed contact invitations and optional closings for a rating with no text.
 * Invitations keep their `{contact}` slot for the assembler to fill.
 */
export function ratingOuterPhrases(
  languageGroup: BuiltinReplyVoiceLanguageGroup,
  rating: number,
  illustration = false,
): Readonly<{ invitations: readonly string[]; closings: readonly string[] }> {
  if (!validRating(rating)) return { invitations: [], closings: [] }
  return {
    invitations: partsFor(
      LOCAL_REPLY_CATALOGUE.invitations,
      languageGroup,
      rating,
      illustration,
    ),
    closings: partsFor(
      LOCAL_REPLY_CATALOGUE.closings,
      languageGroup,
      rating,
      illustration,
    ),
  }
}
