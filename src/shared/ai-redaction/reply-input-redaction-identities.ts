import { GENERIC_WORDS } from './reply-input-redaction-lexicon'
import {
  digitRuns,
  gapAfter,
  placeholderRanges,
  skeletonOf,
  tokenize,
  type ReplyInputInterval,
  type ReplyInputToken,
} from './reply-input-redaction-text'

// The caller's known identities (names, the business, contacts and raw source
// IDs, as plain literals) and where a text still carries one. The same matcher
// masks the guest source and checks the final provider payload, so the payload
// check finds exactly what the redaction would have removed.

export const MAX_REPLY_INPUT_IDENTITIES = 256
export const MAX_REPLY_INPUT_IDENTITY_LENGTH = 320

/** A name part followed by at most this many more letters is the same name ("Juanito", "Иване"). */
const MAX_NAME_TAIL = 3
/** The national part of a phone number compared, so "+359 888…" meets "0888…". */
const PHONE_KEY_DIGITS = 9
const MIN_PHONE_DIGITS = 6
const MIN_LITERAL_LENGTH = 4

type NameComponent = Readonly<{
  skeleton: string
  /** The skeleton without a final vowel, for vocative and diminutive forms ("Мария", "Марийо"). */
  stem: string | null
  /** The whole identity is this one word, so it is masked in any case. */
  standalone: boolean
}>

type CompiledIdentity =
  | Readonly<{
      kind: 'name'
      tokens: readonly string[]
      components: readonly NameComponent[]
    }>
  | Readonly<{
      kind: 'literal'
      needle: string
      placeholder: '[CONTACT]' | '[IDENTIFIER]'
    }>
  | Readonly<{ kind: 'phone'; key: string }>

export type CompiledReplyInputIdentities = Readonly<{
  entries: readonly CompiledIdentity[]
  /** Names of several words, by their first word. */
  namesByFirstWord: ReadonlyMap<string, readonly (readonly string[])[]>
  /** Name parts, by their first two letters, which every form of the part shares. */
  componentsByPrefix: ReadonlyMap<string, readonly NameComponent[]>
}>

const PREFIX_LENGTH = 2

function indexed<T>(
  entries: readonly T[],
  keyOf: (entry: T) => string,
): ReadonlyMap<string, readonly T[]> {
  const index = new Map<string, T[]>()
  for (const entry of entries) {
    const key = keyOf(entry)
    index.set(key, [...(index.get(key) ?? []), entry])
  }
  return index
}

