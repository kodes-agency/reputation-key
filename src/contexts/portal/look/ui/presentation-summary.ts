import type { PortalReview } from '#/contexts/portal/application/portal-management-contracts'

export const LAYOUT_NAMES = {
  heritage: 'Heritage',
  poster: 'Poster',
  studio: 'Studio',
} as const

export const QUESTION_LABELS = {
  stay: 'How was your stay?',
  visit: 'How was your visit?',
  appointment: 'How was your appointment?',
  experience: 'How was your experience?',
} as const

type LookLine =
  | Readonly<{ field: string; live: string; draft: string; isColor: boolean }>
  | Readonly<{ field: string; change: string }>

const IMAGE_CHANGES = {
  added: 'Added',
  replaced: 'Replaced',
  removed: 'Removed',
  moved: 'Position changed',
} as const

const NO_WORDMARK = 'None'

/** One line for each part of the look that differs, always in this order. */
export function lookChanges(look: PortalReview['look']): readonly LookLine[] {
  if (!look) return []
  const { accentColour, fieldColour, wordmark, logo, photo } = look
  return [
    ...(accentColour ? [{ field: 'Accent color', ...accentColour, isColor: true }] : []),
    ...(fieldColour
      ? [{ field: 'Background color', ...fieldColour, isColor: true }]
      : []),
    ...(wordmark
      ? [
          {
            field: 'Short name at the top',
            live: wordmark.live ?? NO_WORDMARK,
            draft: wordmark.draft ?? NO_WORDMARK,
            isColor: false,
          },
        ]
      : []),
    ...(logo ? [{ field: 'Logo', change: IMAGE_CHANGES[logo] }] : []),
    ...(photo ? [{ field: 'Photo', change: IMAGE_CHANGES[photo] }] : []),
  ]
}

/** Compare resolved values. An inherited choice that gets pinned to today's
 * value is recorded by the ledger, without claiming the guest page changed. */
export function presentationChanges(pair: PortalReview['presentation']) {
  if (!pair) return []
  const { live, draft } = pair
  const lines: { field: string; live: string; draft: string }[] = []
  if (live?.layout !== draft?.layout)
    lines.push({
      field: 'Layout',
      live: live ? LAYOUT_NAMES[live.layout] : 'Original design',
      draft: draft ? LAYOUT_NAMES[draft.layout] : 'Original design',
    })
  const before = live?.ratingQuestion ?? 'experience'
  const after = draft?.ratingQuestion ?? 'experience'
  if (before !== after)
    lines.push({
      field: 'Rating question',
      live: QUESTION_LABELS[before],
      draft: QUESTION_LABELS[after],
    })
  return lines
}
