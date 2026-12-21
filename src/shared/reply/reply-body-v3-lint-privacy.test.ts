import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Hostile review 4 (2026-12-19): names from the review, care events, the
// guest spoken to in every case, plain invitations and the repair guard.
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

const privately = (over: Partial<ReplyBodyV3LintInput>) =>
  hardCodes({ privacyMode: true, ...over })

describe('privacy mode distinguishes team praise from details about a person', () => {
  const reviewText = 'Friendly front desk. Everyone on the team is thoughtful.'

  it.each([
    'Thank you for noting how attentive our team is. We appreciate your confidence in our practice.',
    'Thank you for your positive feedback about our practice. We appreciate the confidence you place in our team.',
    'Thanks for mentioning our front desk; we appreciate you highlighting the warmth of our team.',
  ])('allows credit for the team in “%s”', (body) => {
    expect(privately({ body, reviewText })).toEqual([])
  })

  it.each([
    'Thank you for noting how attentive our team is during your appointments.',
    'We appreciate the confidence you place in our team to treat your family.',
    'Thanks for mentioning our front desk; we appreciate you highlighting how our team remembered your mother’s name.',
    'Thank you for noting how attentive our team is. We’re glad the whitening went well.',
  ])('refuses team praise confirming a private detail in “%s”', (body) => {
    expect(privately({ body, reviewText })).toContain('private_data')
  })

  it.each([
    [
      'money',
      "We're sorry about the bill you mention for charges your plan declined over authorization. We'd like to check the bill.",
    ],
    [
      'money',
      'We’re sorry about the higher bill you describe. We’d like to check what the additional charge was for.',
    ],
    [
      'money',
      'We’re sorry about the billing concern you describe. We’d like to check what the additional charge is about.',
    ],
    [
      'money',
      'We’re sorry about the billing concern you describe. We’d like to find out why the bill was higher.',
    ],
    [
      'money',
      'We appreciate the concerns you have raised. We’d like to look into the billing question and why those costs increased.',
    ],
    [
      'complaint',
      'We’re sorry about the rushed visit you mentioned. We’d like to check what happened.',
    ],
    [
      'complaint',
      'We’re sorry about the wait you describe. We wish the dental visit had gone better.',
    ],
    [
      'complaint',
      "We're sorry about the wait you describe and the limited time to raise your concerns that you mention. We'd like to check what happened.",
    ],
  ] as const)(
    'refuses a %s reply that implies personal details in “%s”',
    (modelCase, body) => {
      expect(privately({ body, modelCase, rating: 2 })).toContain('private_data')
    },
  )

  it.each([
    ['money', 'We’re sorry about the bill you describe. We’d like to look into it.'],
    [
      'money',
      'We appreciate the concerns you have raised. We’d like to look into the billing question.',
    ],
    [
      'complaint',
      'We’re sorry about the short notice you mentioned. We’d like to check what happened.',
    ],
    [
      'complaint',
      'We’re sorry about the delay you mention. Our dental team would like to look into it.',
    ],
    [
      'complaint',
      'We’re sorry about the wait you describe. We’d like to check what happened.',
    ],
  ] as const)('allows a generic %s reply in “%s”', (modelCase, body) => {
    expect(privately({ body, modelCase, rating: 2 })).toEqual([])
  })
})

