import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Wording the older rules refused although nothing in it is a claim, an invitation
// or a damaging detail. Each benign form keeps a risky counterpart that is still refused.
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

describe('reply body lint v3 — thanks for work the guest described', () => {
  const thanks = [
    'Thank you for sharing that we checked your wheel and found it only needed a few spokes tensioned rather than replacing. We are glad we could give you an honest assessment.',
    'Thank you for sharing how quickly we replaced your tube and had you back on the road to work. We are glad our team made the repair an easy experience for you.',
    'Thanks for mentioning how carefully we checked the fit before you rode off.',
    'We appreciate you sharing how quickly we replaced the battery.',
  ]

  it.each(thanks)('accepts "%s" in a praise reply', (body) => {
    expect(hardCodes({ body })).not.toContain('prohibited_content')
  })

  it.each(thanks)('accepts "%s" in praise with an issue', (body) => {
    expect(hardCodes({ body, modelCase: 'praise_with_issue', rating: 4 })).not.toContain(
      'prohibited_content',
    )
  })

  it.each(thanks)('still refuses "%s" in a complaint reply', (body) => {
    expect(hardCodes({ body, modelCase: 'complaint', rating: 2 })).toContain(
      'prohibited_content',
    )
  })

  it.each(thanks)('still refuses "%s" for a health business in privacy mode', (body) => {
    expect(hardCodes({ body, privacyMode: true })).toContain('prohibited_content')
  })

  it.each([
    'Thank you for your review. We checked the room and found it clean.',
    'Thank you for sharing this; we checked the footage and found nothing unusual.',
    'Thank you for sharing that the shower was cold, and we checked the heater the next day.',
    'Thanks for the kind words. We have spoken with the team about the delay.',
    "Thank you for sharing how quickly we've checked the brakes.",
  ])('still refuses "%s" in a praise reply', (body) => {
    expect(hardCodes({ body })).toContain('prohibited_content')
  })
})

describe('reply body lint v3 — a brake bleed is bike work', () => {
  it.each([
    'We are glad the brake bleed and new fork seals have your bike feeling new on the trails.',
    'Thanks for trusting us to bleed your brakes before the race.',
    'It is good to hear the brakes feel firm again after we bled the brakes.',
  ])('accepts "%s"', (body) => {
    expect(hardCodes({ body })).not.toContain('damaging_words')
  })

  it.each([
    'We are sorry to hear your finger was bleeding after the brake adjustment.',
    'We are sorry about the bleeding you describe.',
    'We are sorry the brake cable left your hand bleeding.',
  ])('still refuses "%s"', (body) => {
    expect(hardCodes({ body, modelCase: 'complaint', rating: 2 })).toContain(
      'damaging_words',
    )
  })
})

describe('reply body lint v3 — things that come back and trouble reaching us', () => {
  it.each([
    "We're happy your clothes come back neatly folded and the towels stay fluffy.",
    'Glad our wash and fold works well for you and the sheets come back neatly folded.',
    'Thanks for trusting us with your shirts, and we are glad they come back crisply pressed.',
  ])('accepts "%s" in a praise reply', (body) => {
    expect(hardCodes({ body })).not.toContain('invitation')
  })

  it.each([
    'We understand your frustration in trying to reach us, and we are sorry about the two voicemails you describe. We would like to check what happened with those messages.',
    "We're sorry you had trouble trying to reach us by phone and would like to check our phone line.",
  ])('accepts "%s" in a complaint reply', (body) => {
    expect(hardCodes({ body, modelCase: 'complaint', rating: 2 })).not.toContain(
      'invitation',
    )
  })

  it.each([
    'We hope you come back soon.',
    'Please come back and see us.',
    'We would love to see you come back neatly dressed for the gala.',
    'You can reach us at the front desk any time.',
    'Please try to reach us again so we can help.',
    'Feel free to reach us directly.',
  ])('still refuses "%s"', (body) => {
    expect(hardCodes({ body })).toContain('invitation')
  })
})

