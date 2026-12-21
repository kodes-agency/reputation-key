// Review context — the bounded original-text status `readForAi` attaches to the
// scoped observation. Sync stores the guest's own words as `text` and Google's
// machine translation as `translated_text` (`parseGoogleReviewComment` at the
// provider edge). The AI source read takes only the stored original and a SQL
// boolean saying whether translated prose survives, never the translation.

import { parseGoogleReviewComment } from '#/shared/google-contracts/google-review-comment'
import type { AiReviewOriginalStatus } from './ai-review-source.port.server'

/**
 * The envelope markers Google wraps a translated review in. On their own they
 * are framing, not words the guest or the translator wrote.
 */
const ENVELOPE_MARKERS = ['(Translated by Google)', '(Original)'] as const

/**
 * The same markers as one PostgreSQL regular expression, for the lookup's
 * boolean over `translated_text`.
 */
export const ENVELOPE_MARKER_PATTERN = ENVELOPE_MARKERS.map((marker) =>
  marker.replace(/[()]/g, (bracket) => `\\${bracket}`),
).join('|')

function hasProse(value: string | null): boolean {
  if (value === null) return false
  const words = ENVELOPE_MARKERS.reduce(
    (remaining, marker) => remaining.replaceAll(marker, ''),
    value,
  )
  return words.trim().length > 0
}

/**
 * The status for one stored revision.
 *
 * `storedText` is the row's raw `text`. A row stored before the provider split
 * kept Google's whole envelope there, so it is parsed again: a translation-only
 * envelope is a missing original, not an original. `translationProse` is the
 * lookup's boolean; anything but `true` or `false` cannot prove emptiness.
 */
export function aiReviewOriginalStatus(
  input: Readonly<{ storedText: unknown; translationProse: unknown }>,
): AiReviewOriginalStatus {
  const { storedText, translationProse } = input
  if (storedText !== null && typeof storedText !== 'string') return 'original_unavailable'
  const stored = parseGoogleReviewComment(storedText)
  if (hasProse(stored.original)) {
    // Both text and numbered evidence must be the same original as the
    // revision's stored digest. An old unsplit envelope authenticates a
    // mixture of two languages. Wait for sync to split that revision.
    return stored.original === storedText?.trim()
      ? 'original_present'
      : 'original_unavailable'
  }
  if (hasProse(stored.translation)) return 'original_unavailable'
  return translationProse === false ? 'no_comment' : 'original_unavailable'
}
