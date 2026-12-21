import {
  CONTACT_CUE_STEMS,
  CONTACT_CUE_WORDS,
  EMAIL_AT_WORDS,
  EMAIL_DOT_WORDS,
  EMAIL_TOP_LEVEL_DOMAINS,
  SOCIAL_CONNECTORS,
  SOCIAL_CUE_WORDS,
} from './reply-input-redaction-lexicon'
import {
  digitRuns,
  gapAfter,
  skeletonOf,
  stemMatches,
  type ReplyInputInterval,
  type ReplyInputToken,
} from './reply-input-redaction-text'

// Contact detail and identifiers no caller can list: a spelled-out email
// address, a social handle, a phone number after a contact word, a booking code
// and a long run of digits.

type Context = Readonly<{ text: string; tokens: readonly ReplyInputToken[] }>

const toSet = (list: readonly string[]): ReadonlySet<string> =>
  new Set(list.map(skeletonOf))

const CONTACT_WORDS = toSet(CONTACT_CUE_WORDS)
const CONTACT_STEMS = CONTACT_CUE_STEMS.map(skeletonOf)
const SOCIAL = toSet(SOCIAL_CUE_WORDS)
const SOCIAL_LINKS = toSet(SOCIAL_CONNECTORS)
const AT_WORDS = toSet(EMAIL_AT_WORDS)
const DOT_WORDS = toSet(EMAIL_DOT_WORDS)
const TOP_LEVEL_DOMAINS = toSet(EMAIL_TOP_LEVEL_DOMAINS)
const UNIT_WORDS = toSet(
  'am pm h hr hrs min mins km m cm mm kg g x st nd rd th eur usd lv bgn k gb mb mbps'.split(
    ' ',
  ),
)

const CONTACT_LOOKAHEAD_TOKENS = 6
const MIN_CONTACT_DIGITS = 4
const MIN_IDENTIFIER_DIGITS = 7
const MIN_CODE_LENGTH = 6
const MIN_CODE_DIGITS = 3
const MIN_CODE_LETTERS = 2