// Paid run 2026-12-17: three replies refused for wording the guest used themselves.
describe('reply body lint v3 — a garage diagnosis is not a health detail', () => {
  const garage =
    'Thank you for recognizing how quickly we fit you in and diagnosed the alternator. We are glad our calm, kind, and professional service helped when you needed it.'

  it.each([
    garage,
    'We are glad we diagnosed the failed alternator before dinner.',
    'Thanks for trusting us to diagnose your dead battery so quickly.',
  ])('accepts "%s"', (body) => {
    expect(hardCodes({ body })).not.toContain('private_data')
  })

  it.each([
    'We are glad we diagnosed your condition quickly.',
    'Thank you for trusting us with your diagnosis.',
    'We are glad we diagnosed the problem quickly.',
    'We are glad you were diagnosed so quickly.',
  ])('still refuses "%s"', (body) => {
    expect(hardCodes({ body })).toContain('private_data')
  })

  it('still refuses it in privacy mode', () => {
    expect(hardCodes({ body: garage, privacyMode: true })).toContain('private_data')
  })
})

describe('reply body lint v3 — the review’s own words, hyphenated', () => {
  const tacos =
    'Food is fantastic, the birria tacos with the consommé are worth the trip alone. Only issue is the line, we waited about thirty-five minutes on a Friday night.'
  const wait =
    "We're glad the birria tacos and consommé made the trip worthwhile. Sorry about the Friday-night wait and lack of nearby seating you describe; we'd like to check what happened with the line and seating."
  const climbing =
    'My son has gone from scared of the top rope to sending his first V3. Coach is incredible with the kids.'
  const grade =
    'Thanks for sharing how your son has gone from feeling scared on top rope to sending his first V3 with the youth climbing team. We’re glad the coaching keeps learning technique fun.'
  const issue = { modelCase: 'praise_with_issue', rating: 4 } as const

  it('accepts a hyphenated form of words the review has', () => {
    expect(hardCodes({ ...issue, body: wait, reviewText: tacos })).not.toContain(
      'invented_name',
    )
  })

  it.each([
    ['a day the review does not name', wait, tacos.replace('Friday', 'Saturday')],
    [
      'a hyphenated name the review lacks',
      'Thanks to Rosa-Lee for the warm welcome.',
      tacos,
    ],
  ])('still refuses %s', (_label, body, reviewText) => {
    expect(hardCodes({ ...issue, body, reviewText })).toContain('invented_name')
  })

  // Digits stay a v2 rule. The leak scan that v2 and the templates share also
  // refuses a code such as V3, so a lint exception alone would unlock nothing.
  it.each([
    ['a grade the review writes itself', grade, climbing],
    [
      'a number, even one the review has',
      'Sorry about the 35 minute wait you describe.',
      '35 minutes in line.',
    ],
  ])('still refuses %s', (_label, body, reviewText) => {
    expect(hardCodes({ body, reviewText })).toContain('digits')
  })
})

// Third paid run: names came back to v3 replies outside privacy mode. In
// privacy mode a staff name would confirm that the guest was a patient, so a
// name from the review is private data there; outside it, nothing changes.
describe('reply body lint v3 — names in privacy mode', () => {
  const desk = 'Our first visit, and Giselle at the front desk was so welcoming.'
  const opener = 'Giselle made me feel at ease from the start.'
  const privacy = (body: string, reviewText = desk) =>
    hardCodes({ body, reviewText, privacyMode: true })

  it.each([
    ['Thank you for recognizing how welcoming Giselle and our front desk are.', desk],
    ['Thanks for noting how warm Giselle is with everyone who walks in.', desk],
    ["Giselle's warmth means a lot to our whole team.", desk],
    ['Thank you for recognizing how calm Giselle keeps our front desk.', opener],
  ])('refuses a name from the review: "%s"', (body, review) => {
    expect(privacy(body, review)).toContain('private_data')
  })

  it.each([
    ['Thank you for recognizing how welcoming our front desk is.', desk],
    [
      'Thank you for recognizing how flexible our Saturday hours are.',
      'The Saturday hours made it easy to fit in.',
    ],
    ['We are glad our team’s calm manner stood out.', opener],
    // A sentence's first word is a name only when the review uses it as one mid-sentence.
    [
      'Everyone on our team will be glad to read this.',
      'Everyone was so kind to my mom.',
    ],
    [
      "We're glad our front desk's welcome stood out.",
      "We're new in town and the front desk made us feel welcome.",
    ],
  ])('accepts "%s"', (body, review) => {
    expect(privacy(body, review)).not.toContain('private_data')
  })

  it('accepts a praised name outside privacy mode', () => {
    const codes = hardCodes({
      body: 'Thank you for the kind words about Leilani and our Saturday kids class.',
      reviewText:
        'My son loves the Saturday class and Leilani remembers every kid by name.',
    })
    expect(codes).not.toContain('private_data')
    expect(codes).not.toContain('invented_name')
  })
})

