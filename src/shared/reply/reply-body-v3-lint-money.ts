import type { Language } from '#/shared/reply/lint'
import {
  compileAll,
  compileAllGlobal,
  spans,
  type Span,
} from '#/shared/reply/reply-body-v3-lint-match'
import {
  ADVERBIAL_ATTRIBUTION,
  ATTRIBUTION,
  CHARGE_ASSERTIONS,
  ITEM_BOUNDARY,
  ITEM_CHARGES,
  LEAD_COMPLEMENTIZER,
  LEAD_LINKERS,
  MAX_LEAD_WORDS,
  MAX_TRAIL_WORDS,
  OWN_CHARGES,
  REFUND_PROMISES,
  TRAIL_LINKERS,
  TRAIL_RELATIVE,
  US_BILLING_OUTCOMES,
  VERDICTS,
} from '#/shared/reply/reply-body-v3-lint-money-terms'

/*
 * A disputed charge may appear only as the guest's own account: an attribution
 * must introduce it ("your report of a double charge") or follow it in a short
 * relative clause ("the double charge you mention"), with nothing but linking
 * words between them. An attribution elsewhere in the sentence covers nothing.
 * A sentence with our own charge or a verdict on the account (confirming or
 * denying it) is never covered. Callers pass folded text.
 */

const CHARGES = compileAllGlobal(CHARGE_ASSERTIONS)
const ATTRIBUTIONS = compileAllGlobal(ATTRIBUTION)
const ADVERBIAL = compileAll(ADVERBIAL_ATTRIBUTION)
const OWN = compileAll(OWN_CHARGES)
const VERDICT = compileAll(VERDICTS)

const COMMA = ','

// The words between two matches. A match that ends inside a word (a stem such
// as "overcharg" or "сигнал") keeps the rest of that word, which is dropped.
function gapWords(gap: string): readonly string[] | null {
  const rest = gap.replace(/^[\p{L}\p{N}]+/u, '').replaceAll(COMMA, ` ${COMMA} `)
  const tokens = rest.split(/\s+/u).filter(Boolean)
  const valid = tokens.every((token) => token === COMMA || /^[\p{L}']+$/u.test(token))
  return valid ? tokens : null
}

function onlyLinkers(tokens: readonly string[], linkers: ReadonlySet<string>): boolean {
  return tokens.every((token) => token === COMMA || linkers.has(token))
}

const commaCount = (tokens: readonly string[]) =>
  tokens.filter((token) => token === COMMA).length

function introduces(
  language: Language,
  sentence: string,
  attribution: Span,
  charge: Span,
): boolean {
  const tokens = gapWords(sentence.slice(attribution.end, charge.start))
  if (!tokens || !onlyLinkers(tokens, LEAD_LINKERS[language])) return false
  if (tokens.length - commaCount(tokens) > MAX_LEAD_WORDS) return false
  const comma = tokens.indexOf(COMMA)
  if (comma === -1) return true
  if (commaCount(tokens) > 1) return false
  const adverbial = ADVERBIAL[language].test(
    sentence.slice(attribution.start, attribution.end),
  )
  return adverbial || LEAD_COMPLEMENTIZER[language].has(tokens[comma + 1] ?? '')
}

function follows(
  language: Language,
  sentence: string,
  charge: Span,
  attribution: Span,
): boolean {
  const tokens = gapWords(sentence.slice(charge.end, attribution.start))
  if (!tokens || !onlyLinkers(tokens, TRAIL_LINKERS[language])) return false
  if (tokens.length - commaCount(tokens) > MAX_TRAIL_WORDS) return false
  const comma = tokens.indexOf(COMMA)
  if (comma === -1) return true
  return (
    comma === 0 &&
    commaCount(tokens) === 1 &&
    TRAIL_RELATIVE[language].has(tokens[1] ?? '')
  )
}

function attributed(language: Language, sentence: string, charge: Span): boolean {
  return spans(ATTRIBUTIONS[language], sentence).some((attribution) =>
    attribution.end <= charge.start
      ? introduces(language, sentence, attribution, charge)
      : attribution.start >= charge.end &&
        follows(language, sentence, charge, attribution),
  )
}

/** A sentence states, confirms or denies a disputed charge. */
export function assertsCharge(language: Language, sentences: readonly string[]): boolean {
  return sentences.some((sentence) => {
    const charges = spans(CHARGES[language], sentence)
    const items =
      language === 'en'
        ? spans(ITEM_CHARGES, sentence).filter(({ start, end }) => {
            const phrase = sentence.slice(start, end)
            return !/^(?:two|duplicate) /u.test(phrase) || !ITEM_BOUNDARY.test(phrase)
          })
        : []
    if (charges.length === 0 && items.length === 0) return false
    if (OWN[language].test(sentence) || VERDICT[language].test(sentence)) return true
    return [...charges, ...items].some(
      (charge) => !attributed(language, sentence, charge),
    )
  })
}

/** The reply offers a refund, credit, reversal or waived charge. */
export function promisesRefund(language: Language, text: string): boolean {
  return (
    REFUND_PROMISES[language].test(text) ||
    (language === 'en' && US_BILLING_OUTCOMES.some((rule) => rule.test(text)))
  )
}