const GENERIC_SKELETONS: ReadonlySet<string> = new Set(GENERIC_WORDS.map(skeletonOf))
const FINAL_VOWELS = ['a', 'e', 'i', 'o', 'u', 'y'] as const
const MIN_STEM_LENGTH = 4
const PHONE_LITERAL = /^[+\d\s().\-/]+$/u
const WHITESPACE = /\s/u
const IDENTIFIER_SCALAR = /[\d/_]/u
const FULL_NAME_GAP = /^(?:\s+|\s*[-'’.,&]\s*)$/u

function stemOf(skeleton: string): string | null {
  const ending = FINAL_VOWELS.find((vowel) => skeleton.endsWith(vowel))
  if (ending === undefined) return null
  const stem = skeleton.slice(0, -ending.length)
  return stem.length >= MIN_STEM_LENGTH ? stem : null
}

function compileName(literal: string): CompiledIdentity | null {
  const tokens = tokenize(literal).map((token) => token.skeleton)
  const distinctive = tokens.filter((token) => !GENERIC_SKELETONS.has(token))
  if (distinctive.length === 0) return null
  if (tokens.length === 1) {
    const skeleton = tokens[0]!
    if (skeleton.length < 2) return null
    return {
      kind: 'name',
      tokens,
      components: [{ skeleton, stem: stemOf(skeleton), standalone: true }],
    }
  }
  return {
    kind: 'name',
    tokens,
    components: distinctive
      .filter((skeleton) => skeleton.length >= 3)
      .map((skeleton) => ({ skeleton, stem: stemOf(skeleton), standalone: false })),
  }
}

function compileIdentity(raw: string): CompiledIdentity | null {
  const literal = raw.normalize('NFKC').trim()
  const digits = literal.replace(/\D/gu, '')
  if (PHONE_LITERAL.test(literal) && digits.length >= MIN_PHONE_DIGITS) {
    return { kind: 'phone', key: digits.slice(-PHONE_KEY_DIGITS) }
  }
  if (literal.includes('@')) {
    return { kind: 'literal', needle: literal.toLowerCase(), placeholder: '[CONTACT]' }
  }
  if (
    literal.length >= MIN_LITERAL_LENGTH &&
    !WHITESPACE.test(literal) &&
    IDENTIFIER_SCALAR.test(literal)
  ) {
    return { kind: 'literal', needle: literal.toLowerCase(), placeholder: '[IDENTIFIER]' }
  }
  return compileName(literal)
}

/**
 * The identities a request names, or null when the list is not a bounded list of
 * well-formed strings. An identity that cannot identify anyone (empty, one
 * character, only generic words) is not matched.
 */
export function compileReplyInputIdentities(
  identities: unknown,
): CompiledReplyInputIdentities | null {
  if (!Array.isArray(identities) || identities.length > MAX_REPLY_INPUT_IDENTITIES)
    return null
  const compiled: CompiledIdentity[] = []
  for (const identity of identities as readonly unknown[]) {
    if (
      typeof identity !== 'string' ||
      !identity.isWellFormed() ||
      identity.length > MAX_REPLY_INPUT_IDENTITY_LENGTH
    ) {
      return null
    }
    const entry = compileIdentity(identity)
    if (entry !== null) compiled.push(entry)
  }
  const names = compiled.flatMap((entry) => (entry.kind === 'name' ? [entry] : []))
  return Object.freeze({
    entries: Object.freeze(compiled),
    namesByFirstWord: indexed(
      names.filter((name) => name.tokens.length > 1).map((name) => name.tokens),
      (tokens) => tokens[0]!,
    ),
    componentsByPrefix: indexed(
      names.flatMap((name) => name.components),
      (component) => component.skeleton.slice(0, PREFIX_LENGTH),
    ),
  })
}

function lowerOffsets(
  text: string,
): Readonly<{ lower: string; starts: number[]; ends: number[] }> {
  let lower = ''
  const starts: number[] = []
  const ends: number[] = []
  let offset = 0
  for (const scalar of text) {
    const folded = scalar.toLowerCase()
    for (let unit = 0; unit < folded.length; unit += 1) {
      starts.push(offset)
      ends.push(offset + scalar.length)
    }
    lower += folded
    offset += scalar.length
  }
  return { lower, starts, ends }
}

function literalMatches(
  text: string,
  needle: string,
  placeholder: ReplyInputInterval['placeholder'],
): ReplyInputInterval[] {
  const view = lowerOffsets(text)
  const found: ReplyInputInterval[] = []
  let cursor = 0
  for (;;) {
    const index = view.lower.indexOf(needle, cursor)
    if (index < 0) return found
    found.push({
      start: view.starts[index]!,
      end: view.ends[index + needle.length - 1]!,
      placeholder,
    })
    cursor = index + needle.length
  }
}

function fullNameAt(
  text: string,
  tokens: readonly ReplyInputToken[],
  index: number,
  name: readonly string[],
): ReplyInputInterval | null {
  for (let offset = 0; offset < name.length; offset += 1) {
    const token = tokens[index + offset]
    const expected = name[offset]!
    if (token === undefined || token.masked) return null
    const isLast = offset === name.length - 1
    const tailAllowed = isLast && tokens[index]!.capitalised && expected.length >= 3
    const matches =
      token.skeleton === expected ||
      (tailAllowed &&
        token.skeleton.startsWith(expected) &&
        token.skeleton.length - expected.length <= MAX_NAME_TAIL)
    if (!matches) return null
    if (!isLast && !FULL_NAME_GAP.test(gapAfter(text, tokens, index + offset) ?? ''))
      return null
  }
  return {
    start: tokens[index]!.start,
    end: tokens[index + name.length - 1]!.end,
    placeholder: '[PERSON]',
  }
}

type ComponentVerdict = 'mask' | 'ambiguous' | 'none'

function componentVerdict(
  token: ReplyInputToken,
  component: NameComponent,
): ComponentVerdict {
  const { skeleton } = token
  const exact = skeleton === component.skeleton
  const extended =
    component.skeleton.length >= 3 &&
    [component.skeleton, component.stem].some(
      (base) =>
        base !== null &&
        skeleton.startsWith(base) &&
        skeleton.length - base.length <= MAX_NAME_TAIL,
    )
  if (token.capitalised) return exact || extended ? 'mask' : 'none'
  if (!exact) return 'none'
  if (component.standalone) return component.skeleton.length >= 3 ? 'mask' : 'none'
  return component.skeleton.length >= MIN_STEM_LENGTH ? 'ambiguous' : 'none'
}

export type IdentityMatches = Readonly<{
  intervals: readonly ReplyInputInterval[]
  /** A lower-case word equal to part of a known name, which may be either. */
  ambiguous: boolean
}>

function contactAndLiteralMatches(
  text: string,
  tokens: ReturnType<typeof tokenize>,
  identities: CompiledReplyInputIdentities,
) {
  const intervals: ReplyInputInterval[] = []
  for (const identity of identities.entries) {
    if (identity.kind === 'literal') {
      intervals.push(...literalMatches(text, identity.needle, identity.placeholder))
    }
    if (identity.kind === 'phone') {
      for (const run of digitRuns(text, tokens)) {
        if (run.digits.includes(identity.key)) {
          intervals.push({ start: run.start, end: run.end, placeholder: '[CONTACT]' })
        }
      }
    }
  }
  return intervals
}

/**
 * Where `text` carries a known identity. A full name, a capitalised part of a
 * name (with a short inflection or diminutive ending), a one-word identity in any
 * case, a contact or identifier anywhere in any case, and a phone number by its
 * last nine digits whatever separates them. A lower-case word equal to part of a
 * longer name is reported as ambiguous instead.
 */
export function findIdentityMatches(
  text: string,
  identities: CompiledReplyInputIdentities,
): IdentityMatches {
  const tokens = tokenize(text)
  const intervals = contactAndLiteralMatches(text, tokens, identities)
  let ambiguous = false
  for (const [index, token] of tokens.entries()) {
    if (token.masked || !token.hasLetter) continue
    for (const name of identities.namesByFirstWord.get(token.skeleton) ?? []) {
      const full = fullNameAt(text, tokens, index, name)
      if (full !== null) intervals.push(full)
    }
    const prefix = token.skeleton.slice(0, PREFIX_LENGTH)
    for (const component of identities.componentsByPrefix.get(prefix) ?? []) {
      const verdict = componentVerdict(token, component)
      if (verdict === 'mask') {
        intervals.push({ start: token.start, end: token.end, placeholder: '[PERSON]' })
      }
      if (verdict === 'ambiguous') ambiguous = true
    }
  }
  const ranges = placeholderRanges(text)
  return Object.freeze({
    intervals: Object.freeze(
      intervals.filter(
        (interval) =>
          !ranges.some(
            (range) => range.start <= interval.start && interval.end <= range.end,
          ),
      ),
    ),
    ambiguous,
  })
}
