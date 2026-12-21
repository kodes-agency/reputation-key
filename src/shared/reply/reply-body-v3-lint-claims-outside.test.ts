import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Verification round 6: someone who is not one of ours, a product or part named with a
// verdict word, and a clause about the weather, a pest or the guest's own travel are no
// claim. Each exemption keeps a counterpart that still states the claim.

type ModelCase = ReplyBodyV3LintInput['modelCase']

const RATINGS: Readonly<Record<ModelCase, number>> = {
  complaint: 2,
  mixed: 3,
  money: 2,
  praise: 5,
  praise_with_issue: 4,
  serious: 1,
  unclear: 3,
}

const hardCodes = (body: string, modelCase: ModelCase = 'complaint') =>
  lintReplyBodyV3({
    body,
    language: 'en',
    rating: RATINGS[modelCase],
    modelCase,
    avoidTerms: [],
    reviewText: 'x',
    reviewWordCount: 30,
  })
    .filter((finding) => finding.severity === 'hard')
    .map((finding) => finding.code)

const thanks = 'Thank you for your feedback.'

describe('reply body lint v3 — a verdict after "to hear" on someone who is not ours', () => {
  it.each([
    [
      'complaint',
      "We're sorry to hear your DoorDash driver was rude at the door. Deliveries are handled by DoorDash, but we'd like to pass your feedback along and look at how we pack fries for the trip.",
    ],
    [
      'mixed',
      "Thank you for the kind words about our doorman. We're sorry to hear your Uber driver was rude on the way in, and we're glad our team made up for it.",
    ],
    [
      'mixed',
      "Thank you for staying with us. We're sorry to hear the staff at the airport were so rude, and we're glad your stay helped turn the trip around.",
    ],
    [
      'mixed',
      `${thanks} We're sorry to hear the flight attendant was rude to you on the way here, and we're glad your stay went smoothly.`,
    ],
    [
      'complaint',
      `${thanks} We're sorry to hear the insurance rep was dismissive when you called, and we'd like to help you with the paperwork.`,
    ],
    [
      'mixed',
      `${thanks} We're sorry to hear the tow truck driver was rude, and we're glad our team could get your car back on the road.`,
    ],
    [
      'praise',
      "Thank you for the wonderful review! We're sorry to hear your old stylist was condescending about your curls, and we're so happy you feel understood here.",
    ],
    [
      'praise',
      "Thank you for the great review! We're sorry to hear your last mechanic was dismissive, and we're glad our team took the time to explain everything.",
    ],
    [
      'praise',
      "Thank you for the great review! We're sorry to hear your previous groomer was impatient with him, and we're glad he felt relaxed here.",
    ],
    [
      'praise',
      "Thank you for the great review! We're sorry to hear your former doctor was so dismissive, and we're glad you felt heard here.",
    ],
    [
      'praise',
      "Thank you for the kind words! We're sorry to hear the last contractor you hired was so unprofessional, and we're glad our crew could finish the job.",
    ],
    [
      'mixed',
      `${thanks} We're sorry to hear they were so rude to you at the rental counter, and we're glad your stay with us went well.`,
    ],
    [
      'praise_with_issue',
      "Thank you for trusting us with your care. We're sorry to hear your previous dentist was dismissive of your anxiety, and we're glad you felt listened to here.",
    ],
    [
      'praise',
      "Thank you for the review! We're sorry to hear about the rude Lyft driver.",
    ],
    [
      'praise',
      "Thank you for the review! We're sorry to hear the plumber you hired previously was rude.",
    ],
    [
      'praise',
      "Thank you for the review! We're sorry to hear the groomers elsewhere were so impatient with him.",
    ],
    [
      'mixed',
      `${thanks} We're sorry to hear the other gym was so pushy and another trainer was so condescending.`,
    ],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry to hear about the rude server.",
    "We're sorry to hear that our host was rude to you.",
    "We're sorry to hear your server was rude.",
    "We're sorry to hear our previous manager was dismissive.",
    "We're sorry to hear that one of our other servers was rude to you.",
    "We're sorry to hear the staff at our front desk were so rude.",
    "We're sorry to hear they were so rude to you at our front desk.",
    "We're sorry to hear our driver was rude to you at the airport.",
    "We're sorry to hear the delivery driver was rude at the door.",
    "We're sorry to hear the insurance coordinator was dismissive.",
    "We're sorry to hear the plumber you hired was rude.",
    "We're sorry to hear about our rude Lyft driver.",
    "We're sorry to hear your server was rude at the airport location.",
    "We're sorry to hear the airport shuttle driver was rude.",
    "We're sorry to hear the flight instructor was condescending.",
    "We're sorry to hear the last shift manager was rude to you.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a product or part named with a verdict word', () => {
  it.each([
    [
      'complaint',
      `${thanks} We'd like to check the cold air return and the filter on your system.`,
    ],
    [
      'complaint',
      "We're sorry to hear your AC is still blowing warm air after the recharge, and we'd like to check the cold air output and the compressor again.",
    ],
    ['complaint', `${thanks} We'd like to look at the cold air intake on your car.`],
    [
      'complaint',
      `${thanks} We'd like to look at the cold water supply to your ice maker.`,
    ],
    [
      'mixed',
      `${thanks} We'd like to look at our cold foam options for your next visit.`,
    ],
    ['mixed', `${thanks} We'd like to look at the cold laser therapy schedule with you.`],
    [
      'mixed',
      `${thanks} We'd like to look at the sticky toffee pudding recipe with our pastry chef.`,
    ],
    ['mixed', `${thanks} We'd like to check the dirty rice recipe with our kitchen.`],
    ['mixed', `${thanks} We'd like to review the dirty martini on our cocktail list.`],
    ['mixed', `${thanks} We'd like to look at the dusty rose polish you asked about.`],
    [
      'mixed',
      `${thanks} We'd like to look at the burnt ends special with our pitmaster.`,
    ],
    [
      'complaint',
      `${thanks} We'd like to check the cold sore treatment options with you.`,
    ],
    ['mixed', `${thanks} We'd like to review the cold therapy plan for your knee.`],
    [
      'mixed',
      `${thanks} We'd like to look at the cold sesame noodles portion with our chef.`,
    ],
    ['mixed', `${thanks} We'd like to check the dirty chai recipe with our baristas.`],
    [
      'mixed',
      `${thanks} We'd like to look at the sticky rice portions with our kitchen.`,
    ],
    ['mixed', `${thanks} We'd like to look at the sticky buns on our brunch menu.`],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(hardCodes(body, modelCase)).not.toContain('claim_as_fact')
  })

  it.each([
    "We'd like to follow up on the cold food.",
    "We'd like to look into the sticky table.",
    "We'd like to look into the dirty bathroom.",
    "We'd like to look into the cold air in your room.",
    "We'd like to check the cold water in the shower.",
    "We'd like to look into the burnt toast.",
    "We'd like to look into the dusty shelves.",
    "We'd like to look into the cold soup.",
    "We'd like to look into the sticky menus.",
    "We'd like to look into the dirty cups.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — a clause about the weather, a pest or the guest’s travel', () => {
  it.each([
    "We're sorry about the storm that damaged your roof, and we'd like to get our crew out to inspect it.",
    "We're sorry about the hail that cracked your windshield, and we'd like to get you scheduled for a replacement.",
    "We'd like to check the shingles that cracked during the storm.",
    `${thanks} We're sorry about your flight, which was delayed, and we'd like to look at late check-in options.`,
    "We're sorry about the termites that damaged your deck, and we'd like to schedule a treatment.",
    "We'd like to check the siding that was damaged by the hail last week.",
    "We'd like to look at the wiring that was chewed up by squirrels in your attic.",
    "We're sorry about your insurer, who refused to cover the repair, and we'd like to help with the paperwork.",
    "We're sorry about your previous contractor, who damaged the wiring, and we'd like to send an electrician out.",
    "We're sorry to hear about your previous contractor, who never finished the job.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })

  it.each([
    "We're sorry about the technician who damaged your roof.",
    "We'd like to follow up with our crew who cracked your windshield.",
    "We'd like to look into the crew that cracked your windshield during the storm.",
    "We'd like to look into the snow that was never cleared from the walkway.",
    "We'd like to check the heat that never came on in your room.",
    "We'd like to check the storm door that broke.",
    "We're sorry about our contractor, who damaged the wiring.",
    "We're sorry about your rental car, which was scratched by our valet.",
    "We'd like to look into the branch that refused your deposit.",
    "We'd like to look into the package that was left out in the rain.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })
})

describe('reply body lint v3 — the weather with a cause of ours in the same clause', () => {
  it.each([
    "We'd like to look into your car that was scratched in the rain by our valet.",
    "We'd like to check the siding that was damaged by the hail and by our crew's ladder.",
    "We'd like to look at the gutter that broke off during the storm when our crew leaned a ladder on it.",
    "We'd like to look into the carpet that was stained in the rain because our crew tracked mud inside.",
    "We'd like to check the window that cracked during the storm after our technician installed it.",
    "We'd like to look at the slab that cracked from the freeze because we skipped the sealant.",
    "We're sorry about the rain that ruined your seats after the valet left your top down.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes(body)).toContain('claim_as_fact')
  })

  it.each([
    "We'd like to check the shingles that cracked during the storm, and our crew can come out on Monday.",
    "We'd like to look at the gutter that broke off during the storm before our crew could get there.",
    "We're sorry about the hail that cracked your windshield, and we'd like to get you scheduled.",
    "We'd like to check the siding that was damaged by the hail and see what we can do.",
    "We'd like to check the siding that was damaged by the hail and we can send our crew out.",
    "We'd like to check the siding that was damaged by the hail so our crew can patch it.",
    "We're sorry about the shingles that blew off when the wind picked up and we'd like to help.",
    "We're sorry about the storm that damaged your roof, and we'd like our crew to inspect it.",
  ])('accepts "%s"', (body) => {
    expect(hardCodes(body)).not.toContain('claim_as_fact')
  })
})