const WHITESPACE_GAP = /^\s+$/u
const EMAIL_GAP = /^[\s[\]()"'“”«»]+$/u
const HANDLE_GAP = /^[._]$/u
const CODE_GAP = /^[-_/.#]$/u
const LETTER_RUN = /\p{L}+/gu
const LETTER = /\p{L}/gu
const DIGIT = /\p{Nd}/gu

const gap = (context: Context, index: number): string =>
  gapAfter(context.text, context.tokens, index) ?? ''

/** "jordan at gmail dot com", "maria.jose arroba gmail punto com", "ivan маймунка abv.bg". */
function spelledEmail(context: Context, at: number): ReplyInputInterval | null {
  const { tokens } = context
  if (
    at < 1 ||
    !EMAIL_GAP.test(gap(context, at - 1)) ||
    !EMAIL_GAP.test(gap(context, at))
  ) {
    return null
  }
  let start = at - 1
  while (
    start > 0 &&
    !tokens[start]!.masked &&
    HANDLE_GAP.test(gap(context, start - 1)) &&
    !tokens[start - 1]!.masked
  ) {
    start -= 1
  }
  let cursor = at + 1
  let end = -1
  while (tokens[cursor] !== undefined && !tokens[cursor]!.masked) {
    let next = -1
    if (gap(context, cursor) === '.') next = cursor + 1
    else if (
      DOT_WORDS.has(tokens[cursor + 1]?.skeleton ?? '') &&
      WHITESPACE_GAP.test(gap(context, cursor)) &&
      WHITESPACE_GAP.test(gap(context, cursor + 1))
    ) {
      next = cursor + 2
    }
    if (next < 0 || tokens[next] === undefined || tokens[next]!.masked) break
    if (TOP_LEVEL_DOMAINS.has(tokens[next]!.skeleton)) end = next
    cursor = next
  }
  if (end < 0) return null
  // A local part the shared redactor already replaced ("[CONTACT] arroba gmail
  // punto com") is absorbed with its placeholder, so no half of the address stays.
  const first = tokens[start]!
  return {
    start: first.masked ? first.start - 1 : first.start,
    end: tokens[end]!.end,
    placeholder: '[CONTACT]',
  }
}

/** "insta: jordan_b1", "IG @maria.photo", "my instagram is maria_ph0to". */
function socialHandle(context: Context, cue: number): ReplyInputInterval | null {
  let first = cue + 1
  let lead = gap(context, cue)
  if (
    SOCIAL_LINKS.has(context.tokens[first]?.skeleton ?? '') &&
    WHITESPACE_GAP.test(lead)
  ) {
    lead = gap(context, first)
    first += 1
  }
  const head = context.tokens[first]
  if (head === undefined || head.masked || !/^[\s:@]+$/u.test(lead)) return null
  let last = first
  let joined = false
  while (
    HANDLE_GAP.test(gap(context, last)) &&
    context.tokens[last + 1]?.masked === false
  ) {
    last += 1
    joined = true
  }
  const hasDigit = context.tokens.slice(first, last + 1).some((token) => token.hasDigit)
  if (!joined && !hasDigit && !lead.includes('@')) return null
  return {
    start: lead.includes('@') ? head.start - 1 : head.start,
    end: context.tokens[last]!.end,
    placeholder: '[CONTACT]',
  }
}

function isContactCue(token: ReplyInputToken): boolean {
  return CONTACT_WORDS.has(token.skeleton) || stemMatches(token.skeleton, CONTACT_STEMS)
}

/** Booking references and other codes that mix letters and digits ("HB4K29XQ", "RES-492817"). */
function codes(context: Context): ReplyInputInterval[] {
  const found: ReplyInputInterval[] = []
  const { tokens, text } = context
  let index = 0
  while (index < tokens.length) {
    let last = index
    while (CODE_GAP.test(gap(context, last)) && tokens[last + 1] !== undefined) last += 1
    const chunk = tokens.slice(index, last + 1)
    const raw = text.slice(tokens[index]!.start, tokens[last]!.end)
    const letterRuns = raw.match(LETTER_RUN) ?? []
    if (
      chunk.every((token) => !token.masked) &&
      raw.length >= MIN_CODE_LENGTH &&
      (raw.match(DIGIT) ?? []).length >= MIN_CODE_DIGITS &&
      (raw.match(LETTER) ?? []).length >= MIN_CODE_LETTERS &&
      !letterRuns.every((run) => UNIT_WORDS.has(skeletonOf(run)))
    ) {
      found.push({
        start: tokens[index]!.start,
        end: tokens[last]!.end,
        placeholder: '[IDENTIFIER]',
      })
    }
    index = last + 1
  }
  return found
}

function numbers(context: Context): ReplyInputInterval[] {
  const found: ReplyInputInterval[] = []
  const runs = digitRuns(context.text, context.tokens)
  for (const run of runs) {
    if (run.digits.length >= MIN_IDENTIFIER_DIGITS) {
      found.push({ start: run.start, end: run.end, placeholder: '[IDENTIFIER]' })
    }
  }
  for (const [index, token] of context.tokens.entries()) {
    if (token.masked || !isContactCue(token)) continue
    const run = runs.find(
      (candidate) =>
        candidate.firstToken > index &&
        candidate.firstToken <= index + CONTACT_LOOKAHEAD_TOKENS &&
        candidate.digits.length >= MIN_CONTACT_DIGITS,
    )
    if (run !== undefined)
      found.push({ start: run.start, end: run.end, placeholder: '[CONTACT]' })
  }
  return found
}

/** Every contact and identifier span in the tokenized `context`. */
export function contactIntervals(context: Context): readonly ReplyInputInterval[] {
  const found: ReplyInputInterval[] = [...codes(context), ...numbers(context)]
  for (const [index, token] of context.tokens.entries()) {
    if (token.masked) continue
    const email = AT_WORDS.has(token.skeleton) ? spelledEmail(context, index) : null
    if (email !== null) found.push(email)
    const handle = SOCIAL.has(token.skeleton) ? socialHandle(context, index) : null
    if (handle !== null) found.push(handle)
  }
  return found
}
