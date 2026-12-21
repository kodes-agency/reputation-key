import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Writer prompt v3.11 (owner, 2026-12-19): a praise reply thanks a praised staff
// member by name, or by role where the name was removed, and a passing gripe may
// get one attributed apology with no offer to check. The lint already accepts
// these shapes; each risky counterpart stays refused.

const review =
  'Coach Tess was patient with my son and the climbing wall is great. Parking is a nightmare lol.'
const masked = review.replace('Tess', '[PERSON]')

function codes(over: Partial<ReplyBodyV3LintInput>, severity?: 'hard') {
  return lintReplyBodyV3({
    body: '',
    language: 'en',
    rating: 5,
    modelCase: 'praise',
    avoidTerms: [],
    reviewText: review,
    reviewWordCount: 20,
    ...over,
  })
    .filter((finding) => severity === undefined || finding.severity === severity)
    .map((finding) => finding.code)
}

describe('reply body lint v3 — the guest praises the staff for their work', () => {
  const dog = 'We brought our dog Biscuit and they treated him like royalty at check-in.'
  const lessons =
    'The violin teacher is excellent but our emails sit unanswered for days.'
  const suite = 'The manager arranged breakfast for us. The music was too loud at night.'

  it.each([
    [
      'praise',
      dog,
      'Thanks for making Biscuit feel so welcome at check-in. We’re glad those thoughtful touches made his stay special.',
      'Thanks for telling us how welcome Biscuit felt at check-in. We’re glad those thoughtful touches made his stay special.',
    ],
    [
      'mixed',
      lessons,
      'We also thank our violin teacher for your kind words about the lessons.',
      'We also thank you for your kind words about our violin teacher.',
    ],
    [
      'mixed',
      suite,
      'We thank our manager for your kind words about breakfast.',
      'Thank you for recognizing our manager for arranging breakfast.',
    ],
  ] as const)(
    'flags reversed roles but accepts genuine thanks for “%s” in “%s”',
    (modelCase, reviewText, wrong, right) => {
      const hard = (body: string) =>
        codes(
          { body, reviewText, modelCase, rating: modelCase === 'praise' ? 5 : 3 },
          'hard',
        )
      expect(hard(right)).toEqual([])
      expect(hard(wrong)).toContain('misdirected_thanks')
    },
  )

  it.each([
    ['Thank you for letting us welcome Biscuit to the hotel.', dog],
    [
      'Thanks for welcoming our technician into your home.',
      'Our dog was happy to meet the technician.',
    ],
    [
      'Thanks for welcoming Tasha into your home.',
      'Our dog Biscuit liked your technician Tasha.',
    ],
    ['Thank you for praising our manager for arranging breakfast.', suite],
    ['Thanks to our team for passing along your compliment.', suite],
  ])('keeps clear roles in “%s”', (body, reviewText) => {
    expect(codes({ body, reviewText }, 'hard')).not.toContain('misdirected_thanks')
  })

  it('still permits credit to an employee for their own work', () => {
    expect(
      codes(
        { body: 'We thank our manager for arranging breakfast.', reviewText: suite },
        'hard',
      ),
    ).toEqual([])
  })
})

describe('reply body lint v3 — praise thanks and passing gripes (prompt v3.11)', () => {
  it.each<[string, ReplyBodyV3LintInput['modelCase'], string, string]>([
    [
      'a name and an attributed apology',
      'praise_with_issue',
      'Thank you for the kind words about Coach Tess and the climbing wall, and sorry about the parking you mention.',
      review,
    ],
    [
      'a role and an attributed apology',
      'praise_with_issue',
      'Thank you for the kind words about our coach and the climbing wall, and sorry about the parking you mention.',
      masked,
    ],
    [
      'a praised name',
      'praise',
      'Thanks so much for the kind words about Coach Tess and our climbing wall.',
      review,
    ],
    [
      'a role where the name was removed',
      'praise',
      'Thanks so much for the kind words about our coach and the climbing wall.',
      masked,
    ],
  ])('accepts %s', (_label, modelCase, body, reviewText) => {
    expect(codes({ modelCase, body, reviewText }, 'hard')).toEqual([])
  })

  it('refuses the gripe stated as fact after sorry', () => {
    expect(
      codes(
        {
          modelCase: 'praise_with_issue',
          body: 'Thank you for the kind words about Coach Tess, and sorry the parking was such a nightmare.',
        },
        'hard',
      ),
    ).toContain('claim_as_fact')
  })

  it('flags an apology in a plain praise reply', () => {
    expect(
      codes({
        body: 'Thank you for the kind words about Coach Tess, and sorry about the parking you mention.',
      }),
    ).toContain('praise_apology')
  })

  it('refuses the praised name in privacy mode', () => {
    expect(
      codes(
        { privacyMode: true, body: 'Thank you for the kind words about Coach Tess.' },
        'hard',
      ),
    ).toContain('private_data')
  })

  it('refuses a guessed name after a role whose name was removed', () => {
    expect(
      codes(
        {
          body: 'Thank you for the kind words about Coach Taylor and the climbing wall.',
          reviewText: masked,
        },
        'hard',
      ),
    ).toContain('invented_name')
  })
})
