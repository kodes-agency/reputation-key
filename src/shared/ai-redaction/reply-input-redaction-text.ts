import { AI_CLOSED_PLACEHOLDERS } from './ai-structured-marker-detectors'
import { CYRILLIC_TO_LATIN, SKELETON_VARIANTS } from './reply-input-redaction-lexicon'

// Text primitives of the reply-input redaction: the skeleton words are compared
// in, the word tokens of a text with the separators between them, and the
// intervals a redaction writes back as placeholders. Offsets are UTF-16 indices
// of the text the tokens were read from.

export type ReplyInputPlaceholder = '[PERSON]' | '[CONTACT]' | '[IDENTIFIER]'

export type ReplyInputInterval = Readonly<{
  start: number
  end: number
  placeholder: ReplyInputPlaceholder
}>

export type ReplyInputToken = Readonly<{
  start: number
  end: number
  /** Lower case, no accents, Cyrillic in Latin letters, spelling variants folded. */
  skeleton: string
  /** The first scalar is an upper-case letter. */
  capitalised: boolean
  hasLetter: boolean
  hasDigit: boolean
  /** Every scalar is a decimal digit. */
  numeric: boolean
  /** Part of a placeholder an earlier redaction wrote. */
  masked: boolean
}>

const WORD_SCALAR = /^[\p{L}\p{M}\p{N}]$/u
const LETTER = /^\p{L}$/u
const UPPER = /^\p{Lu}$/u
const LOWER = /^\p{Ll}$/u
const DIGIT = /^\p{Nd}$/u
const COMBINING_MARKS = /\p{M}/gu

function skeletonOfScalar(scalar: string): string {
  const lower = scalar.toLowerCase()
  const latin = CYRILLIC_TO_LATIN[lower]
  if (latin !== undefined) return latin
  return lower.normalize('NFD').replace(COMBINING_MARKS, '')
}

const MAX_STEM_TAIL = 5

/** Whether `skeleton` is one of `stems` with at most five more letters ("управителят"). */
export function stemMatches(skeleton: string, stems: readonly string[]): boolean {
  return stems.some(
    (stem) => skeleton.startsWith(stem) && skeleton.length - stem.length <= MAX_STEM_TAIL,
  )
}

/** The form two spellings of a word are compared in. */
export function skeletonOf(value: string): string {
  let skeleton = ''
  for (const scalar of value.normalize('NFKC')) skeleton += skeletonOfScalar(scalar)
  for (const [from, to] of SKELETON_VARIANTS) skeleton = skeleton.replaceAll(from, to)
  return skeleton
}

/** UTF-16 ranges of the closed placeholders in a redacted text. */
export function placeholderRanges(
  text: string,
): readonly Readonly<{ start: number; end: number }>[] {
  const ranges: { start: number; end: number }[] = []
  for (const placeholder of AI_CLOSED_PLACEHOLDERS) {
    let cursor = 0
    for (;;) {
      const index = text.indexOf(placeholder, cursor)
      if (index < 0) break
      ranges.push({ start: index, end: index + placeholder.length })
      cursor = index + placeholder.length
    }
  }
  return ranges.sort((left, right) => left.start - right.start)
}

function buildToken(
  text: string,
  start: number,
  end: number,
  ranges: readonly Readonly<{ start: number; end: number }>[],
): ReplyInputToken {
  const raw = text.slice(start, end)
  const scalars = [...raw]
  return Object.freeze({
    start,
    end,
    skeleton: skeletonOf(raw),
    capitalised: UPPER.test(scalars[0] ?? ''),
    hasLetter: scalars.some((scalar) => LETTER.test(scalar)),
    hasDigit: scalars.some((scalar) => DIGIT.test(scalar)),
    numeric: scalars.every((scalar) => DIGIT.test(scalar)),
    masked: ranges.some((range) => range.start < end && start < range.end),
  })
}

/** The maximal runs of letters, marks and digits in `text`, in order. */
export function tokenize(text: string): readonly ReplyInputToken[] {
  const ranges = placeholderRanges(text)
  const tokens: ReplyInputToken[] = []
  let tokenStart = -1
  let offset = 0
  for (const scalar of text) {
    const isWord = WORD_SCALAR.test(scalar)
    if (isWord && tokenStart < 0) tokenStart = offset
    if (!isWord && tokenStart >= 0) {
      tokens.push(buildToken(text, tokenStart, offset, ranges))
      tokenStart = -1
    }
    offset += scalar.length
  }
  if (tokenStart >= 0) tokens.push(buildToken(text, tokenStart, offset, ranges))
  return Object.freeze(tokens)
}

/** The separator between token `index` and the next one, or null after the last. */
export function gapAfter(
  text: string,
  tokens: readonly ReplyInputToken[],
  index: number,
): string | null {
  const next = tokens[index + 1]
  const token = tokens[index]
  if (next === undefined || token === undefined) return null
  return text.slice(token.end, next.start)
}

export type ReplyInputDigitRun = Readonly<{
  start: number
  end: number
  digits: string
  firstToken: number
  lastToken: number
}>

const DIGIT_GAP = /^[\s().\-/]+$/u

function isDigitGap(gap: string | null): boolean {
  return gap !== null && DIGIT_GAP.test(gap) && gap.replace(/\s+/gu, '').length <= 2
}

/**
 * Runs of unmasked all-digit tokens joined by spaces, brackets, dots, dashes or
 * slashes ("+34 612 345 678", "(415) 555-0137"), with a leading "+" or "(".
 */