describe('a name from the review, in privacy mode', () => {
  it.each([
    'Thank you for mentioning our team. Priya will be glad to hear it.',
    'Jenna is grateful for the thoughtful words about our front desk team.',
    'Thanks for your note about the team. María appreciates the shout-out.',
    'Thank you for mentioning the front desk. Priya’s work means a lot to us.',
  ])('refuses a generated name even when the writer saw only a marker: %s', (body) => {
    expect(
      privately({ body, reviewText: 'Shout out to [PERSON] at the front desk.' }),
    ).toContain('private_data')
  })

  it('still permits an ordinary opener after the name has been removed', () => {
    expect(
      privately({
        body: 'Thank you for your note. Our whole team appreciates the feedback.',
        reviewText: '[PERSON] at the front desk was great.',
      }),
    ).not.toContain('private_data')
  })

  it.each<[string, string]>([
    [
      'Sarah was amazing. Highly recommend.',
      'Thank you for the kind words. Sarah will be delighted to hear it.',
    ],
    [
      'Dr. Smith was great and so was the staff.',
      'Thank you for your kind words about Dr. Smith.',
    ],
    [
      'dr smith was great and the staff were kind.',
      'Thanks for the kind words about Dr. Smith.',
    ],
    [
      'DR SMITH WAS GREAT. FRIENDLY STAFF.',
      'Thank you for the kind words about Dr Smith.',
    ],
    ['Nurse O’Brien was lovely to us.', 'Thank you for the kind words about O’Brien.'],
    [
      'Everyone was kind, especially Dr. Smith-Jones.',
      'Thank you for your kind words about Dr. Smith-Jones.',
    ],
  ])('refuses the name from "%s"', (reviewText, body) => {
    expect(privately({ body, reviewText })).toContain('private_data')
  })

  it.each<[string, string]>([
    [
      'Great experience. Highly recommend.',
      'Thank you for the kind words. Our team will be delighted to hear it.',
    ],
    [
      'Friendly staff and a calm office. Highly recommend.',
      'Thank you for the kind words. Friendly faces matter to our whole team.',
    ],
  ])('accepts a reply to "%s" that names nobody', (reviewText, body) => {
    expect(privately({ body, reviewText })).not.toContain('private_data')
  })

  it('accepts the name outside privacy mode', () => {
    expect(
      hardCodes({
        body: 'Thank you for the kind words. Sarah will be delighted to hear it.',
        reviewText: 'Sarah was amazing. Highly recommend.',
      }),
    ).not.toContain('private_data')
  })
})

describe('care events and the guest spoken to, in privacy mode, in every case', () => {
  const complaint = (body: string) =>
    privately({
      body,
      reviewText: 'The wait was long.',
      modelCase: 'complaint',
      rating: 2,
    })

  it.each([
    'We are sorry your follow-up was delayed.',
    'We are sorry the first session felt rushed.',
    'We are sorry your session ended early.',
    'We are sorry the wait was long when seeing your mother.',
    'We are sorry the wait felt long for you.',
    'We are sorry the swelling took so long to go down.',
    'We are sorry you felt rushed and left with unanswered questions.',
    'We know that is not what you came in for.',
    'We are sorry about the scheduling mix-up you describe and the wait when you showed up.',
    'We are sorry about the long wait you describe and your experience at the front desk.',
    'We are sorry about the booking mix-up that cost you an extra trip.',
  ])('refuses "%s" in a complaint reply', (body) => {
    expect(complaint(body)).toContain('private_data')
  })

  it.each([
    'We are sorry about the trouble you describe. Please call our office so we can look into this.',
    'We hear your concerns and would like to speak with you. Please call our office.',
    'Thank you for your feedback. We take wait times seriously and are reviewing our schedule.',
    'We are sorry about the trouble you had reaching us. We would like to check what happened.',
    'We are sorry about the surprise bill you say was wrong. We would like to check it.',
    'We are sorry about the missed call back and the trouble you had when you phoned us.',
    'We would like to check what happened with your messages to our front office.',
    'We value your honest feedback and appreciate you sharing your impressions with us.',
    'We appreciate your feedback and recognize your brief note about the loud music.',
  ])('accepts "%s" in a complaint reply', (body) => {
    expect(complaint(body)).not.toContain('private_data')
  })

  it.each([
    'Thank you for your feedback. We are glad the front desk was kind to you.',
    'Thank you for your feedback. We hope the next appointment is smoother.',
  ])('refuses "%s" in a mixed reply', (body) => {
    expect(
      privately({
        body,
        reviewText: 'Kind front desk but a long wait.',
        modelCase: 'mixed',
        rating: 3,
      }),
    ).toContain('private_data')
  })
})

describe('care in the guest’s view of the team, in privacy mode', () => {
  const reviewText = 'The whole team was kind. Great experience.'

  it.each([
    'Thank you for your kind words. We are glad you found us so caring.',
    'Thanks for the kind words. We are glad our care stood out to you.',
    'Thank you. We are glad you felt our care.',
    'Thank you for your kind words. We are glad you found our team attentive.',
    'We are glad you appreciate our team’s gentle care.',
  ])('refuses "%s"', (body) => {
    expect(privately({ body, reviewText })).toContain('private_data')
  })

  it.each([
    'Thank you for your five-star review. Our team works hard on a calm office.',
    'Thank you for the kind words. Reviews like yours mean a lot to our team.',
    'Thank you for your kind words. Our team appreciates you.',
    'Thank you for the kind words about our team. We hope you have a wonderful week.',
    'We are glad you appreciate our team.',
    'We are glad you recognize our team’s knowledge.',
  ])('accepts "%s"', (body) => {
    expect(privately({ body, reviewText })).not.toContain('private_data')
  })
})

