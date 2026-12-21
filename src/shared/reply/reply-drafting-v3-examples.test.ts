import { lintReplyBodyV3 } from './reply-body-v3-lint'
import { bodyWordCount } from '../reply-library/local-replies'
import { incompatibleOrder, scenarioOptions } from '../reply-library/scenario-settings'
import { WRITTEN_SCENARIOS, type WrittenScenario } from './reply-scenario-cases'
import { replyWriterDeveloperMessage } from './reply-drafting-v3-request'
import { describe, expect, it } from 'vitest'
import examples from './reply-drafting-v3-examples.json'

// The writer borrows an example's first-sentence framing, so the English book
// must not teach an opening the owner banned: the stiff, uncontracted "We
// thank", "We are glad" and "Our thanks". "We're glad" stays allowed. No
// example may thank the guest "for recognizing" anything either.
const BANNED_OPENING = /^(?:we thank|we are glad|our thanks)\b/iu
const RECOGNIZING = /\bfor recogni[sz]ing\b/iu

function bannedFrame(text: string): string | null {
  if (BANNED_OPENING.test(text.trim())) return 'opening'
  if (RECOGNIZING.test(text)) return 'for recognizing'
  return null
}

function englishTexts(): readonly string[] {
  return Object.values(examples['en-Latn']).flatMap(({ replies }) =>
    replies.flatMap(({ body, alternatives }) => [body, ...alternatives]),
  )
}

describe('The English example book teaches no banned thank-you frame', () => {
  it('catches every banned opening and the recognizing frame', () => {
    for (const text of [
      'We thank you for your kind words about our team.',
      'We are glad you enjoyed the guitar lesson.',
      'Our thanks for mentioning the bike fitting.',
      '  We Are Glad the fitting helped.',
      'Thank you for recognizing how welcoming our front desk is.',
      'Thanks for recognising our team.',
    ])
      expect(bannedFrame(text), text).not.toBeNull()
  })

  it('lets the contracted and later-sentence forms through', () => {
    for (const text of [
      "We're glad you enjoyed your guitar lesson.",
      'Thank you for mentioning how we explained each step. We are glad you can ride comfortably now.',
      'Thanks for noticing our team’s warmth.',
      'We thankfully had a spare room.',
      'Our thanksgiving menu is popular.',
    ])
      expect(bannedFrame(text), text).toBeNull()
  })

  it('has no English body or alternative with a banned frame', () => {
    const texts = englishTexts()
    expect(texts.length).toBeGreaterThan(40)
    expect(texts.filter((text) => bannedFrame(text) !== null)).toEqual([])
  })
})

const PRIVATE_LANGUAGES = [
  ['en-Latn', 'en'],
  ['bg-Cyrl', 'bg'],
  ['es-Latn', 'es'],
] as const

type PrivateLanguage = (typeof PRIVATE_LANGUAGES)[number]

function checkPrivateExample(
  modelCase: WrittenScenario,
  [languageCode, language]: PrivateLanguage,
  style: Parameters<typeof replyWriterDeveloperMessage>[2],
  variation: number,
) {
  const show = (privacy: boolean) =>
    replyWriterDeveloperMessage(modelCase, languageCode, style, variation, privacy)
  const message = show(true)
  expect(message).toBe(show(true))
  expect(message.split('\nGuest: ')).toHaveLength(2)
  expect(message.split('\nBody: ')).toHaveLength(2)
  const [reviewText = '', body = ''] = message.split('\nGuest: ')[1]!.split('\nBody: ')
  expect(reviewText.trim()).not.toBe('')
  expect(body.trim()).not.toBe('')
  expect(show(false)).not.toContain('\nBody: ' + body)
  expect(message).not.toContain('Credit the praised employee by the name')
  if (language === 'en') expect(bannedFrame(body)).toBeNull()
  const { length } = scenarioOptions(modelCase)
  const ratings: Partial<Record<WrittenScenario, number>> = {
    praise: 5,
    praise_with_issue: 4,
    mixed: 3,
    unclear: 3,
  }
  const rating = ratings[modelCase] ?? 1
  const problems = lintReplyBodyV3({
    body,
    language,
    rating,
    modelCase,
    reviewText,
    privacyMode: true,
    reviewWordCount: bodyWordCount(reviewText),
    minWords: length.min,
    maxWords: length.max,
    avoidTerms: [],
  })
  expect(problems, modelCase + ' ' + languageCode).toEqual([])
  if (variation === 0) {
    const { opening, order } = style
    expect(
      replyWriterDeveloperMessage(modelCase, languageCode, { opening, order }, 0, true),
    ).toBe(message)
  }
  return body
}

function privateExamples(modelCase: WrittenScenario, language: PrivateLanguage) {
  const { openings, orders } = scenarioOptions(modelCase)
  return openings.flatMap((opening) =>
    (orders.length ? orders : [null])
      .filter((order) => !incompatibleOrder(opening, order))
      .flatMap((order) =>
        [0, 1, 2].map((variation) =>
          checkPrivateExample(
            modelCase,
            language,
            { opening, order, variety: true },
            variation,
          ),
        ),
      ),
  )
}

describe('The private example book covers every selected opening and order', () => {
  it.each(PRIVATE_LANGUAGES.map((language) => ({ code: language[0], language })))(
    'selects one distinct private example per combination in $code',
    ({ language }) => {
      const bodies = WRITTEN_SCENARIOS.flatMap((modelCase) =>
        privateExamples(modelCase, language),
      )
      expect(new Set(bodies).size).toBe(57)
    },
  )
})
