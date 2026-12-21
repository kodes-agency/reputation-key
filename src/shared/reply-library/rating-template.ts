import { checkReplyText } from './reply-checks'
import { ratingWordingAllowed } from './local-replies'

export type RatingTemplateInput = Readonly<{
  body: string
  languageGroup: string
  starsMin: number
  starsMax: number
  privacyMode: boolean
}>

const LOWEST_STAR = 1
const HIGHEST_STAR = 5

function isStar(value: number): boolean {
  return Number.isInteger(value) && value >= LOWEST_STAR && value <= HIGHEST_STAR
}

/**
 * Authoring check for a rating-only template body: it must pass every template block
 * at each star it covers and be reviewed neutral wording for that whole range and
 * language. Manual fields are refused: a rating alone gives no value to put in them.
 */
export function checkRatingTemplate(input: RatingTemplateInput): boolean {
  const { body, languageGroup, starsMin, starsMax, privacyMode } = input
  if (!isStar(starsMin) || !isStar(starsMax) || starsMin > starsMax) return false
  if (body.trim() === '' || /\{[^{}]+\}/u.test(body)) return false
  const stars = Array.from(
    { length: starsMax - starsMin + 1 },
    (_, index) => starsMin + index,
  )
  const passesBlocks = stars.every(
    (rating) =>
      checkReplyText({
        text: body,
        kind: 'template_body',
        rating,
        reviewKind: 'rating_only',
        languageGroup,
        privacyMode,
        emojiAllowed: false,
      }).blocks.length === 0,
  )
  return passesBlocks && ratingWordingAllowed(body, languageGroup, starsMin, starsMax)
}
