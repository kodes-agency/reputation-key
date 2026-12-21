import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Verification round 4: "to hear about" is the guest's account again, item names
// are no verdicts, a relative clause holding a failure anywhere is a claim, and
// a clause about the guest's occasion no longer shields what follows it.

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

describe('reply body lint v3 — each disputed detail needs its own attribution', () => {
  it.each([
    [
      'money',
      'Sorry about the minibar charge you mention for an unopened minibar and the amenity fee you say wasn’t mentioned when booking. We’d like to check those charges and the two emails you mention.',
    ],
    [
      'mixed',
      "We're sorry about the twelve-day repair timeline you describe compared with the four days quoted, and the repeated update calls you mention. We'd like to check what happened. We're glad the transmission is shifting smoothly so far.",
    ],
    [
      'complaint',
      'Sorry about the rattling AC that you say wouldn’t cool below seventy-four, and the missed housekeeping you mention on day two. We’d like to check what happened with both.',
    ],
    [
      'money',
      'Sorry about the two charges you mention for one app order, with the second still showing after a week. We’d like to check it.',
    ],
    [
      'money',
      'We are sorry about the missing refund and the processing delay you mention.',
    ],
  ] as const)('refuses a %s reply that concedes a detail in “%s”', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).toContain('claim_as_fact')
  })

  it.each([
    'We are sorry about the registration deposit you expected back and the processing update you mention. We would like to check its status.',
    'We’re sorry about the registration deposit you expected back, which you say is still pending. We’d like to check its status.',
    'Sorry about the charges you mentioned. We’d like to check them with you.',
    'We’d like to check the minibar charge you mention and the amenity fee you describe.',
  ])('accepts a check on the guest’s account in “%s”', (body) => {
    expect(hardCodes(body, 'money')).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — "to hear about" is the guest’s account', () => {
  it.each([
    [
      'mixed',
      "Thank you for telling us you enjoyed painting with us. We're sorry to hear about the late start and would like to check the workshop schedule.",
    ],
    ['complaint', `${thanks} We're sorry to hear about the long wait.`],
    ['complaint', `${thanks} We're sorry to hear about the smoky smell in your room.`],
    ['complaint', `${thanks} We're sorry to hear about the late checkout request.`],
    ['complaint', `${thanks} We're sorry to hear about the short notice.`],
    ['complaint', `${thanks} We're sorry to hear about the small portions.`],
    ['complaint', `${thanks} We're sorry to hear about the tight parking.`],
    ['complaint', `${thanks} We're sorry to hear about the unexpected fee.`],
    [
      'complaint',
      `${thanks} We're sorry to hear that our late-night menu didn't have what you wanted.`,
    ],
    [
      'complaint',
      'We are sorry to hear about the long wait at check-in after your flight. Waiting so long at the desk is a difficult start, particularly after a day of travel.',
    ],
    ['complaint', `${thanks} We're sorry to hear the food was cold.`],
    ['complaint', "We're sorry to hear that the cold food spoiled your evening."],
    ['complaint', "We're sorry to hear about the trouble reaching us."],
    [
      'complaint',
      "We're sorry to hear about the scratched dresser and the calls you describe.",
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear about the rude awakening from the construction next door.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear about the harsh winter weather on your trip.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear about the abrupt change to your travel plans.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear the lazy river was closed during your stay.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear about the rude guests at the next table.`,
    ],
    ['complaint', `${thanks} We're sorry to hear about the server who waited on you.`],
    ['complaint', `${thanks} We're sorry to hear about your flight that was cancelled.`],
    [
      'praise_with_issue',
      "Thank you for staying with us. We're sorry to hear about your delayed flight, and we're glad the front desk could get you settled.",
    ],
    [
      'praise_with_issue',
      "Thank you for your review. We're sorry to hear about your long drive, and we're glad dinner made up for it.",
    ],
    [
      'praise_with_issue',
      "Thank you for your review. We're sorry to hear about your bad back, and we hope the massage helped.",
    ],
    [
      'praise_with_issue',
      "Thank you for your review. We're sorry to hear about your long day of travel, and we're glad the room was ready.",
    ],
    [
      'praise_with_issue',
      "Thank you for visiting. We're sorry to hear about your broken arm, and we're glad the ramp made getting in easier.",
    ],
    [
      'praise_with_issue',
      "Thank you for staying with us. We're sorry to hear about your flight, and we're glad the front desk could get you settled.",
    ],
    [
      'praise_with_issue',
      'It’s great to hear you enjoyed the hotel and the bed. We know the small details in a bathroom matter, so we’re sorry to hear about the dust on the mirror and sink.',
    ],
    [
      'money',
      'We’re sorry the late checkout fee has caused you concern. We’d be happy to look at it with you.',
    ],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry to hear about the rude server.",
    "We're sorry to hear that our host was rude to you.",
    "We're sorry to hear that our front desk agent was so dismissive.",
    "We're sorry to hear our technician was short with you.",
    "We're sorry to hear our staff were careless with your luggage.",
    "We're sorry to hear about the unprofessional staff at check-in.",
    "We're sorry to hear about the server who rolled her eyes at you.",
    "We're sorry to hear about the manager who refused to help you.",
    // Without "to hear", a judged problem stays a claim, as before.
    "We're sorry about the late start.",
    "We're sorry about the long wait.",
    'We regret the lack of explanation.',
    "We're sorry about the double-charge on your card.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the late-night menu you mention.",
    "We're sorry about the short-staffed evening you describe.",
  ])('accepts a compound after "about" with the guest’s account: "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each(["We're sorry about the late-night menu running out early."])(
    'does not match a compound by its prefix: "%s"',
    (body) => {
      expect(hardCodes(body)).not.toContain('claim_as_fact')
    },
  )
})

describe('reply body lint v3 — item names after "review" and "follow up"', () => {
  it.each([
    `${thanks} We'd like to review your double room reservation with our front desk manager.`,
    `${thanks} We'd like to check on the double queen room you booked.`,
    `${thanks} We'd like to review the cold storage log for that night.`,
    `${thanks} We'd like to follow up on the cold brew order.`,
    `${thanks} We'd like to follow up on the double cheeseburger order.`,
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We'd like to review the double charge.",
    "We'd like to follow up on the double charges on your card.",
    "We'd like to look into the double-charged card.",
    "We'd like to check on the double billing.",
    "We'd like to follow up on the cold food.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a relative clause that did not go as the guest hoped', () => {
  it.each([
    `${thanks} We're sorry about the appointment that didn't work out for you.`,
    `${thanks} We're sorry about the visit that didn't quite work out.`,
    `${thanks} We're sorry about the evening that didn't turn out as you planned.`,
    `${thanks} We're sorry about a stay that wasn't the relaxing getaway you hoped for.`,
    `${thanks} We're sorry about a visit that wasn't the experience you were looking for.`,
    `${thanks} We're sorry about a dinner that didn't end the way you wanted.`,
    `${thanks} We're sorry about the haircut that wasn't cut the way you hoped.`,
    `${thanks} We're sorry your color didn't turn out the way you hoped.`,
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the technician who didn't turn up.",
    "We're sorry about the order that didn't arrive.",
    "We're sorry about the room that wasn't clean.",
    "We're sorry the table you wanted wasn't ready.",
    "We're sorry the kitchen didn't send the sauce you wanted.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

// Round 5 removed the verdict-anywhere, lateness, "missing from" and reduced-relative rules;
// only a harm or failure act in the clause still counts.
describe('reply body lint v3 — a failure anywhere in a relative clause', () => {
  it.each([
    "We'd like to check with the driver who left your package out in the rain.",
    "We'd like to review the bill that included items you didn't order.",
    "We'd like to check with the housekeeper who walked in on you without knocking.",
    "We'd like to follow up with the nurse who brushed off your concerns.",
    "We'd like to review what happened with the valet who dinged your car door.",
    "We'd like to review the invoice that charged you for parts we never installed.",
    "We'd like to follow up with the guide who left your group behind at the trailhead.",
    "We'd like to check with the agent who gave your table away.",
    "We'd like to look into the cashier who short-changed you.",
    "We'd like to look into the server who ignored your table for twenty minutes.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We'd like to look into it with the coordinator who planned your event.",
    "We'd like to look into this with the crew who moved your furniture.",
    "We'd like to check with the driver who dropped off your food.",
    "We'd like to follow up with the technician who replaced your water heater.",
    "We'd like to check with the technician who fixed your broken water heater.",
    "We'd like to check with the crew who repaired the cracked driveway.",
    "We'd like to check with the agent who found your missing luggage.",
    "We'd like to check with the mechanic who diagnosed what was wrong with your car.",
    "We'd like to check with the mechanic who explained what was wrong with your brakes.",
    "We'd like to check with the manager who can tell us what went wrong.",
    "We'd like to check with the team who stayed late to help you.",
    "We'd like to check with the team that was on duty late that night.",
    "We'd like to check with the guide who led your late-afternoon tour.",
    "We'd like to check with the driver who left your package at the front door.",
    "We'd like to check with the crew who left your yard spotless.",
    "We'd like to check with the team who handles missing items.",
    "We'd like to check with the housekeeper who brought extra blankets on that cold night.",
    "We'd like to check with the server who brought your cold brew.",
    "We'd like to look into the reservation our host made for you.",
    "We'd like to look into the cake our baker made for your party.",
    "We'd like to check that the charge is reversed.",
    "We'd like to look into the order that didn't arrive as you describe.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — the guest’s occasion does not shield what follows', () => {
  it.each([
    "Thank you for your review. We're sorry about the wait you describe, which ruined your anniversary because our kitchen fell behind.",
    "Thank you for your review. We're sorry about the evening you describe, which didn't meet your expectations because the steak was overcooked.",
    "Thank you for your review. We're sorry about the visit you mention, which fell short of what you expected after our staff ignored you.",
    "Thank you for your review. We're sorry about the dinner you describe, when it was meant to be your night and the food came out cold.",
    "Thank you for your review. We're sorry about the service you describe, since it was your birthday and our server forgot your cake.",
    "We're sorry about the meal you describe, which wasn't up to code.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the wait you describe, which made your evening less special.",
    "We're sorry about the delay you describe, since it was a special occasion for you.",
    "We're sorry about the wait you describe, which cut into your evening when you were celebrating.",
    "We're sorry about the wait you describe, which affected your evening and left you frustrated.",
    "We're sorry about the delay you mention, since it was your birthday and you had plans after.",
    "We're sorry about the wait you describe, which took away from your evening and made it hard to relax.",
    "We're sorry about the wait you describe, which ruined your anniversary dinner and your plans after.",
    // Our own standard after the account is no restated claim (rev2 l2#6).
    "We're sorry about the visit you describe, which wasn't up to the standard we set for ourselves.",
    "We're sorry about the visit you describe, which was not up to our standards.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})

describe('attributed items keep their own boundaries', () => {
  it.each([
    "We're sorry about the fee you describe. We'd like to check why that fee was added twice.",
    "We're sorry about the payment concern you mention. We'd like to see why those payments were duplicated.",
    "We're sorry about the rude response to the deposit you expected back and the processing update you mention.",
    "We're sorry about the unreturned deposit you expected back and the processing update you mention.",
    "We're sorry about the missed deadline for the deposit you expected back and the processing update you mention.",
    'Sorry about the minibar charge you mention for a minibar that was never opened.',
    'Sorry about the two charges you mention for one order with the second still showing after a week.',
    'Sorry about the rattling AC you say would not cool the room.',
    'Sorry about the rattling AC you say wouldn’t cool the room.',
    'Sorry about the processing delay you mention and the unreturned deposit you expected back.',
    'Sorry about the missing items and the wait you describe in your review.',
    "We're sorry about the charge you mention, which was incorrect, and the extra fee as you describe.",
    "We're sorry about the charge you mention for one order, with the second still showing and the extra fee as you describe.",
    "We're sorry to hear our staff were rude about the fee you question. We'd like to check it.",
    'Sorry about the rude response to the charge you question and the delay you mention.',
    'Sorry about the minibar charge you question and the hidden fee.',
  ])('a separate verdict stays outside the attribution: %s', (body) => {
    expect(hardCodes(body, 'money')).toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the fee you mention. We'd like to check whether that fee was added twice.",
    "We're sorry about the payments you describe. We'd like to check those charges.",
    "We're sorry about the charge you mention. We can understand why that was frustrating.",
    'We are sorry about the processing update you mention and the registration deposit you expected back.',
    'Sorry about the two charges you mention for one order, with the second still showing as you describe.',
    "We're sorry about the price you mention compared with the quote in your review. We'd like to check.",
    'We’re sorry about the minibar charge you question and the amenity fee you say wasn’t mentioned at booking. We’d like to check both items.',
    'You mention the repair running past the quoted time, and we are sorry about that and the trouble getting updates you describe.',
    'You describe a longer repair than estimated, and we are sorry about that and the difficulty you mention getting updates.',
    'Sorry about the charge you mention for the minibar you say you did not use.',
    'We are sorry about the registration deposit you expected back and the processing update you mention.',
    'Sorry about the plain waffle you mention instead of the chocolate-chip one you ordered.',
    "Sorry about the rattling AC you mention. We'd like to check it.",
  ])('the guest accounts for both items: %s', (body) => {
    expect(hardCodes(body, 'money')).not.toContain('claim_as_fact')
  })
})