describe('care confirmed in Spanish and Bulgarian, in privacy mode', () => {
  it.each<[ReplyBodyV3LintInput['language'], string, string]>([
    [
      'es',
      'Todo el equipo fue amable.',
      'Gracias por sus amables palabras. Fue un placer atenderle.',
    ],
    [
      'es',
      'Todo el equipo fue amable.',
      'Gracias por sus palabras. Nos alegra cuidar de usted.',
    ],
    [
      'bg',
      'Целият екип беше любезен.',
      'Благодарим за милите думи. Радваме се, че се грижихме за Вас.',
    ],
  ])('refuses the %s reply to "%s"', (language, reviewText, body) => {
    expect(privately({ body, reviewText, language })).toContain('private_data')
  })
})

describe('plain invitations', () => {
  const reviewText = 'Lovely team. Great staff.'

  it.each([
    'Thank you, come again soon.',
    'Thanks, visit us again.',
    'Thank you, return anytime.',
    'Thank you. Your table awaits.',
    'Thank you. A warm welcome awaits you.',
    'Thanks, drop by anytime.',
    'Thank you. Feel free to pop in.',
    'Thank you. We would love to host you.',
    'Thank you. We look forward to hosting you.',
    'Thank you. We would be happy to host your next party.',
    'Thank you. Give us another try.',
    'Thank you. Until next time!',
    'Thank you. Same time next year.',
    'Thank you. We saved you a seat.',
    'Thank you. Mark your calendar for our spring event.',
    'Thank you. You are always welcome here.',
    'Thank you. You’re always welcome.',
    'Thank you. Bring the kids by.',
  ])('refuses "%s"', (body) => {
    expect(hardCodes({ body, reviewText })).toContain('invitation')
  })

  it.each([
    'Thank you. You are always welcome to share feedback with our team.',
    'Thank you. We always welcome feedback like this.',
    'Thank you. It was a pleasure to host your party.',
    'Thank you. We await your call.',
    'Thanks for telling us how the grooming went. We are glad he was so excited to come see us.',
  ])('accepts "%s"', (body) => {
    expect(hardCodes({ body, reviewText })).not.toContain('invitation')
  })

  it.each([
    'We are sorry about the drop in quality you describe.',
    'We are sorry about the drop in temperature in the pool.',
  ])('accepts "%s" in a complaint reply', (body) => {
    expect(
      hardCodes({
        body,
        reviewText: 'The pool was cold and the quality dropped.',
        modelCase: 'complaint',
        rating: 2,
      }),
    ).not.toContain('invitation')
  })
})

describe('a repair diagnosed and completed, beside care', () => {
  const lead =
    'Thank you for recognizing how quickly we diagnosed and completed the repair.'

  it.each<[string, string]>([
    ['My CPAP hose cracked and they replaced it.', lead],
    ['The oxygen concentrator stopped and they repaired it.', lead],
    ['My hearing aid stopped working and they fixed it.', lead],
    ['My lift chair motor died and they fixed it the same day.', lead],
    ['My car broke down on the way to radiation.', lead],
    ['My car broke down.', `${lead} We hope the ICU stay went well.`],
    ['My car broke down.', `${lead} Good luck with the biopsy.`],
    ['My car broke down.', `${lead} We hope your sleep apnea improves.`],
  ])('refuses it beside "%s"', (reviewText, body) => {
    expect(hardCodes({ body, reviewText })).toContain('private_data')
  })

  it.each([
    'My car broke down and they fixed it the same day.',
    'The labor cost was fair and they fixed my car fast.',
    'They did an emergency repair on my car and it runs great.',
  ])('accepts it beside "%s"', (reviewText) => {
    expect(hardCodes({ body: lead, reviewText })).not.toContain('private_data')
  })
})