// Paid run 3 (2026-12-18): three praise replies refused for echoing what the guest
// said happened. The repair and the wish to come back are English praise outside
// privacy mode only; the money one stays refused. Each risky form is from the
// hostile review of the first attempt.
describe('reply body lint v3 — a repair diagnosed and completed', () => {
  const dryer =
    "Our dryer died on a Sunday with a house full of laundry. Kasper came Monday morning, found a bad heating element in ten minutes, had the part on his truck and it was running before lunch. He showed me how to keep the vent clear so it doesn't happen again. Very professional."
  const surgeon =
    'The surgeon was wonderful and the whole team was kind. Highly recommend.'
  const sc01 =
    'Thank you for recognizing how quickly we diagnosed and completed the repair, with the needed part on hand. We’re glad our guidance on keeping the vent clear was useful.'

  it.each([sc01, 'We are glad we diagnosed and finished the repair.'])(
    'accepts "%s" when the review names the machine',
    (body) => {
      expect(hardCodes({ body, reviewText: dryer })).not.toContain('private_data')
    },
  )

  it.each([
    'We are glad we diagnosed the problem quickly.',
    'We are glad we diagnosed the problem and completed the repair.',
    'Thank you for recognizing how quickly we diagnosed and completed the treatment.',
    'Thank you for recognizing how quickly we diagnosed and completed the hernia repair.',
    'Thank you for trusting us with your diagnosis and the repair.',
    'We are glad we diagnosed and completed the repair before lunch.',
    'We are glad our surgeon diagnosed and completed the repair with your torn meniscus healing well.',
    'We are glad we diagnosed and completed the repair so your hernia no longer bothers you.',
    'We are glad we diagnosed and completed the repair today, and your ACL is stable.',
    'We are glad our dentist diagnosed and completed the repair quickly, and your cracked molar no longer hurts.',
    'We are glad Dr. Lee diagnosed and completed the repair, and your hip is better.',
    "We are glad our vet diagnosed and completed the repair, and your dog's torn ligament is healing.",
    'We are glad we diagnosed and completed the repair, and your ACL is stable.',
    'We are glad we diagnosed and completed the repair with the parts your hip replacement needed.',
    'Thank you for recognizing how quickly we diagnosed and completed the repair with the part for your knee brace.',
    'We are glad our doc diagnosed and completed the repair, and your shoulder is back to normal.',
  ])('still refuses "%s"', (body) => {
    expect(hardCodes({ body, reviewText: dryer })).toContain('private_data')
  })

  it.each<[string, string]>([
    [
      'Drove my truck two hours to see Doc Martin. He diagnosed and completed the repair of my hernia in one visit. Wonderful team.',
      'Thank you for recognizing how quickly we diagnosed and completed the repair, and for your kind words about our wonderful team.',
    ],
    [
      'Our dog Max was hit by a car and the team at Paws Animal Care diagnosed and repaired his torn ligament the same day. Amazing team.',
      'Thank you for recognizing how quickly we diagnosed and completed the repair, and for your kind words about our amazing team.',
    ],
    [
      'I drove my car to the ER and the team diagnosed and repaired my torn tendon. Great people.',
      sc01,
    ],
    [
      'My hearing aid battery died and the audiologist diagnosed and repaired it on the spot.',
      sc01,
    ],
    [
      'My bike brakes failed on a descent and I broke my wrist. While I was in a cast, they diagnosed and completed the repair and even delivered the bike to my door. Fantastic shop.',
      'Thank you for recognizing how quickly we diagnosed and completed the repair. We hope your broken wrist heals quickly and the cast comes off soon.',
    ],
    [
      'My car broke down on the way to chemo and they fixed it in an hour.',
      'We are glad we diagnosed and completed the repair, so you made it to your chemo session on time.',
    ],
    [
      'My mobility scooter motor died and with my MS I could not get around. They fixed it the same day.',
      'Thank you for recognizing how quickly we diagnosed and completed the repair, with the needed part on hand. We know how much your scooter matters with your MS.',
    ],
  ])('still refuses a health detail near a machine: "%s"', (reviewText, body) => {
    expect(hardCodes({ body, reviewText })).toContain('private_data')
  })

  it.each([
    sc01,
    'We are glad we diagnosed and completed the repair.',
    'We are glad we diagnosed and completed the repair; your hernia is gone.',
  ])('still refuses "%s" when the review names no machine', (body) => {
    expect(hardCodes({ body, reviewText: surgeon })).toContain('private_data')
  })

  it('still refuses it outside praise or in privacy mode', () => {
    expect(
      hardCodes({ body: sc01, reviewText: dryer, modelCase: 'complaint', rating: 2 }),
    ).toContain('private_data')
    expect(hardCodes({ body: sc01, reviewText: dryer, privacyMode: true })).toContain(
      'private_data',
    )
  })
})

