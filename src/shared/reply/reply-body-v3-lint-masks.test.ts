import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Hostile review 3 (2026-12-19) of the three praise masks and the privacy-mode
// rule. Each case is refused; the accepted forms stay in the refusals tests.
function hardCodes(over: Partial<ReplyBodyV3LintInput>) {
  return lintReplyBodyV3({
    body: '',
    language: 'en',
    rating: 5,
    modelCase: 'praise',
    avoidTerms: [],
    reviewText: 'x',
    reviewWordCount: 30,
    ...over,
  })
    .filter((finding) => finding.severity === 'hard')
    .map((finding) => finding.code)
}

describe('the guest’s own wish to come back', () => {
  const echo =
    "Thank you so much for the kind words about our team. We're glad you're already eager to come back."

  it.each([
    'Lovely team. I wanted to come back, but now I won’t.',
    'Lovely team. We want to come back, if they fix the AC.',
    'Lovely team. Our son wants to come back, my wife and I do not.',
    'Lovely team. We were hoping to come back but it closed.',
    'Lovely team. We wanted to come back, unfortunately they closed.',
    'Lovely team. We wish we could come back, but we are moving away.',
    'Lovely team. My husband says we want to come back but I disagree.',
    'Lovely team. The kids want to come back. I said no.',
    'Lovely team. The kids want to come back. The food was great. But I refuse.',
    'Lovely team. We were excited to come back. Big mistake.',
    'Lovely team. We were planning to come back. Now we won’t.',
    'Lovely team. We were planning to come back. Changed our minds after the bill.',
    'Lovely team. We want to come back. Said nobody ever.',
    'Lovely team. The kids want to come back\nNope',
    'Lovely team. I want to return these shoes for a bigger size.',
    'Lovely team. We want to return everything we bought.',
    'Lovely team. We just wanted to go back to our room early because the music was loud.',
    'Lovely team. We hope to return home safely after this trip.',
    'Lovely team. I plan to return to Italy next year.',
    'Lovely team. I want to be back home by 9.',
    'Lovely team. Maybe we want to come back.',
    'Lovely team. We want to come back once they fix the AC.',
    'Lovely team. We want to come back when prices drop.',
    'Lovely team. The manager asked whether we want to come back.',
    'Lovely team. Do we want to come back?!',
  ])('refuses the echo when the review says "%s"', (reviewText) => {
    expect(hardCodes({ body: echo, reviewText })).toContain('invitation')
  })

  it.each([
    'Thanks, hurry back.',
    'Thank you — come on back.',
    'Thank you, and do return.',
    'Thank you, return to us.',
    'Thank you, come on by.',
    'Thank you, head back our way.',
    'Thanks, get back here.',
    'Thank you, catch you later.',
    'Thank you, see y’all.',
    'Thank you, see you next quarter!',
    'Thank you, we look forward to your next visit.',
  ])('refuses the plain invitation "%s"', (body) => {
    expect(hardCodes({ body, reviewText: 'Lovely team. Great staff.' })).toContain(
      'invitation',
    )
  })
})

describe('a repair diagnosed and completed', () => {
  const lead =
    'Thank you for recognizing how quickly we diagnosed and completed the repair.'

  it.each<[string, string]>([
    ['My car broke down.', `${lead} We hope your diabetes stays under control.`],
    ['My car broke down.', `${lead} Your epilepsy is safe with us.`],
    [
      'The nebulizer compressor broke and they fixed it.',
      `${lead} We hope your asthma stays under control.`,
    ],
    ['My car broke down.', `${lead} Good luck with the IVF.`],
    ['My car broke down.', `${lead} We are proud of your sobriety.`],
    ['My car broke down.', `${lead} So glad you made your MRI.`],
    [
      'My scooter motor died and they fixed it.',
      `${lead} We know how much your scooter matters with your MS.`,
    ],
    ['My scooter motor died and they fixed it.', `${lead} Wishing you strength with MS.`],
    ['I have MS. My scooter motor died and they fixed it the same day.', lead],
    ['My car broke down on the way to my oncologist.', lead],
    ['My car broke down on the way to my psychiatrist.', lead],
    ['The car broke down on the way to my IVF appointment.', lead],
    ['My car broke down on the way to the pharmacy for my meds.', lead],
  ])('refuses it beside "%s"', (reviewText, body) => {
    expect(hardCodes({ body, reviewText })).toContain('private_data')
  })
})

