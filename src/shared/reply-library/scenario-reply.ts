import { replyCommentProblem } from '../google-provider-control/reply-comment'
import {
  bodyWordCount,
  chooseLocalBody,
  ratingWordingAllowed,
  type LocalBodyUnavailableReason,
} from './local-replies'
import { expandReplyBody } from './render-reply'
import { checkReplyText } from './reply-checks'
import {
  buildScenarioParts,
  inSentenceName,
  safeContact,
  type ScenarioParts,
  type ScenarioRenderInput,
} from './scenario-reply-parts'
import { isWrittenScenario } from './scenario-settings'

export type { ScenarioParts, ScenarioRenderInput } from './scenario-reply-parts'

export type ScenarioReplyInput = ScenarioRenderInput &
  (
    | { route: 'written' | 'library'; body: string }
    | {
        route: 'rating' | 'phrase' | 'fallback'
        phrase?: string
        previousId?: string
        wordingId?: string
      }
  )

export type ScenarioReplyResult =
  | {
      status: 'ready'
      text: string
      body: string
      languageTag: string
      parts: ScenarioParts
      wordingId: string | null
    }
  | { status: 'unavailable'; reason: string }

type LocalRouteInput = ScenarioRenderInput & {
  route: 'rating' | 'phrase' | 'fallback'
  phrase?: string
  previousId?: string
  wordingId?: string
}

type ChosenBody =
  | { status: 'ready'; body: string; wordingId: string | null; bodyOnly: boolean }
  | { status: 'unavailable'; reason: string }

const NO_PARTS: ScenarioParts = {
  greeting: null,
  contact: null,
  closing: null,
  signature: null,
  emoji: null,
}
const PLACEHOLDER = /[{}]/u
const EMOJI = /\p{Extended_Pictographic}/u

function unavailable(reason: string): { status: 'unavailable'; reason: string } {
  return { status: 'unavailable', reason }
}

/** The greeting, contact line, closing, signature and emoji this case allows. */
export function scenarioParts(input: ScenarioRenderInput): ScenarioParts {
  return buildScenarioParts(input)
}

function expanded(input: ScenarioRenderInput, body: string): string {
  return expandReplyBody({
    body,
    languageGroup: input.resolved.languageGroup,
    voice: input.voice,
  }).trim()
}

function writtenBody(input: ScenarioRenderInput, body: string): ChosenBody {
  const text = expanded(input, body)
  if (text.length === 0) return unavailable('The reply needs some wording.')
  if (PLACEHOLDER.test(text))
    return unavailable('Fill in or remove every field in the wording first.')
  const { min, max } = input.resolved.style.length
  const words = bodyWordCount(text)
  if (words < min || words > max)
    return unavailable(`Use between ${min} and ${max} words for this kind of review.`)
  return { status: 'ready', body: text, wordingId: null, bodyOnly: false }
}

function libraryBody(input: ScenarioRenderInput, body: string): ChosenBody {
  const { resolved } = input
  if (isWrittenScenario(resolved.scope.scenario)) {
    // A deliberate written choice loads just its body; manual fields stay visible.
    const text = expanded(input, body)
    return text.length === 0
      ? unavailable('The saved reply has no wording.')
      : { status: 'ready', body: text, wordingId: null, bodyOnly: true }
  }
  const text = body.trim()
  if (
    !ratingWordingAllowed(text, resolved.languageGroup, resolved.rating, resolved.rating)
  )
    return unavailable(
      'This saved reply does not suit a rating without a written review.',
    )
  return { status: 'ready', body: text, wordingId: null, bodyOnly: false }
}

const LOCAL_REASONS: Partial<Record<LocalBodyUnavailableReason, string>> = {
  invalid_request: 'This reply cannot be prepared from these settings.',
  language_unavailable: 'No reviewed wording exists in this language.',
  phrase_not_recognised: 'The customer’s words do not match a reviewed short reply.',
  case_mismatch: 'This reply does not match the kind of review.',
  wording_unavailable: 'The chosen wording is no longer available.',
}

/** Plain words for an admin when the local catalogue has no wording to offer. */
function localReason(reason: LocalBodyUnavailableReason): string {
  if (reason.endsWith('_opening_unavailable'))
    return 'No reviewed wording starts with the chosen opening.'
  if (reason.endsWith('_style_unavailable'))
    return 'No reviewed wording fits the chosen style and length.'
  return LOCAL_REASONS[reason] ?? 'No reviewed wording fits this reply.'
}

