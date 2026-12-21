import {
  ratingWordingAllowed,
  ratingWordingChoices,
} from '#/shared/reply-library/local-replies'
import { expandReplyBody, renderReply } from '#/shared/reply-library/render-reply'
import { checkReplyText } from '#/shared/reply-library/reply-checks'
import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import type {
  EditorFinding,
  EditorLanguage,
  EditorWording,
} from './reply-template-editor-form'

export type TemplateReviewKind = 'text' | 'rating_only'
type StarRange = Readonly<{ starsMin: number; starsMax: number }>

export const BODY_PREVIEW_NOTES: Readonly<Record<TemplateReviewKind, string>> = {
  text: 'Inbox loads just this body. You can edit the reply before sending.',
  rating_only:
    'This shows the body only. Inbox checks the actual rating and shows the complete reply before you load it.',
}

const EDITOR_LANGUAGES: readonly Readonly<{
  group: EditorLanguage
  label: string
  body: (wording: EditorWording) => string
}>[] = [
  { group: 'en-Latn', label: 'English', body: (wording) => wording.en },
  { group: 'es-Latn', label: 'Español', body: (wording) => wording.es },
]

const SLOT = /(\{[^{}\r\n]*\})/u

export type TemplateBodyPreview = Readonly<{
  text: string
  unfinished: readonly string[]
  note: string
}>

/** The body alone, expanded as Inbox loads it. No guest, rating or outer part is assumed. */
export function templateBodyPreview(
  input: Readonly<{
    body: string
    languageGroup: EditorLanguage
    reviewKind: TemplateReviewKind
    voice: ResolvedReplyVoice
    legacy?: Readonly<{ propertyName: string; rating: number }>
  }>,
): TemplateBodyPreview {
  if (input.legacy) {
    let text = input.body
    try {
      text = renderReply({
        body: input.body,
        voice: input.voice,
        languageGroup: input.languageGroup,
        rating: input.legacy.rating,
        hasText: input.reviewKind === 'text',
        reviewerDisplayName: 'Maria Lopez',
        propertyDisplayName: input.legacy.propertyName,
        choices: { closing: 0, signOff: 0, contactSentence: 0, emoji: 0 },
      }).text
    } catch {
      // The editor's checks explain incomplete wording while the admin edits it.
    }
    return { text, unfinished: [], note: '' }
  }
  const text = expandReplyBody({
    body: input.body,
    languageGroup: input.languageGroup,
    voice: input.voice,
  })
  const unfinished = bodyPreviewSegments(text)
    .filter(({ slot }) => slot)
    .map(({ text: slot }) => slot)
  return {
    text,
    unfinished: [...new Set(unfinished)],
    note: BODY_PREVIEW_NOTES[input.reviewKind],
  }
}

export type BodyPreviewSegment = Readonly<{ text: string; slot: boolean }>

export function bodyPreviewSegments(text: string): readonly BodyPreviewSegment[] {
  return text
    .split(SLOT)
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, slot: SLOT.test(part) }))
}

/** Fields a written body may hold, matching what the template checks allow. */
export function templateBodyFields(
  input: Readonly<{
    language: EditorLanguage
    reviewKind: TemplateReviewKind
    privacyMode: boolean
    starsMin: number
    legacy?: boolean
  }>,
): readonly string[] {
  if (!input.legacy && input.reviewKind === 'rating_only') return []
  return [
    '{visit_word}',
    ...(input.starsMin >= 4 && (input.legacy || !input.privacyMode)
      ? ['{staff_name}']
      : []),
    ...(input.language === 'en-Latn' ? ['{thing}'] : []),
  ]
}

/** "5-star ratings" or "ratings from 1 to 5 stars". */
export function starRangeWords(starsMin: number, starsMax: number): string {
  return starsMin === starsMax
    ? `${starsMin}-star ratings`
    : `ratings from ${starsMin} to ${starsMax} stars`
}

/** Moving one end of the range past the other moves the other end with it. */
export function starRangeAfter(
  range: StarRange,
  end: keyof StarRange,
  star: number,
): StarRange {
  if (end === 'starsMin') {
    return { starsMin: star, starsMax: Math.max(star, range.starsMax) }
  }
  return { starsMin: Math.min(star, range.starsMin), starsMax: star }
}

export type RatingWordingPicker = Readonly<{
  choices: readonly string[]
  selected: string | null
  earlier: string | null
  earlierFits: boolean
}>

export function ratingWordingPicker(
  input: Readonly<{
    body: string
    languageGroup: EditorLanguage
    starsMin: number
    starsMax: number
  }>,
): RatingWordingPicker {
  const choices = ratingWordingChoices(
    input.languageGroup,
    input.starsMin,
    input.starsMax,
  )
  const body = input.body.trim()
  const selected = choices.find((choice: string) => choice === body) ?? null
  const earlier = body.length > 0 && selected === null ? body : null
  return {
    choices,
    selected,
    earlier,
    earlierFits:
      earlier === null ||
      ratingWordingAllowed(earlier, input.languageGroup, input.starsMin, input.starsMax),
  }
}

type FindingsInput = Readonly<{
  wordings: readonly EditorWording[]
  starsMin: number
  starsMax: number
  reviewKind: TemplateReviewKind
  privacyMode: boolean
  legacy?: boolean
}>

function starsInRange({ starsMin, starsMax }: StarRange): readonly number[] {
  // Highest first, so a word-count note names the strictest guide in the range.
  return Array.from(
    { length: Math.max(0, starsMax - starsMin + 1) },
    (_, index) => starsMax - index,
  )
}

function bodyFindings(
  body: string,
  language: (typeof EDITOR_LANGUAGES)[number],
  input: FindingsInput,
): Readonly<{ blocks: EditorFinding[]; warnings: EditorFinding[] }> {
  const ratings = input.legacy ? [input.starsMin] : starsInRange(input)
  const checks = ratings.map((rating) =>
    checkReplyText({
      text: body,
      kind: 'template_body',
      rating,
      reviewKind: input.reviewKind,
      languageGroup: language.group,
      privacyMode: input.privacyMode,
      emojiAllowed: false,
    }),
  )
  const label = (finding: Readonly<{ code: string; message: string }>) => ({
    code: finding.code,
    language: language.label,
    message: finding.message,
  })
  const ratingBlocks =
    !input.legacy &&
    input.reviewKind === 'rating_only' &&
    !ratingWordingAllowed(body, language.group, input.starsMin, input.starsMax)
      ? [
          {
            code: 'rating_wording_not_reviewed',
            language: language.label,
            message: `Choose reviewed star-only wording for ${starRangeWords(input.starsMin, input.starsMax)}.`,
          },
        ]
      : []
  return {
    blocks: [...ratingBlocks, ...checks.flatMap(({ blocks }) => blocks.map(label))],
    warnings: checks.flatMap(({ warnings }) => warnings.map(label)),
  }
}

function distinct(findings: readonly EditorFinding[]): EditorFinding[] {
  const seen = new Set<string>()
  return findings.filter(({ code, language }) => {
    const key = `${language}\0${code}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Template checks for every star in the range, reported once per language. */
export function templateEditorFindings(
  input: FindingsInput,
): Readonly<{ blocks: EditorFinding[]; warnings: EditorFinding[] }> {
  const results = input.wordings.flatMap((wording) =>
    EDITOR_LANGUAGES.filter((language) => language.body(wording).trim().length > 0).map(
      (language) => bodyFindings(language.body(wording), language, input),
    ),
  )
  return {
    blocks: distinct(results.flatMap(({ blocks }) => blocks)),
    warnings: distinct(results.flatMap(({ warnings }) => warnings)),
  }
}