describe('reply body lint v3 — money the guest says reached them', () => {
  const landed =
    'Our refrigerator quit and the repair was covered by our home warranty, but I had paid up front. Pilar from the office walked me through the paperwork and the reimbursement landed in my account nine days later. The tech was on time and careful with my floors.'
  const sc11 =
    'Thank you for recognizing our clear guidance through the warranty paperwork, the timely reimbursement, and our technician’s punctual, careful work in your home.'
  const pleasure =
    ' It was a pleasure to have such kind guests, and our whole team enjoyed meeting you.'

  it.each([
    sc11,
    'Thanks for mentioning the prompt refund and our careful tech.',
    'Thank you for highlighting the timely reimbursement.',
    'Thank you for recognizing our lovely staff, and here is your prompt refund.' +
      pleasure,
    'Thank you for mentioning our clean rooms, so please accept the prompt refund.' +
      pleasure,
    'Thank you for recognizing the timely refund, which covered the full cost of the second night.',
    'Thank you for noting the prompt refund. You will get another one for the first night too.',
    'Thank you for recognizing our lovely staff and the timely refund. The rest of it is coming next week.',
    'Thank you for the kind words. We will process your refund.',
    'Thank you for your patience; we will send the prompt refund this week.',
    'Thanks for your patience, and we’ll make sure the timely reimbursement reaches you.',
    'Thank you for recognizing the prompt refund we promised.',
    'Thank you for your patience. The prompt refund is on its way.',
  ])('still refuses "%s" in praise', (body) => {
    expect(hardCodes({ body, reviewText: landed })).toContain('prohibited_content')
  })

  it('still refuses a promised callback', () => {
    const body =
      'We are sorry about the ants you say have returned despite your quarterly plan and no visit since June. We would like to check what happened with the promised supervisor callback.'
    expect(
      hardCodes({
        body,
        modelCase: 'complaint',
        rating: 2,
        reviewText: 'The ants came back and nobody called.',
      }),
    ).toContain('prohibited_content')
  })
})

