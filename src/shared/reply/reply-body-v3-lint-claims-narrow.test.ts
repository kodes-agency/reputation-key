import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Verification round 5: the broad relative-clause rules are gone, a person verdict after
// "to hear" needs one of our people, item names with "cold" are no verdict, and a clause
// about the guest's own family member is theirs.

type ModelCase = ReplyBodyV3LintInput['modelCase']

const hardCodes = (body: string, modelCase: ModelCase = 'complaint') =>
  lintReplyBodyV3({
    body,
    language: 'en',
    rating: modelCase === 'praise_with_issue' ? 4 : modelCase === 'mixed' ? 3 : 2,
    modelCase,
    avoidTerms: [],
    reviewText: 'x',
    reviewWordCount: 30,
  })
    .filter((finding) => finding.severity === 'hard')
    .map((finding) => finding.code)

const thanks = 'Thank you for your feedback.'

describe('reply body lint v3 — a relative clause names who did the job', () => {
  it.each([
    "Thank you for letting us know. We're sorry to hear the water heater is leaking again, and we'd like to follow up with the plumber who came out for the leaking water heater.",
    "Thank you for your feedback. We'd like to review the quote our technician gave you for the broken spring and walk you through each part of it.",
    "Thank you for your review. We're sorry about the wait you describe, and we'd like to follow up with the team that responded to your call about the clogged drain.",
    "Thank you for raising this. We'd like to check with the crew that came out after the storm for the damaged shingles.",
    `${thanks} We'd like to follow up with the technician who came out for the broken AC unit.`,
    `${thanks} We'd like to check with the tech who answered your call about the cracked windshield.`,
    `${thanks} We'd like to check with the nurse who took your call about the missing paperwork.`,
    "Thank you for your feedback. We're sorry about the noise you describe, and we'd like to follow up with the manager who was on the late shift.",
    "Thank you for your review. We're sorry about the crowding you describe, and we'd like to check with the instructor who ran the late class that evening.",
    "Thank you for your review. We're sorry about the missing items you describe, and we'll double-check that nothing is missing from your order before it leaves next time.",
    `${thanks} We'd like to check with the exterminator who sprayed for the stinging wasps under your deck.`,
    `${thanks} We'd like to check with the hygienist who cleaned around your cracked filling.`,
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We'd like to check with the driver who left your package out in the rain.",
    "We'd like to check with the agent who gave your table away.",
    "We'd like to look into the server who ignored your table for twenty minutes.",
    "We'd like to review what happened with the valet who dinged your car door.",
    "We'd like to look into the cashier who short-changed you.",
    "We'd like to follow up with the nurse who brushed off your concerns.",
    "We'd like to review the bill that included items you didn't order.",
    "We'd like to look into the server who was rude to you.",
    "We're sorry about the order that never arrived.",
    "We're sorry about the technician who didn't turn up.",
    "We'd like to check with the plumber who damaged your floor.",
  ])('still refuses a harm in the clause: "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a verdict after "to hear" needs one of our people', () => {
  it.each([
    [
      'complaint',
      "Thank you for letting us know. We're sorry to hear the mosquitoes have been so aggressive in your yard this summer, and we'd like to schedule a follow-up visit.",
    ],
    [
      'mixed',
      `${thanks} We're sorry to hear the geese were so aggressive near the pond, and we'd like to look at signage there.`,
    ],
    [
      'mixed',
      "Thanks for camping with us. We're sorry to hear the trails were so sloppy after the rain, and we'd like to look at adding gravel to the main loop.",
    ],
    [
      'complaint',
      "Thank you for your feedback. We're sorry to hear the summer heat was so harsh on your lawn, and we'd like to have our crew take another look at the brown patches you mention.",
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear the winter was so harsh on your roof, and we'd like to schedule an inspection.`,
    ],
    [
      'complaint',
      "Thank you for your review. We're sorry to hear you were rudely awakened by the construction next door, and we'd like to look at how we let guests know about nearby work.",
    ],
    [
      'complaint',
      "Thank you for your review. We're sorry to hear the kids got impatient waiting for a table, and we'd like to look at how we pace seating on busy nights.",
    ],
    [
      'praise_with_issue',
      "Thank you for the great review! We're sorry to hear your little one got impatient during the wait, and we're glad the balloon animals helped.",
    ],
    [
      'praise_with_issue',
      `${thanks} We're sorry to hear your toddler was impatient in the waiting room, and we'd like to add a few more toys.`,
    ],
    [
      'mixed',
      "We're glad the steak hit the spot. We're sorry to hear the bill came as a rude surprise, and we'd like to review how our specials are priced on the menu.",
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear the call dropped so abruptly, and we'd like to look into our phone line.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear the kids got impatient with our server during the long wait.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear the cleaning agent was so harsh on your floors.`,
    ],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry to hear about the rude server.",
    "We're sorry to hear that our host was rude to you.",
    "We're sorry to hear about the staff member who was dismissive.",
    "We're sorry to hear our server was short with you.",
    "We're sorry to hear the receptionist was so dismissive when you called.",
    "We're sorry to hear about the bartender who was condescending toward you.",
    "We're sorry to hear our staff were careless with your luggage.",
    "We're sorry to hear that one of our servers was rude to your family.",
    "We're sorry to hear that she was rude to you.",
    "We're sorry to hear the technician was impatient with you.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — items named with "cold"', () => {
  it.each([
    [
      'mixed',
      "Thank you for your review. We'd like to look at the cold case and how we stock it on weekends.",
    ],
    ['complaint', `${thanks} We'd like to look into the cold water line in your unit.`],
    ['mixed', `${thanks} We'd like to look at our cold-pressed juice selection.`],
    ['mixed', `${thanks} We'd like to review the cold cuts we offer at lunch.`],
    ['complaint', `${thanks} We'd like to follow up on the cold call you received.`],
    ['mixed', `${thanks} We'd like to look at the cold-brew options on our menu.`],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })

  it.each([
    "We'd like to follow up on the cold food.",
    "We'd like to look into the cold fries.",
    "We'd like to check on the cold room you were given.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a clause about the guest’s own family member', () => {
  it.each([
    [
      'mixed',
      `${thanks} We're sorry to hear about your son, who missed the first day of camp because of his flight.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry about your daughter, who missed her lesson while she was sick.`,
    ],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })

  it.each([
    "We'd like to follow up with our server, who ignored your son.",
    "We're sorry about our server, who ignored your son.",
    "We're sorry to hear about the server who ignored your son.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

// Round 9: an account covers the noun it follows. A verdict in a detail after it, a comparison
// after it, a verdict on the noun before "that you say …" or a clause after a short detail is
// the business's own statement. An item with its own expectation is the guest's account.
describe('reply body lint v3 — each disputed detail needs its own account', () => {
  it.each([
    [
      'money',
      "Sorry about the room service charge you describe for an unused order. We'd like to check it.",
    ],
    ['money', "We'd like to check the room charge you mention for the wrong room type."],
    ['money', "We're sorry about the late fee you mention on a bill never sent to you."],
    [
      'mixed',
      "We're sorry about the three-week wait you describe compared to the one week promised.",
    ],
    [
      'mixed',
      "We'd like to check the cost you mention versus the estimate given at drop-off.",
    ],
    [
      'complaint',
      "Sorry about the dripping faucet that you say kept you up. We'd like to check it.",
    ],
    [
      'complaint',
      "We're sorry about the flickering lights which you said never got fixed.",
    ],
    [
      'money',
      'Sorry about the deposit you mention on your card, with the hold still pending after ten days.',
    ],
    [
      'money',
      'Sorry about the fee you mention on your invoice, which was never explained to you.',
    ],
    ['money', "We're sorry about the refund and the delay you mention."],
    [
      'money',
      'Sorry about the refund you expected that never arrived and the delay you mention.',
    ],
  ] as const)('refuses a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).toContain('claim_as_fact')
  })

  it.each([
    [
      'money',
      "Sorry about the two charges you mention for one order. We'd like to check them.",
    ],
    [
      'money',
      "Sorry about the charge you mention for your recent stay. We'd like to check it.",
    ],
    ['complaint', 'Sorry about the wait you describe for a table on Saturday.'],
    [
      'money',
      'Sorry about the minibar charge you mention for a minibar you say you never opened.',
    ],
    ['money', "We'd like to check the fee you mention for the cold brew you ordered."],
    ['money', "We'd like to check the bill you mention for the cracked crown."],
    ['money', "We'd like to check the quote you describe for the broken spring."],
    ['money', 'Sorry about the cleaning fee you mention for the stained carpet.'],
    [
      'mixed',
      "We're sorry about the timeline you describe compared with what you expected.",
    ],
    [
      'mixed',
      "We're sorry about the twelve days you describe compared with the four you say you were quoted.",
    ],
    [
      'complaint',
      "Sorry about the AC that you say wouldn't cool below 74. We'd like to check it.",
    ],
    [
      'complaint',
      "Sorry about the rattling you mention from the AC. We'd like to check it.",
    ],
    [
      'complaint',
      'Sorry about the noise you describe on the second night, which affected your rest.',
    ],
    [
      'money',
      "We're sorry about the refund you expected back and the delay you mention.",
    ],
    [
      'money',
      "We're sorry about the deposit you were expecting and the update you describe.",
    ],
    [
      'money',
      "Sorry about the charge you mention on your card, which we'd like to check.",
    ],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })
})

// Round 9 regressions: a substitution set against what the guest ordered, booked or asked for is
// the guest's own side of the account. Only a commitment of ours (quoted, promised, an estimate)
// in the comparison is stated as fact.
describe('reply body lint v3 — a comparison is a claim only against our commitment', () => {
  it.each([
    "We're sorry about the oat milk latte you describe instead of the whole milk one, and we'd like to check what happened with your order.",
    'Sorry about the plain bagel you mention instead of the sesame one you ordered, and the wait to replace it.',
    'Sorry about the queen room you mention instead of the king you booked.',
    "We're sorry about the decaf you mention rather than the regular you asked for.",
    "We're sorry about the wait you describe compared with your last visit.",
    "We're sorry about the plain muffin you describe instead of the blueberry one listed on our menu.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the two hours you describe instead of the forty minutes promised.",
    'Sorry about the total you mention compared with the estimate you were given.',
    'Sorry about the nightly price you mention versus the advertised rate.',
    "We're sorry about the six weeks you describe instead of the two weeks scheduled.",
    'Sorry about the room rate you mention compared with the price listed online.',
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body, 'mixed')).toContain('claim_as_fact')
  })
})