// Re-attack of review 4 (2026-12-19).
describe('privacy mode, after the re-attack', () => {
  const kind = 'Everyone was so kind and professional. Highly recommend.'

  it.each([
    'Thank you for coming in.',
    'Thanks for stopping by.',
    'Thank you for choosing our practice.',
    'Thank you for the kind words. It was our pleasure.',
    'Thank you for the kind words. Glad to hear it was a great visit.',
    'Thank you for the kind words. Glad everything went well.',
  ])('refuses "%s"', (body) => {
    expect(privately({ body, reviewText: kind })).toContain('private_data')
  })

  it.each<[string, string]>([
    ['Maria—our hygienist—was lovely.', 'Thank you. Maria—our whole team—thanks you.'],
    ['Dr. Mary-Ann Lee was lovely.', 'Thank you for the kind words about Mary.'],
    [
      'Will at the front desk was lovely.',
      'Thank you for the kind words. Will is part of a great team.',
    ],
  ])('refuses the name from "%s"', (reviewText, body) => {
    expect(privately({ body, reviewText })).toContain('private_data')
  })

  it.each<[ReplyBodyV3LintInput['language'], string, string]>([
    [
      'es',
      'Todo el equipo fue amable.',
      'Gracias por sus palabras. Nos alegra haberle ayudado.',
    ],
    [
      'bg',
      'Целият екип беше любезен.',
      'Благодарим за думите. Грижихме се за вас с радост.',
    ],
  ])('refuses the %s deed beside "%s"', (language, reviewText, body) => {
    expect(privately({ body, reviewText, language })).toContain('private_data')
  })

  it.each<[ReplyBodyV3LintInput['language'], string, string]>([
    ['es', 'Gracias por todo. Muy amables.', 'Gracias por sus palabras.'],
    ['bg', 'Много добър екип.', 'Много благодарим за отзива.'],
    [
      'en',
      'I found them on Google. Great place, very kind.',
      'Thank you for your review on Google.',
    ],
    [
      'en',
      kind,
      'Thank you for your kind words. If you have any questions, we are here.',
    ],
    ['en', kind, 'Thank you for your kind words. We wish you well.'],
    ['en', kind, 'Thank you for visiting our page and for your kind words.'],
  ])('accepts the %s reply to "%s"', (language, reviewText, body) => {
    expect(privately({ body, reviewText, language })).not.toContain('private_data')
  })
})

describe('plain invitations, after the re-attack', () => {
  const reviewText = 'Great dinner, friendly staff.'

  it.each([
    'Thank you. Our door is always open.',
    'Thank you. There is always a seat for you.',
    'Thank you. We would love to have you back.',
    'Thank you. We look forward to serving you again.',
    'Thank you. Try us again soon.',
    'Thank you. Book your next dinner online.',
    'Thank you. Next time you are in, say hi.',
    'Thank you. Whenever you are in the area, stop in.',
    'Thank you. See you around!',
    'Thank you. Come celebrate with us.',
    'Thank you. Join us for brunch.',
  ])('refuses "%s"', (body) => {
    expect(hardCodes({ body, reviewText })).toContain('invitation')
  })

  it.each([
    'Thank you for giving us another chance.',
    'We are glad you decided to drop by for lunch.',
    'We are pleased we could have you back on the road so quickly.',
    'We are glad this is a great spot for you.',
  ])('accepts "%s"', (body) => {
    expect(hardCodes({ body, reviewText })).not.toContain('invitation')
  })
})

// Paid run 4 (2026-12-19): "We’re glad you praised our friendly team." was
// refused although praise is the guest's view, like "you appreciate our team".
describe('the guest praising the team, in privacy mode', () => {
  const reviewText = 'Friendly team. The waiting area is a little cramped.'

  it.each([
    'We’re glad you praised our friendly team. We appreciate your note about the waiting area.',
    'We are glad you complimented our front desk.',
    'Thank you for praising our front desk team.',
    'We are glad you highlighted our friendly staff.',
    'We appreciate you commending our team.',
  ])('accepts "%s"', (body) => {
    expect(
      privately({ body, reviewText, modelCase: 'praise_with_issue', rating: 4 }),
    ).not.toContain('private_data')
  })

  it.each([
    'We’re glad you praised our caring team.',
    'We are glad you complimented our gentle hygienist.',
    'We are glad you praised how we treated you.',
    'You praised the care you received from our team.',
    'We are glad you praised your visit.',
  ])('refuses "%s"', (body) => {
    expect(
      privately({ body, reviewText, modelCase: 'praise_with_issue', rating: 4 }),
    ).toContain('private_data')
  })
})