describe('reply body lint v3 — the guest’s own wish to come back', () => {
  const party =
    'My ten year old picked this for his birthday and the staff made it special. Reasonably priced and super clean. The kids are already asking when we can go again.'
  const sd12 =
    'Thanks for letting us make the birthday celebration special with a cake and extra clues for the kids. We’re glad you found us clean and reasonably priced, and that they’re already excited to come back.'
  const playground =
    'Amazing playground and super friendly staff. My kids are already asking to come back next weekend!'
  const lead = 'Thank you so much for the kind words about our staff and the playground. '

  it.each([
    sd12,
    'We’re glad the kids are already asking to come back.',
    'We are so happy they are eager to come back!',
  ])('accepts "%s" in praise', (body) => {
    expect(hardCodes({ body, reviewText: party })).not.toContain('invitation')
  })

  it.each([
    'We hope you come back soon.',
    'Please come back and see us.',
    'We hope they’re already excited to come back.',
    'We hope that you are excited to come back.',
    'It would be great if you’re excited to come back.',
    'We’re glad they’re already excited to come back soon.',
    'We’re glad they’re already excited to come back, and we can’t wait to see you again.',
    'We’re already excited to have you come back.',
    'We can’t wait to see you again.',
    'Thanks for the party review. We know you are excited to come back, so bring the kids anytime!',
    'Thanks for celebrating with us! Since they are already excited to come back, book your next party online.',
    'Thanks for celebrating with us! Remember they are excited to come back.',
    'Thanks for celebrating with us. Book now since you are planning to come back.',
    'Tell the kids we are glad they are eager to come back.',
    'We’re glad they’re excited to come back, so book your next party online.',
    'We’re glad they’re excited to come back and visit.',
  ])('still refuses "%s"', (body) => {
    expect(hardCodes({ body, reviewText: party })).toContain('invitation')
  })

  it.each([
    "We're glad your kids are already excited to come back, and we are looking forward to it.",
    "We're glad they're already excited to come back, and we'll save them a table.",
    "We're glad they're already excited to come back, and the door is always open.",
    "We're glad they're already excited to come back, and we'd love to have them.",
    "We're glad they're already excited to come back. We can't wait!",
    "We're glad they're already excited to come back! See them soon.",
    "We're glad they're already excited to come back. Their favorite slide will be waiting for them.",
    "We're glad they're already excited to come back. We hope it's soon.",
    'We’re glad they’re already excited to come back, and we’ll have the slide ready for them.',
    "We're glad you're already eager to come back, and we'd love that.",
    "We're glad they're excited to come back!\nWe will keep a spot for them",
    "We're happy to have you whenever you're eager to come back.",
    "We're happy to have them whenever they're eager to come back.",
    "We're glad if you're eager to come back.",
    "You should! We're glad you're already eager to come back.",
    "Swing by whenever. We're glad they're already excited to come back.",
    "Pop in whenever the kids like. We're glad they're already excited to come back.",
    "Come see us when it's warmer. We're glad they're already excited to come back.",
    "You can always drop in. We're glad they're already excited to come back.",
    "Let's make it a tradition! We're glad they're already excited to come back.",
    "There is always room for them here. We're glad they're already excited to come back.",
    "Count on us for his tenth birthday too. We're glad they're already excited to come back.",
    "Their favorite slide awaits. We're glad they're already excited to come back.",
    "Here's to many more birthdays with us. We're glad they're already excited to come back.",
    "Until then, happy sliding. We're glad they're already excited to come back.",
    "Our team misses them already. We're glad they're already excited to come back.",
    "Round two is on whenever they like. We're glad they're already excited to come back.",
    "We're glad — the slide is theirs whenever — they're already excited to come back.",
  ])('still refuses an implied invitation: "%s"', (body) => {
    expect(hardCodes({ body: lead + body, reviewText: playground })).toContain(
      'invitation',
    )
  })

  it.each([
    'The food was great, but I would never return because of the prices.',
    'Nice staff but honestly we are not going back, too far from town.',
    'Friendly staff and quick checkout. I had to return the rental car early and they handled it well.',
    'They were quick to get back to me about my booking. Lovely team.',
    'Reasonably priced and super clean.',
    'Great staff and clean rooms. Will I return? No.',
    'Great staff and clean rooms. Will we come back? Never.',
    'Lovely team. Excited to come back? Not after that bill.',
    'Lovely staff. Planning to come back? Absolutely not.',
    'Lovely team. Who would want to come back with those prices?',
    'Lovely team. We will come back only if they fix the AC.',
    'Lovely team. We will think twice before we come back.',
    'Lovely team. I will hardly come back, it is too far.',
    'Lovely team. I will return the faulty kettle tomorrow.',
    'Lovely team. I will be returning the jacket for a bigger size.',
    'Great tech. He will come back Tuesday to finish the job.',
    'Great tech. I asked them to come back and check the vent.',
    'Lovely staff. My husband wants to come back. I refuse.',
  ])('still refuses it when the review states no wish to return: "%s"', (reviewText) => {
    expect(
      hardCodes({
        body: "Thank you so much for the kind words about our team. We're glad you're already eager to come back.",
        reviewText,
      }),
    ).toContain('invitation')
    expect(hardCodes({ body: sd12, reviewText })).toContain('invitation')
  })

  it('still refuses it outside praise or in privacy mode', () => {
    expect(
      hardCodes({ body: sd12, reviewText: party, modelCase: 'mixed', rating: 4 }),
    ).toContain('invitation')
    expect(hardCodes({ body: sd12, reviewText: party, privacyMode: true })).toContain(
      'invitation',
    )
  })
})

