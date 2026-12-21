import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  repairableReplyBodyFaults,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Lint v3.12: a claim stated as fact has its own hard code, `claim_as_fact`.
// Paid run 5 readers caught three forms in accepted replies: a clause after the
// attribution that restates the claim, a claim inside the offer to check, and
// two problems sharing one trailing attribution. A praise_with_issue apology
// for a passing gripe must keep it the guest's account.

function findings(
  body: string,
  modelCase: ReplyBodyV3LintInput['modelCase'],
  language: ReplyBodyV3LintInput['language'] = 'en',
) {
  return lintReplyBodyV3({
    body,
    language,
    rating: modelCase === 'praise_with_issue' ? 4 : 2,
    modelCase,
    avoidTerms: [],
    reviewText: 'x',
    reviewWordCount: 30,
  })
}
const hardCodes = (
  body: string,
  modelCase: ReplyBodyV3LintInput['modelCase'] = 'complaint',
  language: ReplyBodyV3LintInput['language'] = 'en',
) =>
  findings(body, modelCase, language)
    .filter((finding) => finding.severity === 'hard')
    .map((finding) => finding.code)

describe('reply body lint v3 — claim_as_fact is its own hard code', () => {
  const claim =
    'We are sorry the coffee machine was out of order and would like to look into it.'

  it('reports a claim as claim_as_fact, not prohibited_content', () => {
    const codes = hardCodes(claim)
    expect(codes).toContain('claim_as_fact')
    expect(codes).not.toContain('prohibited_content')
  })

  it('reports it as a hard finding that the one repair may take', () => {
    const found = findings(claim, 'complaint')
    expect(found).toContainEqual({ code: 'claim_as_fact', severity: 'hard' })
    expect(repairableReplyBodyFaults(found)).toEqual(['claim_as_fact'])
  })

  it('keeps an admission under prohibited_content', () => {
    const codes = hardCodes(
      'We are sorry, this was our mistake, and we would like to check the room.',
    )
    expect(codes).toContain('prohibited_content')
    expect(codes).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a clause after the attribution that restates the claim', () => {
  it.each([
    'Sorry about the cut you describe, which was much shorter than the teddy bear style requested.',
    'We are sorry about the fries you mention, which came out cold.',
    'We are sorry about the noise you describe, which kept you up all night.',
    // Any past-tense verb, a modal past and "as" with a clause of its own (review 7).
    'We are sorry about the wait you describe, which lasted over an hour.',
    'We are sorry about the wait you describe, which stretched past an hour.',
    'We are sorry about the cold food you mention, which should have come out hot.',
    'We are sorry about the wait you describe, as the food came out cold.',
    'We are sorry about the server you mention, who was short with you.',
    'Our apologies for the cut you describe, which was much shorter than usual.',
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    'Sorry about the wait you describe, which is not the welcome we want for anyone.',
    "Sorry about the noise you mention, and we'd like to check what happened.",
    'Sorry about the delay you describe, which we take seriously.',
    'We are sorry about the wait you describe, which must have been frustrating.',
    'We are sorry about the wait you describe, which was not the welcome we want.',
    'We are sorry about the wait you describe, which would have been frustrating.',
    'We are sorry about the wait you describe, which frustrated you.',
    'We are sorry about the wait you describe, as this is not the welcome we want.',
    'We are sorry about the wait you describe, as we want every guest seated quickly.',
    'We are sorry about the wait you describe, as it was not what we wanted for you.',
    // "describe as" keeps the detail inside the guest's account (run 1, PA-08).
    "We are sorry about the pants you describe as hemmed too short, and we'd like to check what happened.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a claim inside the offer to check', () => {
  it.each([
    "We're sorry to hear this and would like to check what happened with the requested half-inch trim and the visibly shorter side after the blow-dry.",
    "We'd like to check what happened with the trim you describe and the visibly shorter side.",
    "We'd like to look into the shorter party time.",
    "We'd like to check what happened with a wait longer than we promised.",
    "We'd like to look into the noticeably colder room.",
    "We'd like to check what happened with the missing notice.",
    "We'd like to look into the lack of updates.",
    "We'd like to check what happened with the broken lock and the delay you mention.",
    // A verdict on a person, a measured duration or a relative clause (review 7).
    "We'd like to check what happened with the rude server.",
    "We'd like to check what happened with the unprofessional staff.",
    "We'd like to look into the server who was rude to you.",
    "We'd like to check what happened with our server who ignored your table.",
    "We'd like to check on the hour-long wait for food.",
    "We'd like to check what happened with the impatient host.",
    "We'd like to check what happened with the order that never arrived.",
    "We'd like to check what happened with the fries, which came out cold.",
    // The usual complaint wording (test review 4).
    "We'd like to check what happened with the cold fries.",
    "We'd like to check what happened with the rude front desk.",
    "We'd like to check what happened with the dirty bathroom.",
    "We'd like to check what happened with the overcharge.",
    "We'd like to check what happened with the double charge.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We'd like to check what happened with the photo booth.",
    "We'd like to look into what happened with your trim.",
    "We'd like to check what happened with the trim you describe.",
    "We'd like to look into how we can do better next time.",
    "We'd like to check on the wait times you mention.",
    "We'd like to check what happened with the shorter cut you describe.",
    "We'd like to look into the lack of updates you mention.",
    "We'd like to check back later in the week.",
    "We'd like to look into how we can communicate more clearly.",
    "We'd like to check what happened with the heating in the colder months.",
    "We'd like to check whether a later time works for you.",
    "We're sorry the visit didn't go better, and we'd like to check what happened with the slow line.",
    "We'd like to check what happened with the late checkout request.",
    "We'd like to check what happened with the missing receipt you mention.",
    "We'd like to check what happened with the delayed shipment you describe.",
    "We'd like to check what happened with the issue that came up.",
    "We'd like to check what happened with the table that you booked.",
    "We'd like to check what happened with the cold brew order.",
    // A relative clause that only says who someone is judges nobody.
    "We'd like to check with the staff who were on duty that evening.",
    "We'd like to look into it with the server who helped you.",
    "We'd like to check with the team that worked that night.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — problems sharing one trailing attribution', () => {
  it.each([
    'Sorry about the lack of explanation and the difficulty you describe.',
    'Sorry about the wait and the noise you mention.',
    'Sorry about the lack of explanation.',
    // Paid run 5 (UG-02): the same list after "we regret".
    'We regret the lack of explanation and the difficulty you describe.',
    'We regret the lack of explanation.',
    "We're sorry about the wait at the desk, the noise and the cold room you mention.",
    'We are sorry about two mornings without hot water and the missing warning you describe.',
    // A comma or "as well as" ends an item whatever follows (review 7).
    "We're sorry about the long wait, cold food and rude service you describe.",
    "We're sorry about the wait, cold food, and rude server you describe.",
    "We're sorry about the wait as well as the cold food you describe.",
    "We're sorry about the wait you describe as well as the cold food.",
    'Our apologies for the wait and the cold food you mention.',
    // Stored run 1, PB-05.
    'We’re sorry about the pickup delay, dry carnitas, and missing quesadilla you describe.',
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    'Sorry about the long wait you describe and the trouble reaching us that you mention.',
    'Sorry about the wait and noise you describe.',
    'Sorry about the lack of explanation you mention.',
    'Sorry about the frustration and the wait you describe.',
    'We are sorry about your visit and the wait you mention.',
    // "as you describe" after the list attributes all of it (paid runs 1 to 4).
    'We are sorry about the forty-five-minute check-in, the room not being ready after three, and the air conditioning barely working, as you describe.',
    'We are sorry about your car not being ready by Wednesday and your unanswered Thursday call, as you describe.',
    'We are sorry about the wait and the noise, as you mention, and would like to check what happened.',
    'We regret the overnight radiator clanking, the heat not working until noon, and breakfast running out of coffee as you describe, and would like to check what happened.',
    // "as you describe" covers the list before it with or without a comma (test review 3).
    'Sorry about the wait and the noise as you describe.',
    'Sorry about the wait, the noise and the cold room as you mention.',
    // One determiner over two nouns is one item, after "your" as after "the".
    'Sorry about your wait and noise you describe.',
    'Our apologies for the wait you mention.',
    // Adjectives before one noun are one item; a list closes with "and" (stored run 1bp, PF-11).
    'Thanks for your kind words about our team. We’re sorry about the hard, limited waiting-room seating you describe and would like to check what happened.',
    // A relative clause after a comma is not a second item.
    "We're sorry about the wait at the front desk, which you describe in detail.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a passing gripe in praise_with_issue', () => {
  const thanks = 'Thanks so much for the kind words about our stylists.'

  it.each([
    `${thanks} Sorry about the parking.`,
    `${thanks} We apologize for the wait.`,
    'Thanks for the kind words. We are sorry the parking was tight.',
    'Thanks! We regret the parking.',
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body, 'praise_with_issue')).toContain('claim_as_fact')
  })

  it('refuses "We regret the parking" through the passing-gripe rule alone', () => {
    const body = 'Thanks! We regret the parking.'
    expect(hardCodes(body, 'complaint')).not.toContain('claim_as_fact')
    expect(hardCodes(body, 'praise_with_issue')).toContain('claim_as_fact')
  })

  // The owner accepted an occasional offer to check on a passing gripe; with that
  // offer the apology follows the general rules, and "the parking" judges nothing.
  it('leaves an apology with an offer to check to the general rules', () => {
    expect(
      hardCodes(
        'Sorry about the parking and we would like to check what happened.',
        'praise_with_issue',
      ),
    ).not.toContain('claim_as_fact')
  })

  it.each([
    `${thanks} Sorry about the parking you mention.`,
    `${thanks} We're sorry to hear about the parking you mention.`,
    `${thanks} We're sorry to hear that.`,
    thanks,
    // With an offer to check, the issue is not a passing gripe; the general rules apply.
    `${thanks} We're sorry about the trouble getting the door code and would like to check how we share it.`,
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body, 'praise_with_issue')).not.toContain('claim_as_fact')
  })

  it.each(['complaint', 'mixed'] as const)(
    'keeps a plain apology in a %s reply as it was',
    (modelCase) => {
      expect(
        hardCodes(
          "We're sorry about the parking and would like to check what happened.",
          modelCase,
        ),
      ).not.toContain('claim_as_fact')
    },
  )
})

// Forms (a) to (c) and the passing-gripe rule are English only. Spanish and
// Bulgarian keep the per-language "sorry that <fact>" check (test review 1).
describe('reply body lint v3 — claim forms outside English', () => {
  it.each([
    ['es', 'Lamentamos que el café estuviera frío.'],
    ['bg', 'Съжаляваме, че кафето беше студено.'],
  ] as const)('keeps the %s regret check: "%s"', (language, body) => {
    expect(hardCodes(body, 'complaint', language)).toContain('claim_as_fact')
  })

  it.each([
    ['es', 'complaint', 'Lamentamos la espera y el ruido que menciona.'],
    ['es', 'complaint', 'Lamentamos la espera que menciona, que duró más de una hora.'],
    ['es', 'complaint', 'Nos gustaría revisar lo que pasó con el camarero grosero.'],
    [
      'es',
      'praise_with_issue',
      'Gracias por sus palabras. Lamentamos lo del estacionamiento.',
    ],
    ['bg', 'complaint', 'Съжаляваме за чакането и шума, които описвате.'],
    [
      'bg',
      'complaint',
      'Съжаляваме за чакането, което описвате, което продължи над час.',
    ],
    [
      'bg',
      'complaint',
      'Бихме искали да проверим какво се е случило с грубия сервитьор.',
    ],
    ['bg', 'praise_with_issue', 'Благодарим за милите думи. Съжаляваме за паркинга.'],
  ] as const)(
    'leaves %s %s out of forms (a) to (c): "%s"',
    (language, modelCase, body) => {
      expect(hardCodes(body, modelCase, language)).not.toContain('claim_as_fact')
    },
  )
})

// Verification round 2: forms the first fix missed (findings 4 to 6 and 10) and
// benign replies it refused (findings 7, 8 and 12).
describe('reply body lint v3 — a contracted negation after the attribution', () => {
  it.each([
    "We're sorry about the visit you describe, which wasn't what you expected.",
    "We're sorry about the visit you describe, which wasn't the welcome we want for anyone.",
    "We're sorry about the wait you describe, as this wasn't the experience we want for you.",
    "We're sorry about the visit you describe, which wasn't a good one.",
    "We're sorry about the dishes you mention, which weren't what you expected.",
  ])('accepts "%s" like the uncontracted form', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the fries you mention, which weren't hot.",
    "We're sorry about the room you describe, which wasn't ready.",
  ])('still refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — the effect on the guest or our follow-up after the attribution', () => {
  it.each([
    "We're sorry about the wait you describe, which affected your evening.",
    "We're sorry about the wait you describe, which impacted your visit.",
    "We're sorry about the wait you describe, which disrupted your evening.",
    "We're sorry about the wait you describe, which left you frustrated.",
    "We're sorry about the wait you describe, which kept you from enjoying your evening.",
    "We're sorry about the wait you describe, which got in the way of your evening.",
    "We're sorry about the charge you describe, which caught you off guard.",
    "We're sorry about the issue you raised, which was reviewed by our manager this morning.",
    "We're sorry about the issue you raised, which our manager reviewed this morning.",
    "We're sorry about the concerns you raise, which were shared with our manager this morning.",
    "We're sorry about the issue you raised, which was passed to our kitchen team.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the wait you describe, which affected the taste of the food.",
    "We're sorry about the wait you describe, which left you waiting for an hour.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — more ways to restate the claim after the attribution', () => {
  it.each([
    "We're sorry about the wait you describe, which made you late for your show.",
    "We're sorry about the wait you describe, which meant your food arrived cold.",
    "We're sorry about the overcharge you describe, which cost you an extra twenty dollars.",
    "We're sorry about the wait you describe, because our server forgot to put in your order.",
    "We're sorry about the wait you describe, since the kitchen fell behind.",
    "We're sorry about the wait you describe, when the food finally came out cold.",
    "We're sorry about the cold food you mention, which our kitchen sent out too early.",
    // Also an admission; claim_as_fact is the code that refuses it.
    "We're sorry about the error you describe, which we should have caught.",
    "We're sorry about the wait you describe, with the food coming out cold.",
    "We're sorry about the wait you describe, as it was cold by the time it arrived.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the wait you describe, which we know was frustrating.",
    "We're sorry about the wait you describe, which our team takes seriously.",
    "We're sorry about the wait you describe, which we'd like to look into.",
    "We're sorry about the wait you describe, when your evening was meant to be special.",
    "We're sorry about the wait you describe, since it was your anniversary.",
    "We're sorry about the wait you describe, because we want every guest to feel welcome.",
    "We're sorry about the wait you describe, especially since it was your first visit.",
    // A noun or adjective after "the" is no verb (stored run 1bp, PA-06).
    "We're sorry about the weekend situation you describe with the shared parking lot and neighboring vape shop, and we'd like to check what happened.",
    "We're sorry about the parking you describe, with the seating area so close to the door.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a relative clause that judges the apology item', () => {
  it.each([
    "We're sorry about the server who was rude to you, and we'd like to look into it.",
    "We're sorry to hear about the server who was rude to you, and we'd like to look into it.",
    "We're sorry about the technician who damaged your floor, and we'd like to look into it.",
    'We apologize for the order that never arrived.',
    'We apologize for the staff member who ignored you at the counter.',
    "We're sorry about your server, who was rude to you.",
    "We're sorry about the visit and the server who was rude to you.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the evening that didn't go as you hoped.",
    "We're sorry for the experience that left you frustrated.",
    "We're sorry for anything that made you feel unwelcome.",
    "We're sorry about the meal that wasn't what you hoped for.",
    "We're sorry about the visit, and we'd like to speak with the server who helped you.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — more judged offer items', () => {
  it.each([
    "We'd like to check on the two-hour wait for food.",
    "We'd like to check on the forty-minute wait for food.",
    "We'd like to look into the server who was extremely rude to you.",
    "We'd like to look into the server who was too pushy.",
    "We'd like to look into the room that was too cold.",
    "We'd like to check on the extremely rude server.",
    "We'd like to look into the server who yelled at you.",
    "We'd like to look into the technician who damaged your floor.",
    "We'd like to look into the stylist who cut your hair too short.",
    "We'd like to look into the host who talked down to you.",
    "We'd like to check what happened with the server's rude comment.",
    "We'd like to check what happened with our host's dismissive attitude.",
    "We'd like to look into how rude our server was.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We'd like to check with the server who was on duty.",
    "We'd like to check with the staff who worked that night.",
    "We'd like to speak with the server who helped you.",
    "We'd like to speak with the server who served you.",
    "We'd like to speak with the stylist who cut your hair.",
    "We'd like to check with the team member who checked you in.",
    "We'd like to look into it with the technician who came to your home.",
    "We'd like to check with the agent who quoted you.",
    "We'd like to check with the nurse who explained your options.",
    "We'd like to check on the one-hour massage you booked.",
    "We'd like to check on the same-day appointment you requested.",
    "We'd like to look into how long the wait times are on weekends.",
    "We'd like to look into how cold the patio gets in the evening.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — more list boundaries before one attribution', () => {
  it.each([
    "We're sorry for the wait and for the cold food you describe.",
    "We're sorry about the wait and about the rude server you mention.",
    "We're sorry about the wait and also the cold food you describe.",
    "We're sorry about the long wait and a cold meal you describe.",
    "We're sorry about the wait and those cold fries you mention.",
    "We're sorry about the wait and any noise you mention.",
    'We regret both the wait and the noise you mention.',
    "We're sorry about the wait, plus the cold food you describe.",
    "We're sorry about the wait along with the cold food you describe.",
    "We're sorry about the wait, not to mention the cold food you describe.",
    "We're sorry about the wait you describe and also the cold food.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the wait and noise you describe.",
    'We regret both the wait and the noise, as you describe.',
    "We're sorry for the frustration and for the wait you describe.",
    "We're sorry about your visit and also the noise you mention.",
    "We're sorry about the wait you describe and the frustration it caused.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a passing gripe the guest felt', () => {
  const thanks = 'Thank you for the wonderful review.'

  it.each([
    `${thanks} We're sorry the wait felt long to you, and we appreciate your patience.`,
    `${thanks} We're sorry the wait seemed long to you.`,
    `${thanks} We're sorry your wait felt longer than you'd like.`,
    `${thanks} We're sorry about the wait, which you felt was too long.`,
    `${thanks} We're sorry about the wait that felt too long to you.`,
    `${thanks} We are sorry for the trouble with parking.`,
    `${thanks} We apologize for the inconvenience with parking.`,
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body, 'praise_with_issue')).not.toContain('claim_as_fact')
  })

  it.each([
    `${thanks} We're sorry the wait was long.`,
    `${thanks} Sorry about the parking.`,
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body, 'praise_with_issue')).toContain('claim_as_fact')
  })

  it('still refuses difficulties with our office in a list (stored run 5, UG-09)', () => {
    expect(
      hardCodes(
        "We're sorry about the difficulties with our office and the phone interaction you describe.",
      ),
    ).toContain('claim_as_fact')
  })

  it('still refuses trouble reaching us as a second item', () => {
    expect(
      hardCodes("We're sorry about the wait you describe and the trouble reaching us."),
    ).toContain('claim_as_fact')
  })
})

// Replies a good manager would write; none states the guest's claim as fact.
describe('reply body lint v3 — realistic benign replies', () => {
  it.each([
    [
      'complaint',
      "Thank you for taking the time to share this. We're sorry the evening was not what you hoped for, and we'd like to look into the wait you describe. Please call us at the restaurant so we can learn more.",
    ],
    [
      'complaint',
      "Thank you for your feedback. We're sorry about the wait you describe, which is not the welcome we want for anyone. We'd like to look into the timing of your visit with our kitchen team.",
    ],
    [
      'complaint',
      "We're sorry to hear about your visit. We'd like to check with the staff who were on duty that night about the service you describe.",
    ],
    [
      'complaint',
      "Thank you for letting us know. We're sorry about the wait you describe, as this wasn't the experience we want for you. Please reach out so we can learn more.",
    ],
    [
      'complaint',
      "We're sorry about the cold food you mention, which wasn't what you expected from us. We'd like to speak with the server who helped you that evening.",
    ],
    [
      'complaint',
      "We're sorry about the visit you describe, which affected your whole evening. We'd like to check with the team that worked that night.",
    ],
    [
      'complaint',
      "We're sorry about the issue you raised, which our manager reviewed this morning. Please call us so we can hear more.",
    ],
    [
      'complaint',
      "Thank you for the feedback. We're sorry about the wait and the noise, as you describe, and we'd like to check with the team that worked that night.",
    ],
    [
      'complaint',
      "We're sorry for the frustration and the wait you describe, and we'd like to look into the timing of your appointment with the technician who came to your home.",
    ],
    [
      'complaint',
      "We're sorry about the delay you describe, which disrupted your plans for the day. We'd like to check on the timing of your order with our kitchen.",
    ],
    [
      'complaint',
      "We're sorry about the visit you describe, especially since it was your anniversary, and we'd like to look into what happened.",
    ],
    [
      'mixed',
      "Thank you for the kind words about our patio. We're sorry the wait felt long to you, and we'd like to look into how we pace our weekend service.",
    ],
    [
      'mixed',
      "Thanks for the kind words about the pasta. We're sorry about the noise you mention, which kept you from enjoying your conversation, and we'd like to check on how we seat larger parties.",
    ],
    [
      'mixed',
      "Thank you for the review. We're glad you liked the haircut, and we're sorry about the wait you describe at check-in. We'd like to speak with the stylist who cut your hair about scheduling.",
    ],
    [
      'praise_with_issue',
      "Thank you so much for the lovely words about our front desk. We're sorry the wait felt long to you, and we appreciate your patience.",
    ],
    [
      'praise_with_issue',
      'Thanks for the kind words about our stylists. We are sorry for the trouble with parking.',
    ],
    [
      'praise_with_issue',
      "Thank you for the wonderful review. We're sorry your wait felt longer than you'd like.",
    ],
    [
      'money',
      "Thank you for your review. We're sorry about the charge you describe, which caught you off guard. We'd like to look into your bill with our billing team, so please call our office.",
    ],
    [
      'money',
      "Thank you for reaching out. We understand how frustrating a billing question can be, and we'd like to check on the invoice you mention with our office manager.",
    ],
    [
      'money',
      "We're sorry about the pricing concern you raise, which was passed to our manager. Please call us so we can go over your bill.",
    ],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })
})

// Verification round 3: a relative clause in an offer or an apology item is a
// claim only when it holds a harm or failure verb, a verdict or an intensifier.
// Any other verb names who did the service or what an item was (regression 1).
describe('reply body lint v3 — a neutral relative clause names who did the service', () => {
  it.each([
    "We're sorry about the event you describe, and we'd like to look into it with the coordinator who planned your event.",
    "We're sorry about the booking issues you describe, and we'd like to look into them with the agent who managed your booking.",
    "We'd like to check with the server who waited on your table.",
    "We'd like to look into it with the technician who replaced your water heater.",
    "We'd like to look into it with the team member who detailed your car.",
    "We'd like to check with the mechanic who tuned up your bike.",
    "We'd like to look into it with the crew who moved your furniture.",
    "We'd like to check with the crew who mowed your lawn.",
    "We'd like to check with the technician who sprayed your home.",
    "We'd like to look into the package that included your credit.",
    "We'd like to look into the charge you mention and the deposit that secured your booking.",
    "We'd like to look into the order you placed and the driver who dropped off your food.",
    "We'd like to look into the charge that appeared on your bill.",
    "We'd like to check with the staff member who rushed over to help you.",
    "We're sorry to hear about the server who waited on you, and we'd like to look into it.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We'd like to look into the server who shouted at you.",
    "We'd like to look into the technician who scratched your floor.",
    "We'd like to check with the agent who hung up on you.",
    "We'd like to check with the stylist who rushed your appointment.",
    "We'd like to look into the driver who lost your package.",
    "We'd like to look into the cashier who charged you twice.",
    "We'd like to check with the clerk who double-charged your card.",
    "We'd like to check with the agent who overcharged you.",
    "We'd like to look into the host who insulted you.",
    "We'd like to look into the server who forgot your drinks.",
    "We'd like to look into the staff member who refused to help you.",
    "We'd like to look into the technician who never showed up.",
    "We'd like to look into the server who didn't bring your drinks.",
    "We'd like to look into the mover who broke your lamp.",
    "We'd like to look into the server who spoke rudely to you.",
    "We'd like to look into the server who accidentally spilled wine on you.",
    "We'd like to look into the package that was lost.",
    "We're sorry about the server who shouted at you.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

// Regression 2: after the guest's account, the effect on the guest's own visit,
// expectations or occasion is not a restated claim.
describe('reply body lint v3 — the effect on the guest’s visit or occasion after the attribution', () => {
  it.each([
    "We're sorry about the stay you describe, which didn't meet your expectations.",
    "We're sorry about the stay you describe, which wasn't up to your expectations.",
    "We're sorry about the meal you describe, which didn't live up to your expectations.",
    "We're sorry about the visit you describe, which fell short of what you expected.",
    "We're sorry about the wait you describe, which made your visit less enjoyable.",
    "We're sorry about the wait you describe, which took away from your evening.",
    "We're sorry about the wait you describe, which cut into your evening.",
    "We're sorry about the wait you describe, which spoiled part of your celebration.",
    "We're sorry about the shuttle delay you describe, which we know added stress to your travel day.",
    "We're sorry about the noise you mention, which we understand made it hard to rest.",
    "We're sorry about the delay you describe, since it was a special occasion for you.",
    "We're sorry about the delay you mention, as it was clearly an important night for you.",
    "We're sorry about the delay you mention, since it was a big night for your family.",
    "We're sorry about the wait you describe, when it was meant to be a celebration.",
    "We're sorry about the shuttle delay you describe, with your flight leaving that morning.",
    "We're sorry about the wait you describe, and the impact it had on your evening.",
    "We're sorry about the wait you describe, as the delay cut into your evening.",
    "We're sorry about the wait you describe, which came at the end of a long day for you.",
    "We're sorry about the music you mention, which was louder than you'd like.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the wait you describe, which came out cold for your dinner.",
    "We're sorry about the wait you describe, which arrived late for your party.",
    "We're sorry about the cake you mention, which wasn't ready for your appointment.",
    "We're sorry about the server you mention, who was rude during your visit.",
    "We're sorry about the server you mention, who ruined your evening.",
    "We're sorry about the dinner you describe, as it was a cold meal.",
    "We're sorry about the wait you describe, with your food coming out cold.",
    "We're sorry about the wait you describe, with your table being given away.",
    "We're sorry about the cold food you mention, which our kitchen sent out too early for your dinner.",
    "We're sorry about the wait you describe, since the kitchen fell behind on your dinner.",
    "We're sorry about the cake you mention, which was forgotten on your birthday.",
    "We're sorry about the order you describe, which was a disaster for your party.",
    "We're sorry about the wait you describe, which lasted most of your evening.",
    "We're sorry about the noise you describe, which went on all night during your stay.",
    "We're sorry about the noise you mention, which came from an event next door.",
    "We're sorry about the service you describe, which was slow for your dinner.",
    "We're sorry about the service you describe, which was slow on a busy night.",
    // Stored run 1 PD-09 and run 2 NA-02: detail restated after the attribution.
    "We're glad the friendly staff and upstairs yoga room make the gym a good fit. Sorry about the parking trouble you describe, with the lot filling quickly and two-hour street limits. We'd like to check what happened.",
    'We are sorry about the three weeks without mowing you describe, along with the knee-high grass and HOA notice. We would like to check what happened.',
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

// Regression 4: "for you", "than you hoped" and "what you expected" keep the
// issue the guest's own sense of it.
describe('reply body lint v3 — the guest’s own sense of the issue', () => {
  const thanks = 'Thank you for the great review!'

  it.each([
    `${thanks} We're sorry the parking was a challenge for you.`,
    `${thanks} We're sorry parking wasn't easier for you.`,
    `${thanks} We're sorry the wait was longer than you hoped.`,
    `${thanks} We're glad you enjoyed the food, and we're sorry the music was louder than you'd like.`,
    `${thanks} We're glad you enjoyed the food, and we're sorry the parking was not easy for you.`,
  ])('accepts "%s" in praise_with_issue', (body) => {
    expect(hardCodes(body, 'praise_with_issue')).not.toContain('claim_as_fact')
  })

  it('accepts a takeout order that was not what the guest expected', () => {
    expect(
      hardCodes(
        "Thanks for letting us know. We're sorry your takeout order wasn't what you expected, and we understand how disappointing that is after a long day. We'd like to look into what happened with your order.",
      ),
    ).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry the server was rude to you.",
    "We're sorry the table wasn't ready for you.",
    "We're sorry the steak was not what you ordered.",
  ])('still refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it(`still refuses "${thanks} We're sorry the parking was tight." in praise_with_issue`, () => {
    expect(
      hardCodes(`${thanks} We're sorry the parking was tight.`, 'praise_with_issue'),
    ).toContain('claim_as_fact')
  })
})

// Miss 12: "to hear about" before a verdict on a person, and offers to review or
// to follow up on something, are checked like "sorry about" and "look into".
// Round 4: any other problem after "to hear" is the guest's account, as at HEAD.
describe('reply body lint v3 — "to hear about", "review" and "follow up on"', () => {
  it.each([
    "We're sorry to hear about the rude server.",
    "We'd like to review what happened with the rude server.",
    "We'd like to follow up on the missing order.",
    "We'd like to review the double charge.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We're sorry to hear that the cold food spoiled your evening.",
    "We're sorry to hear about the trouble reaching us.",
    "We're sorry to hear about your visit.",
    "We're sorry to hear about the wait you describe.",
    "We'd like to follow up on your visit.",
    "We'd like to follow up on your order.",
    "We'd like to follow up on your appointment.",
    "We'd like to review your bill with you.",
    "We'd like to follow up with you about the delay you mention.",
    'Thank you for the review of our new patio menu.',
    "We're sorry about the wait you describe, and we'd like to look into what happened to make sure that never happens again.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})