function localBody(input: LocalRouteInput): ChosenBody {
  const { resolved } = input
  const scenario = isWrittenScenario(resolved.scope.scenario)
    ? resolved.scope.scenario
    : null
  if ((input.route === 'rating') !== (scenario === null))
    return unavailable('This reply does not match the kind of review.')
  const chosen = chooseLocalBody({
    ...(input.illustration ? { illustration: true } : {}),
    route: input.route,
    rating: resolved.rating,
    languageTag: resolved.languageTag,
    scenario,
    style: resolved.style,
    // Only an in-sentence placement asks for a named line; null then picks its unnamed twin.
    ...(resolved.namePlacement === 'in_sentence'
      ? { firstName: inSentenceName(input) }
      : {}),
    ...(input.phrase === undefined ? {} : { phrase: input.phrase }),
    ...(input.previousId === undefined ? {} : { previousId: input.previousId }),
    ...(input.wordingId === undefined ? {} : { wordingId: input.wordingId }),
  })
  if (chosen.status !== 'ready') return unavailable(localReason(chosen.reason))
  if (chosen.languageTag !== resolved.languageTag)
    return unavailable('No reviewed wording exists in this language.')
  if (input.wordingId !== undefined && chosen.id !== input.wordingId)
    return unavailable('The chosen wording is no longer available.')
  const text = chosen.body.trim()
  if (text.length === 0 || PLACEHOLDER.test(text))
    return unavailable('No reviewed wording fits this reply.')
  return { status: 'ready', body: text, wordingId: chosen.id, bodyOnly: false }
}

function chooseBody(input: ScenarioReplyInput): ChosenBody {
  if (!('body' in input)) return localBody(input)
  if (input.route === 'library') return libraryBody(input, input.body)
  if (!isWrittenScenario(input.resolved.scope.scenario))
    return unavailable('This reply does not match the kind of review.')
  return writtenBody(input, input.body)
}

function sameText(text: string): string {
  return text
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replaceAll(/[\p{P}\p{S}\s]+/gu, ' ')
    .trim()
}

// Match whole expressions, including a thank-you later in a multi-sentence
// body. A distinct closing, contact invitation or signature stays in place.
const gratitude =
  /(?:^| )(?:thank you|thanks|we (?:really )?appreciate|we (?:are|re) grateful|(?:muchas )?gracias|(?:(?:le|les) )?agradecemos|благодарим|благодаря|много ценим)(?: |$)/u

/** Keeps one copy of each part and drops a contact line or closing the body already says. */
function keptParts(
  confirmedContact: string | null,
  body: string,
  parts: ScenarioParts,
): ScenarioParts {
  const bodyText = sameText(body)
  const contact = safeContact(confirmedContact)
  const repeats = (part: string | null) =>
    part !== null && sameText(part).length > 0 && bodyText.includes(sameText(part))
  const contactRepeated =
    parts.contact !== null &&
    (repeats(parts.contact) || (contact !== null && body.includes(contact)))
  const closing =
    (parts.closing !== null &&
      gratitude.test(bodyText) &&
      gratitude.exec(sameText(parts.closing))?.index === 0) ||
    repeats(parts.closing) ||
    (parts.closing !== null &&
      [parts.greeting, contactRepeated ? null : parts.contact].some(
        (other) => other !== null && sameText(other) === sameText(parts.closing!),
      ))
      ? null
      : parts.closing
  return {
    greeting: parts.greeting,
    contact: contactRepeated ? null : parts.contact,
    closing,
    signature: parts.signature,
    emoji: EMOJI.test(body) ? null : parts.emoji,
  }
}

function assemble(body: string, parts: ScenarioParts): string {
  const emoji = parts.emoji === null ? '' : ` ${parts.emoji}`
  const sections = [
    parts.greeting,
    parts.closing === null ? `${body}${emoji}` : body,
    parts.contact,
    parts.closing === null ? null : `${parts.closing}${emoji}`,
    parts.signature,
  ]
  return sections
    .filter((section): section is string => section !== null && section.trim().length > 0)
    .join('\n\n')
}

/** A checked provider body contains no contact value or placeholders.
 * Assemble with only the pre-selected local parts in the in-process lease. */
export function assembleWriterReply(body: string, selected: ScenarioParts) {
  const parts = keptParts(null, body, selected)
  const text = assemble(body, parts)
  const start = parts.greeting === null ? 0 : Array.from(parts.greeting).length + 2
  return { text, parts, range: { start, end: start + Array.from(body).length } }
}

function finalProblem(input: ScenarioRenderInput, text: string): string | null {
  const { resolved } = input
  if (replyCommentProblem(text) !== null)
    return 'Google would not accept this reply text.'
  const { blocks } = checkReplyText({
    text,
    kind: 'final_reply',
    rating: resolved.rating,
    reviewKind: isWrittenScenario(resolved.scope.scenario) ? 'text' : 'rating_only',
    languageGroup: resolved.languageGroup,
    privacyMode: input.voice.privacyMode.value,
    emojiAllowed: resolved.emojiMode === 'positive' && resolved.allowCelebration,
  })
  return blocks[0]?.message ?? null
}

/** The complete reply for one resolved case, or why it cannot be written here. */
export function renderScenarioReply(input: ScenarioReplyInput): ScenarioReplyResult {
  const chosen = chooseBody(input)
  if (chosen.status !== 'ready') return chosen
  const parts = chosen.bodyOnly
    ? NO_PARTS
    : keptParts(input.resolved.contact, chosen.body, scenarioParts(input))
  const text = chosen.bodyOnly ? chosen.body : assemble(chosen.body, parts)
  const problem = finalProblem(input, text)
  if (problem !== null) return unavailable(problem)
  return {
    status: 'ready',
    text,
    body: chosen.body,
    languageTag: input.resolved.languageTag,
    parts,
    wordingId: chosen.wordingId,
  }
}