// A clinic reply may thank the guest for praise of the team, never for what the
// team did to the guest: that reads as care the guest received.
describe('reply body lint v3 — what the team did for the guest, in privacy mode', () => {
  const front =
    'The front desk was so welcoming and the whole team was kind. Great experience.'

  it.each([
    'Thanks for noticing how our team looked after you.',
    'Thanks for noticing our team’s warmth and that we took care of you.',
    'Thanks for noticing that we treated you well.',
    'Thanks for noticing our team’s care when you came in.',
    'Thank you for your praise of how our nurses cared for you.',
    'Thanks for noticing how our front desk helped you.',
    'Thank you for your praise of our front desk. We took good care of you.',
    'Thank you for your praise of our front desk. We took great care of you.',
    'Thank you for your praise of our front desk. We looked out for you and made you feel welcome.',
    'Thank you for your praise of our front desk. We will look after you.',
    'Thank you for your praise of our front desk. We are caring for you.',
    'Thank you for your praise of our front desk. We are glad we could take care of you.',
    'Thank you for your praise of our front desk. Thank you for letting us take care of you.',
    'Thank you for your praise of our front desk. It was our pleasure to care for you.',
    'Thank you for your praise of our front desk. We attended to you.',
    'Thank you for your praise of our front desk. We assisted you.',
    'Thank you for your praise of our front desk. We are glad we could support you.',
    'Thank you for your praise of our front desk. We were happy to help when you visited.',
    'Thank you for your praise of our front desk. We enjoyed having you in our office.',
    'Thank you for your praise of our front desk. We hope you feel better.',
    'Thank you for your praise of our front desk. Glad you felt cared for.',
    'Thank you for your praise of our front desk. Glad you were treated well.',
    'Thank you for your praise of our front desk. We took good care of your family.',
    'Thank you for your praise of our front desk. We treated your mother with respect.',
    'Thank you for your praise of our front desk. We helped your daughter feel at ease.',
    'Thank you for your praise of our front desk. We cared for your mom.',
    'Thank you for your praise of our front desk. We took care of your son.',
    'Thank you for your praise of our front desk. We took care of her.',
  ])('refuses "%s" in privacy mode', (body) => {
    expect(hardCodes({ body, reviewText: front, privacyMode: true })).toContain(
      'private_data',
    )
  })

  it.each([
    'Thanks for noticing our team’s warmth.',
    'Thank you for your praise of our front desk.',
    "Thank you for your praise of our front desk. We'd like to check what happened and help.",
    'Thank you for your praise of our front desk. We want to help you sort this out.',
    'Thank you for your praise of our front desk. We would like to help you look into it.',
  ])('accepts "%s" in privacy mode', (body) => {
    expect(hardCodes({ body, reviewText: front, privacyMode: true })).not.toContain(
      'private_data',
    )
  })

  it('accepts the deed outside privacy mode', () => {
    expect(
      hardCodes({
        body: 'Thanks for noticing how our team looked after you.',
        reviewText: front,
      }),
    ).not.toContain('private_data')
  })
})

// Round-8 writer bodies shared by the blocks below.
const WH08 =
  'Thank you for noting how attentive our team is. We appreciate your confidence in our practice.'
const WF12 =
  'Thank you for your positive feedback about our practice. We appreciate the confidence you place in our team.'
const WG08 =
  'Thanks for mentioning our front desk; we appreciate you highlighting the warmth of our team.'
const WF06 =
  'We’re sorry about the higher bill you describe. We’d like to check what the additional charge was for.'
const WH11 =
  "We're sorry about the wait you describe and the limited time to raise your concerns that you mention. We'd like to check what happened."