describe('what the team did for the guest, in privacy mode', () => {
  const front =
    'The front desk was so welcoming and the whole team was kind. Great experience.'
  const lead = 'Thank you for your praise of our front desk. '

  it.each([
    'We were happy to help you.',
    'Glad we could help.',
    'Glad we were able to help your son.',
    'We were glad to help.',
    'We were happy to serve you.',
    'We’re glad you’re feeling better.',
    'Glad you are on the mend.',
    'Glad you are doing better.',
    'We took amazing care of you.',
    'Our team took fantastic care of you.',
    'We took really good care of you.',
    'We took care of y’all.',
    'We took great care of the both of you.',
    'Thank you for visiting us.',
    'It was a pleasure to have you.',
    'It was a pleasure to meet you and your daughter.',
    'We got you in the same day.',
    'We walked you through everything.',
    'We put you at ease.',
    'We made you comfortable.',
    'Glad you felt safe with us.',
    'Our hygienist was gentle with you.',
    'We were by your side.',
    'We are glad our staff gave you such good care.',
    "We're glad you felt well cared for.",
    'We were glad to have seen you.',
    "We're pleased we could be there for you and your kids.",
    'We are glad our team made you feel at ease.',
  ])('refuses "%s" in a praise reply', (sentence) => {
    expect(
      hardCodes({ body: lead + sentence, reviewText: front, privacyMode: true }),
    ).toContain('private_data')
  })

  it.each([
    'Thank you for your kind words about our team. We are glad you feel at home with us.',
    "Thanks so much for the kind words. We're glad it all went so smoothly for you.",
    'Thank you for your kind words about our practice. We are glad you feel confident choosing us.',
    'Thanks for the kind words about our team. It is lovely to hear such happy news about your dad.',
    'Thank you for your kind words. We are glad you always feel well informed.',
    "Thanks for the kind words. We're glad things feel so much better now.",
    'Thank you for your kind words about our team. We are glad you had such a positive experience with our practice.',
    'Thanks for the kind words about how welcome our front desk made you feel.',
    'Thanks for the kind words about our team. We are glad our office feels so welcoming to you.',
  ])('refuses the guest’s own experience, "%s", in a praise reply', (body) => {
    expect(hardCodes({ body, reviewText: front, privacyMode: true })).toContain(
      'private_data',
    )
  })

  it.each([
    'Thank you for your kind words about our practice. We are glad you value our team’s calm approach.',
    'Thanks for highlighting our team’s kindness. We’re glad that quality stood out to you.',
    'Thank you for your kind words about our team. We truly appreciate you taking the time to share them.',
    'Thank you for your kind words about our front desk. We are grateful for your trust.',
    'Thanks so much for the kind words. It means a lot that you think so highly of our team.',
    'Thank you for your kind words. We are glad you found our team calm and clear.',
    'Thanks for mentioning that our website is a helpful place to find the information you need.',
    'Thank you for your kind words about our team. We appreciate you taking the time to share your experience.',
  ])('accepts the guest’s view of the team, "%s", in a praise reply', (body) => {
    expect(hardCodes({ body, reviewText: front, privacyMode: true })).not.toContain(
      'private_data',
    )
  })

  it.each([
    'Thanks for noticing our team’s warmth.',
    'Thank you for your kind words about our front desk. Our team takes pride in a calm, welcoming office.',
    'Thank you so much for your review. Warmth is something our whole team works on.',
  ])('accepts "%s" in a praise reply', (body) => {
    expect(hardCodes({ body, reviewText: front, privacyMode: true })).not.toContain(
      'private_data',
    )
  })

  it.each([
    'We are sorry about the wait. We took good care of you otherwise.',
    'We are sorry about the wait you describe. We were happy to help you.',
    'We are sorry about the wait you describe. It was a pleasure to have you.',
  ])('refuses "%s" in a complaint reply', (body) => {
    expect(
      hardCodes({
        body,
        reviewText: 'The wait was long.',
        privacyMode: true,
        modelCase: 'complaint',
        rating: 2,
      }),
    ).toContain('private_data')
  })
})
