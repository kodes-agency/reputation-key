// The words an interactive Guest Voice sentence ("In short") may use around its own
// label. Every template the claims build must pass `isApprovedGuestVoiceSentence`; the
// check refuses any other word and, given the card's numbers, any number it does not
// state. Browser-safe and pure.
import type { GuestVoiceDisplayLabel } from './contracts'

/** Every word an interactive sentence ("In short") may use around its own label. */
export const GUEST_VOICE_SENTENCE_WORDS: ReadonlySet<string> = new Set([
  'is',
  'the',
  'top',
  'problem',
  'what',
  'customers',
  'praise',
  'most',
  'for',
  'complaints',
  'are',
  'rising',
  'falling',
  'of',
  'assessed',
  'reviews',
  'now',
  'more',
  'less',
  'often',
  'than',
  'in',
  'months',
  'before',
])
/** The one number a template states itself: "the 12 months before". */
const TEMPLATE_NUMBERS = ['12']
const TOKEN = /\p{L}+|\p{N}+/gu
const NUMBER = /^\p{N}+$/u

function tokensOf(text: string): readonly string[] {
  return (text.match(TOKEN) ?? []).map((token) => token.toLowerCase())
}

/** `tokens` less one occurrence of each of `removed`. */
function withoutTokens(
  tokens: readonly string[],
  removed: readonly string[],
): readonly string[] {
  return removed.reduce<readonly string[]>((left, token) => {
    const at = left.indexOf(token)
    return at < 0 ? left : [...left.slice(0, at), ...left.slice(at + 1)]
  }, tokens)
}

/**
 * Whether a sentence uses template words alone around its label, which it must contain.
 * With `numbers`, it may state only those (and the template's own 12). The label's own
 * text is checked as a label, not as words.
 */
export function isApprovedGuestVoiceSentence(
  text: string,
  label: GuestVoiceDisplayLabel | null = null,
  numbers?: readonly number[],
): boolean {
  if (label !== null && !text.includes(label.text)) return false
  const allowed =
    numbers === undefined ? null : new Set([...numbers.map(String), ...TEMPLATE_NUMBERS])
  return withoutTokens(tokensOf(text), label === null ? [] : tokensOf(label.text)).every(
    (token) =>
      NUMBER.test(token)
        ? allowed === null || allowed.has(token)
        : GUEST_VOICE_SENTENCE_WORDS.has(token),
  )
}