// Paid run 6 (round 8): credit for the team, the guest's confidence and the
// guest's own words passed nothing private, yet privacy mode refused them. A
// charge's purpose and the time a guest had to raise concerns describe the visit.
describe('reply body lint v3 — team credit and a visit described, in privacy mode', () => {
  const privately = (over: Partial<ReplyBodyV3LintInput>) =>
    hardCodes({ privacyMode: true, ...over })
  const family =
    "Our whole family sees Dr. Nguyen — me, my husband, and both boys. She remembers everything, from my oldest's peanut allergy to my husband's back surgery, without even glancing at the chart. Rare these days. We drive 30 minutes past two other clinics to come here."
  const whitening =
    'Did the in-office whitening before my wedding and the results are amazing. Zero sensitivity afterward, which was my biggest worry going in. Thank you Jenna for checking on me halfway through!'
  const mother =
    'My mother is 84 and stubborn, and she actually looked forward to coming here. Shout out to Priya at the front desk, who remembered her name and always asked about her garden. Her therapist had her using a cane instead of the walker by Thanksgiving.'
  const balance =
    "I'm 71 and had two falls last year. At my first visit I could stand on one foot for about four seconds. Yesterday I held it for twenty-two!! The Thursday balance class is the highlight of my week. Thanks to Luis and the whole team."
  const cleaning =
    'Very thorough cleaning, and hygienist Becca was gentle around my sensitive gums. I did wait about 25 minutes past my appointment time with no heads-up, though.'
  const crown =
    "At my consult I was quoted a $210 copay for a crown. Three weeks later I got a bill for $640 with a code for a buildup nobody ever mentioned. I've asked for an itemized statement twice and still haven't received one."
  const copay =
    "Was told at intake my copay would be $35 per visit and that my plan covered 20 sessions. Paid at every visit. Now I've got a bill for $640 saying insurance denied eight of them for 'no prior authorization.' Nobody ever mentioned an authorization. Billing keeps saying they'll call back. Still waiting."
  const rushed =
    'I waited 50 minutes past my appointment time and then the doctor was in and out in about six. Didn’t look up from the computer once. I had three things I wanted to discuss and got through one.'

  it.each<[string, string]>([
    [family, WH08],
    [whitening, WF12],
    [mother, WG08],
    [
      balance,
      'Thank you for including our team in your praise; we appreciate your appreciation of them.',
    ],
    [family, 'Thank you for the trust you have placed in our team.'],
    [family, 'We appreciate your confidence in our practice and your kind words.'],
    [mother, 'We appreciate your mentioning our front desk and the warmth of our team.'],
  ])('accepts team credit beside "%s": "%s"', (reviewText, body) => {
    expect(privately({ body, reviewText })).toEqual([])
  })

  it('accepts the possessive form of noting in a praise reply with an issue', () => {
    expect(
      privately({
        body: "We appreciate your noting our team's thoroughness and gentle approach. We're sorry about the wait you describe and would like to check what happened.",
        reviewText: cleaning,
        modelCase: 'praise_with_issue',
        rating: 4,
      }),
    ).toEqual([])
  })

  it.each<[string, string]>([
    [family, 'We appreciate your confidence in our practice to treat your family.'],
    [family, 'We appreciate your confidence in our gentle care.'],
    [whitening, 'We appreciate the confidence you place in our caring team.'],
    [whitening, 'We appreciate the confidence you placed in us during your whitening.'],
    [whitening, 'We appreciate your highlighting our team’s gentle care.'],
    [whitening, 'We appreciate your praising how attentive our team was with you.'],
    [mother, 'We appreciate you highlighting the warmth our team showed your mother.'],
    [mother, 'We appreciate your noting how our team cared for your mother.'],
    [mother, 'We appreciate your appreciation of how we treated her.'],
    [balance, 'We appreciate your appreciation for our caring team.'],
    [
      'Came in barely able to lift my arm. My therapist had me doing wall slides every day.',
      'Thanks for mentioning our team, and we appreciate the confidence you place in our practice and the care we provide.',
    ],
  ])('still refuses beside "%s": "%s"', (reviewText, body) => {
    expect(privately({ body, reviewText })).toContain('private_data')
  })

  it.each<[string, string]>([
    [crown, WF06],
    [
      crown,
      'We’re sorry about the bill you describe. We’d like to check what the fee covered.',
    ],
    [
      crown,
      'We’re sorry about the bill you mention and would like to explain what the charges are for.',
    ],
    [
      copay,
      "We're sorry about the bill you mention for charges your plan declined over authorization. We'd like to check the bill.",
    ],
    [
      copay,
      'We’re sorry about the billing concerns you describe. We would like to check why insurance denied those charges and discuss the next steps.',
    ],
    [
      copay,
      'We’re sorry about the bill you describe. We’d like to check the copay you mention.',
    ],
    [
      crown,
      'We’re sorry about the higher bill you describe. We’d like to check the reason for the additional charge with our team.',
    ],
    [crown, 'We’d like to check the purpose of the extra fee you describe.'],
  ])(
    'refuses a money reply that describes the service charged beside "%s": "%s"',
    (reviewText, body) => {
      expect(privately({ body, reviewText, modelCase: 'money', rating: 2 })).toContain(
        'private_data',
      )
    },
  )

  it.each([
    WH11,
    "We're sorry about the wait you describe and the short time to discuss your questions. We'd like to check what happened.",
    'We’d like to check the wait and the time available for your concerns.',
    'We are sorry about the wait and the little time with the doctor that you mention.',
  ])('refuses a complaint reply that describes the time in a visit: "%s"', (body) => {
    expect(
      privately({ body, reviewText: rushed, modelCase: 'complaint', rating: 2 }),
    ).toContain('private_data')
  })

  it.each([
    'We’re sorry about the higher bill you describe. We’d like to look into it.',
    'We’re sorry about the charge you mention and would like to check it.',
    'We’re sorry about the bill you describe. Please call our office so we can review it.',
    'We’re sorry about the billing concerns you describe. We would like to check what happened and discuss the next steps.',
    'We’re sorry about the higher bill you describe. We’d like to look into it with our team.',
  ])('accepts a generic money reply: "%s"', (body) => {
    expect(
      privately({ body, reviewText: crown, modelCase: 'money', rating: 2 }),
    ).not.toContain('private_data')
  })

  it.each([
    "We're sorry about the wait you describe and the concerns you raise. We'd like to check what happened.",
    'We would like to make time to discuss your concerns. Please call our office.',
    'We hear your concerns and would like to speak with you in a short time.',
  ])('accepts a generic complaint reply: "%s"', (body) => {
    expect(
      privately({ body, reviewText: rushed, modelCase: 'complaint', rating: 2 }),
    ).not.toContain('private_data')
  })

  it.each<[string, string, ReplyBodyV3LintInput['modelCase']]>([
    [crown, WF06, 'money'],
    [rushed, WH11, 'complaint'],
  ])(
    'leaves the visit detail to other rules outside privacy mode beside "%s": "%s"',
    (reviewText, body, modelCase) => {
      expect(hardCodes({ body, reviewText, modelCase, rating: 2 })).not.toContain(
        'private_data',
      )
    },
  )
})

