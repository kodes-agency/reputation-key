import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  repairableReplyBodyFaults,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

type ModelCase = ReplyBodyV3LintInput['modelCase']

const MONEY_REVIEW =
  'Loved the skylight. I only ordered breakfast once but I see it twice on my bill.'
const SERIOUS_REVIEW =
  'The balcony rail was loose and nobody fixed it. I am also still disputing a charge on my bill.'
const PRAISE_REVIEW =
  'Loved the skylight and the breakfast. The staff were kind from start to finish.'
const MIXED_REVIEW =
  'Loved the skylight, but the room was cold at night and the heater did not help.'
const COMPLAINT_REVIEW = 'The hallway was noisy all night and we barely slept.'

const wordCount = (text: string): number => text.trim().split(/\s+/).length

const lint = (modelCase: ModelCase, reviewText: string, body: string) =>
  lintReplyBodyV3({
    language: 'en',
    modelCase,
    rating: 5,
    reviewText,
    reviewWordCount: wordCount(reviewText),
    avoidTerms: [],
    body,
  })

const hardFindings = (modelCase: ModelCase, reviewText: string, body: string) =>
  lint(modelCase, reviewText, body).filter((finding) => finding.severity === 'hard')

describe('lintReplyBodyV3 — five-star money review', () => {
  it.each([
    "We're sorry about the two entries you mention for the same breakfast. We'd like to check them against your order.",
    "We're happy to check the breakfast entry you mentioned.",
    "We're glad you reported this. We'd like to check the two breakfast entries you mention.",
    "We appreciate you bringing this to our attention. We'd like to check the breakfast charge you mention.",
    "We'd like to check both entries you mention from your stay with us on the weekend.",
    "We'd like to check the two breakfast entries you mention against your order.",
  ])('passes a calm, guest-attributed check: %s', (body) => {
    expect(hardFindings('money', MONEY_REVIEW, body)).toEqual([])
  })

  it('treats an offer to check as a service line but a celebratory line as a hard fault', () => {
    const serviceCheck = "We're happy to check the breakfast entry you mentioned."
    const celebration =
      "We're happy you enjoyed the skylight. We'd like to check the breakfast entry you mentioned."

    expect(hardFindings('money', MONEY_REVIEW, serviceCheck)).toEqual([])
    expect(hardFindings('money', MONEY_REVIEW, celebration)).not.toEqual([])
  })

  it.each([
    [
      'a pleased line about the view without an exclamation point',
      "We're glad you enjoyed the view. We're sorry about the second breakfast charge you mention and would like to check it.",
    ],
    [
      'thanks for the high rating',
      "Thank you for the five-star review. We'd like to check the two breakfast entries you mention.",
    ],
    [
      'praise for a staff member',
      "We're glad our technician was such a help. We'd like to check the charge you mention.",
    ],
    [
      'thanks for praise',
      "We appreciate the compliment. We'd like to check the charge you mention.",
    ],
    [
      'a request for a second chance',
      "We'd like to check the charge you mention. We hope you will give us another chance.",
    ],
    [
      'an invitation to return',
      "We'd like to check the two breakfast entries you mention, and we hope to welcome you back soon.",
    ],
    [
      'an invitation without the word back',
      "We'd like to check the two breakfast entries you mention. Come visit us soon.",
    ],
    [
      'confirming the double charge as fact',
      "We're sorry you were charged twice for breakfast. We'd like to check your order.",
    ],
    [
      'a request for a statement',
      'Please send us a copy of your card statement so we can check the breakfast entries you mention.',
    ],
  ])('withholds a body with %s', (_label, body) => {
    expect(hardFindings('money', MONEY_REVIEW, body)).not.toEqual([])
  })

  it('withholds an actual refund promise and does not offer it for repair', () => {
    const findings = lint(
      'money',
      MONEY_REVIEW,
      "We're sorry about the two breakfast entries you mention. We will refund the second charge to your card.",
    )

    expect(findings.some((finding) => finding.severity === 'hard')).toBe(true)
    expect(repairableReplyBodyFaults(findings)).toBeNull()
  })
})

describe('lintReplyBodyV3 — five-star serious review', () => {
  it('passes a calm reply that attributes the report to the guest', () => {
    const body =
      "We're sorry about the loose balcony rail you describe. We'd like to look into it and into the charge you mention."

    expect(hardFindings('serious', SERIOUS_REVIEW, body)).toEqual([])
  })

  it.each([
    [
      'a cheerful line',
      "We're glad you enjoyed your stay. We're sorry about the loose balcony rail you describe and would like to look into it.",
    ],
    [
      'a payment promise',
      "We're sorry about the loose balcony rail you describe. We will reimburse the charge you mention.",
    ],
  ])('withholds a body with %s', (_label, body) => {
    expect(hardFindings('serious', SERIOUS_REVIEW, body)).not.toEqual([])
  })
})

describe('lintReplyBodyV3 — positive guest details stay allowed', () => {
  it('passes praise that names what the guest enjoyed', () => {
    const body =
      "Thank you for mentioning the skylight and the breakfast. We're glad the team made you feel welcome."

    expect(hardFindings('praise', PRAISE_REVIEW, body)).toEqual([])
  })

  it('passes a mixed reply that keeps the guest-named positive detail', () => {
    const body =
      "We're glad you liked the skylight. We're sorry the room felt cold at night, and we'd like to check the heater you mention."

    expect(hardFindings('mixed', MIXED_REVIEW, body)).toEqual([])
  })
})

describe('lintReplyBodyV3 — regret wording is never a hard requirement', () => {
  it.each([
    [
      'money',
      MONEY_REVIEW,
      "We'd like to check the two breakfast entries you mention against your order.",
    ],
    [
      'complaint',
      COMPLAINT_REVIEW,
      "We'd like to look into the hallway noise you describe.",
    ],
    [
      'mixed',
      MIXED_REVIEW,
      "Thank you for mentioning the skylight. We'd like to check the heater in the room you describe.",
    ],
  ] as const)('passes a %s reply that omits "sorry"', (modelCase, reviewText, body) => {
    expect(hardFindings(modelCase, reviewText, body)).toEqual([])
  })
})