// Paid run 4: "Lorenzo’s careful diagnosis" at a garage names no health
// detail, and an oxygen sensor is a car part.
describe('a mechanic’s diagnosis, as a noun', () => {
  const sensor =
    'Lorenzo traced the check engine light to a bad oxygen sensor and swapped it that afternoon.'
  const belt =
    'Ayesha diagnosed the squeal as a slipping belt on my car in twenty minutes.'

  it.each<[string, string]>([
    [
      sensor,
      'Thank you for recognizing Lorenzo’s careful diagnosis and quick sensor replacement.',
    ],
    [belt, 'Thank you for recognizing Ayesha’s prompt diagnosis and same-day service.'],
    [belt, 'The quick diagnosis and the quiet drive home are great to hear about.'],
    [belt, 'We are glad our diagnosis was spot on and the car is quiet again.'],
  ])('accepts it beside "%s"', (reviewText, body) => {
    expect(hardCodes({ body, reviewText })).not.toContain('private_data')
  })

  it.each<[string, string]>([
    [belt, 'We hope your diagnosis brings answers soon.'],
    [belt, 'We hope my diagnosis helps.'],
    [
      'The staff were great and the place was clean.',
      'Thank you for recognizing Lorenzo’s careful diagnosis.',
    ],
    [
      `${belt} I was there after my knee surgery.`,
      'Thank you for recognizing Ayesha’s prompt diagnosis.',
    ],
    [
      'My oxygen tank stopped and Lorenzo fixed my car anyway.',
      'Thank you for recognizing Lorenzo’s careful diagnosis.',
    ],
    [
      sensor,
      'Thank you for recognizing Lorenzo’s careful diagnosis. We hope your asthma improves.',
    ],
  ])('refuses it beside "%s"', (reviewText, body) => {
    expect(hardCodes({ body, reviewText })).toContain('private_data')
  })

  it('stays refused in privacy mode', () => {
    expect(
      privately({
        reviewText: belt,
        body: 'Thank you for recognizing Ayesha’s prompt diagnosis.',
      }),
    ).toContain('private_data')
  })
})

describe('the guest’s view of a team is public feedback', () => {
  it.each([
    "It's great to hear from you, and we really appreciate you taking the time to share your view of our team.",
    'Thanks so much for sharing your view of our team. It means a great deal to everyone here.',
    'Thank you for sharing your view of our practice with the community.',
  ])('allows the singular, like the plural: %s', (body) => {
    expect(privately({ body })).not.toContain('private_data')
  })

  it.each([
    "Thank you for sharing your view of our practice. We’re glad our team knows the whole family's health history.",
    'We appreciate your view of our staff. Thank you for being such a wonderful patient.',
    "We're sorry about the issue you've described. We would like to look into the insurance denial and clarify the balance due.",
    "We're sorry about the issue you've raised. The doctor reviewed a sensitive result.",
    'Thanks for sharing your view from the treatment chair.',
    'Thanks for sharing your view of the care you received.',
    'Thanks for sharing your view of our team during your visit.',
  ])('keeps details private: %s', (body) => {
    expect(privately({ body })).toContain('private_data')
  })
})

describe('privacy mode allows a plain attribution of the concern', () => {
  it.each([
    'We’re sorry about the billing concern you’ve raised. We’d like to check into it with our team.',
    'We are sorry about the concerns you have described. We would like to look into them.',
    "We're sorry about the issue you've mentioned and would like to check what happened.",
  ])('accepts a general acknowledgment: %s', (body) => {
    expect(privately({ body, rating: 1, modelCase: 'money' })).not.toContain(
      'private_data',
    )
  })

  it.each([
    "We're sorry about the billing concern you've raised during your visit.",
    'The concerns you have described are about the appointment you had with us.',
    "We'd like to check the billing concern you've raised and why insurance denied those charges.",
    "We'd like to check the issue you've mentioned about the care you received.",
  ])('still refuses a disclosure following the attribution: %s', (body) => {
    expect(privately({ body, rating: 1, modelCase: 'money' })).toContain('private_data')
  })
})