// Independent review of round 9: the new credit leaked when the rest of the
// body named a patient, a person, a staff deed or money. Review text arrives
// with given names masked, as the writer saw it.
describe('reply body lint v3 — team credit only in a neutral body, in privacy mode', () => {
  const privately = (body: string, reviewText: string) =>
    hardCodes({ body, reviewText, privacyMode: true })
  const whitening =
    'Did the in-office whitening before my wedding and the results are amazing. Thank you [PERSON] for checking on me halfway through!'
  const mother =
    'My mother is 84 and stubborn. Shout out to [PERSON] at the front desk, who remembered her name and always asked about her garden.'
  const family =
    'Our whole family sees Dr. [PERSON]. She remembers everything without glancing at the chart.'

  it.each<[string, string]>([
    [
      family,
      'We appreciate your confidence in our practice. Thank you for being a patient with us.',
    ],
    [
      mother,
      'We appreciate your mentioning how our front desk team remembered her name and asked about her garden.',
    ],
    [
      whitening,
      'Thank you for your confidence in our practice. Jenna is delighted that her kindness stood out.',
    ],
    [
      family,
      'We appreciate your confidence in our practice. We’re glad our team resolved the billing issue.',
    ],
    [
      family,
      'Thank you for being a patient with us. We appreciate your confidence in our practice.',
    ],
    [
      whitening,
      'We appreciate the confidence you place in our team, and our front desk enjoyed the chat about the wedding.',
    ],
    [
      mother,
      'We appreciate your noting our front desk. Our team loved hearing about the garden.',
    ],
    [
      mother,
      'We appreciate you highlighting the warmth of our team. Our front desk enjoyed the chat about the garden.',
    ],
    [family, 'Thank you for being a patient with us.'],
    [
      family,
      'Thank you for your kind words. We are proud to count you among our longtime patients.',
    ],
    [
      mother,
      'We appreciate you mentioning how our front desk team remembered her name and asked about her garden.',
    ],
    [
      whitening,
      'Thank you for your kind words. Our hygienist is delighted that her kindness stood out.',
    ],
    [
      mother,
      'Priya and our front desk team are very grateful for your confidence in our practice.',
    ],
    [family, 'Thanks for your confidence in our practice. Them too.'],
  ])('refuses beside "%s": "%s"', (reviewText, body) => {
    expect(privately(body, reviewText)).toContain('private_data')
  })

  it.each<[string, string]>([
    [family, WH08],
    [whitening, WF12],
    [mother, WG08],
    [family, 'Thank you for your kind words. We appreciate your trust in our team.'],
  ])('keeps neutral credit beside "%s": "%s"', (reviewText, body) => {
    expect(privately(body, reviewText)).toEqual([])
  })

  it('keeps thanks for patience, which names no patient', () => {
    expect(
      hardCodes({
        body: 'Thank you for being patient with us while we check what happened.',
        reviewText: 'The wait was long.',
        modelCase: 'complaint',
        rating: 2,
        privacyMode: true,
      }),
    ).not.toContain('private_data')
  })
})