export function digitRuns(
  text: string,
  tokens: readonly ReplyInputToken[],
): readonly ReplyInputDigitRun[] {
  const runs: ReplyInputDigitRun[] = []
  let index = 0
  while (index < tokens.length) {
    const first = tokens[index]!
    if (!first.numeric || first.masked) {
      index += 1
      continue
    }
    let last = index
    let digits = text.slice(first.start, first.end)
    while (
      tokens[last + 1]?.numeric === true &&
      tokens[last + 1]?.masked === false &&
      isDigitGap(gapAfter(text, tokens, last))
    ) {
      last += 1
      digits += text.slice(tokens[last]!.start, tokens[last]!.end)
    }
    const before = text[first.start - 1]
    const start = before === '+' || before === '(' ? first.start - 1 : first.start
    runs.push(
      Object.freeze({
        start,
        end: tokens[last]!.end,
        digits,
        firstToken: index,
        lastToken: last,
      }),
    )
    index = last + 1
  }
  return Object.freeze(runs)
}

/**
 * Whether the writer capitalises: every sentence that opens with a letter opens
 * with a capital, and some letter is a capital. When it is not, a lower-case
 * word that equals part of a known name cannot be told from an ordinary word.
 */
export function capitalisationIsReliable(sentences: readonly string[]): boolean {
  let sawCapital = false
  for (const sentence of sentences) {
    for (const scalar of sentence) {
      if (DIGIT.test(scalar)) break
      if (LOWER.test(scalar)) return false
      if (UPPER.test(scalar)) {
        sawCapital = true
        break
      }
    }
  }
  return sawCapital
}

const PLACEHOLDER_PRIORITY: Readonly<Record<ReplyInputPlaceholder, number>> = {
  '[CONTACT]': 3,
  '[IDENTIFIER]': 2,
  '[PERSON]': 1,
}

const WHITESPACE_ONLY = /^\s+$/u

/**
 * Sorted, non-overlapping intervals. Overlapping intervals become one, under the
 * stronger placeholder; two names separated only by whitespace become one name.
 */
export function mergeIntervals(
  text: string,
  intervals: readonly ReplyInputInterval[],
): readonly ReplyInputInterval[] {
  const sorted = [...intervals].sort((left, right) => left.start - right.start)
  const merged: ReplyInputInterval[] = []
  for (const interval of sorted) {
    const last = merged.at(-1)
    const joinsNames =
      last !== undefined &&
      last.placeholder === '[PERSON]' &&
      interval.placeholder === '[PERSON]' &&
      WHITESPACE_ONLY.test(text.slice(last.end, interval.start))
    if (last === undefined || (interval.start >= last.end && !joinsNames)) {
      merged.push(interval)
      continue
    }
    merged[merged.length - 1] = Object.freeze({
      start: last.start,
      end: Math.max(last.end, interval.end),
      placeholder:
        PLACEHOLDER_PRIORITY[interval.placeholder] >
        PLACEHOLDER_PRIORITY[last.placeholder]
          ? interval.placeholder
          : last.placeholder,
    })
  }
  return Object.freeze(merged)
}

export function renderWhole(
  text: string,
  intervals: readonly ReplyInputInterval[],
): string {
  const parts: string[] = []
  let cursor = 0
  for (const interval of intervals) {
    parts.push(text.slice(cursor, interval.start), interval.placeholder)
    cursor = interval.end
  }
  parts.push(text.slice(cursor))
  return parts.join('')
}

/**
 * Intervals found in the sentences joined by one space, written back into each
 * sentence they touch: an interval across a boundary leaves one placeholder in
 * every sentence it touches, so no sentence keeps half a name and none moves.
 */
export function renderSentences(
  sentences: readonly string[],
  intervals: readonly ReplyInputInterval[],
): readonly string[] {
  const joined = sentences.join(' ')
  const rendered: string[] = []
  let sentenceStart = 0
  for (const sentence of sentences) {
    const sentenceEnd = sentenceStart + sentence.length
    const parts: string[] = []
    let cursor = sentenceStart
    for (const interval of intervals) {
      if (interval.end <= sentenceStart) continue
      if (interval.start >= sentenceEnd) break
      parts.push(
        joined.slice(cursor, Math.max(interval.start, sentenceStart)),
        interval.placeholder,
      )
      cursor = Math.min(interval.end, sentenceEnd)
    }
    parts.push(joined.slice(cursor, sentenceEnd))
    rendered.push(parts.join(''))
    sentenceStart = sentenceEnd + 1
  }
  return Object.freeze(rendered)
}

const PLACEHOLDER_RUN =
  /(\[(?:PERSON|CONTACT|ADDRESS|FINANCIAL|IDENTIFIER|SECRET)\])(?:\1)+/gu

/**
 * The characters two renderings of one review are compared in: no whitespace,
 * and a run of one placeholder counted once, because a span across a sentence
 * boundary stands once in each sentence it touched.
 */
export function comparableRendering(value: string): string {
  return value.replace(/\s+/gu, '').replace(PLACEHOLDER_RUN, '$1')
}

/** Letters and digits outside placeholders, and the letters among them. */
export function countProse(
  text: string,
): Readonly<{ letters: number; wordScalars: number }> {
  const ranges = placeholderRanges(text)
  let letters = 0
  let wordScalars = 0
  let offset = 0
  let rangeIndex = 0
  for (const scalar of text) {
    while (rangeIndex < ranges.length && ranges[rangeIndex]!.end <= offset)
      rangeIndex += 1
    const range = ranges[rangeIndex]
    const inside = range !== undefined && range.start <= offset && offset < range.end
    if (!inside && WORD_SCALAR.test(scalar)) {
      wordScalars += 1
      if (LETTER.test(scalar)) letters += 1
    }
    offset += scalar.length
  }
  return { letters, wordScalars }
}

export function countPlaceholders(text: string): number {
  return placeholderRanges(text).length
}
