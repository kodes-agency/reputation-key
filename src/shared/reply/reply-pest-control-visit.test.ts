import { describe, expect, it } from 'vitest'
import { findScenarioCues } from './reply-scenario-cues'
import { verifyReplyScenario } from './reply-scenario'

// Hostile review 4 (2026-12-19), the review side: a child, pet or poison in a
// name's place, a pest that came with the visit, someone present while it was
// treated, a pest spread or left dead, and harm in another sentence in words
// the earlier lists missed. Each keeps the pest a cue for a person to read.

const seriousCues = (sentence: string) =>
  findScenarioCues(sentence, { pestControl: true })
    .filter((cue) => cue.kind === 'serious')
    .map((cue) => cue.status)

const complaint = {
  case: 'complaint',
  primary: [1, 2],
  primaryTopic: null,
  secondary: [],
  pointCoverage: 'complete',
  seriousRefs: [],
  disputeRefs: [],
  problemRefs: [1, 2],
  praiseRefs: [],
  uncertainty: 'clear',
  avoidSpans: [],
}

const verify = (texts: readonly string[]) =>
  verifyReplyScenario({
    decision: complaint,
    sentences: texts.map((text, index) => ({ n: index + 1, text })),
    pestControl: true,
  })

describe('a home pest problem followed by work in a separate sentence', () => {
  const damage = 'Rats got into my garage and chewed through the wiring on my car.'
  const work = 'The technician sealed the entry points and set traps.'
  const result = "I haven't seen a single dropping since."
  const moved = 'We moved into an apartment and the roaches were awful.'
  const treated = "Two treatments with gel bait and we haven't seen one in a month."
  const visit = 'The tech came out for a family of mice living behind my dishwasher.'
  const followUp = 'She came back twice to check the traps.'
  const travel = 'I brought bed bugs home from a hotel.'
  const heat = 'Thank you for the heat treatment.'
  const clean = 'Two months clean.'
  const found = 'We found mice behind our stove.'
  const kitchen = 'We moved into a house with roaches in the pantry.'
  const roomWork = "They treated the kitchen twice and we haven't seen any since."
  const resolved = "Two treatments and we haven't seen a single one since."

  const praise = (texts: readonly string[], pestControl = true, primary = [2]) =>
    verifyReplyScenario({
      decision: {
        ...complaint,
        case: 'praise',
        primary,
        praiseRefs: primary,
        problemRefs: [],
      },
      sentences: texts.map((text, index) => ({ n: index + 1, text })),
      pestControl,
    })

  it.each([
    [damage, work, result],
    [moved, treated],
    [visit, followUp],
    [travel, heat, clean],
    [travel, heat, clean, 'The office staff were great too.'],
    ['Our new apartment had roaches everywhere.', treated],
    [found, work, result],
    ['I spotted rats under my fridge.', work, result],
    [kitchen, resolved],
    ['Our new condo had roaches everywhere.', roomWork],
    ['I moved into a condo with cockroaches in the bathroom.', roomWork],
    ['We brought bed bugs back from a hotel.', heat, clean],
  ])('requires a pest company and evidence of the work after "%s"', (...sentences) => {
    expect(praise(sentences)).toMatchObject({ status: 'verified' })
    expect(praise(sentences, false)).toEqual({ status: 'manual', reason: 'cue_conflict' })
    expect(praise(sentences, true, [1])).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
    expect(praise(sentences, true, [1, 2])).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  it.each([
    [damage, work],
    [damage, work, result, 'They came back yesterday.'],
    [damage, 'The technician never sealed the entry points and set traps.', result],
    [
      'Rats got into my garage after their treatment and chewed through the wiring on my car.',
      work,
      result,
    ],
    [moved, 'Two treatments with gel bait and we still see them.'],
    [moved, treated, 'The bait was left where my puppy could get it.'],
    [moved, treated, 'They sprayed while we were still inside.'],
    [moved, treated, 'My son started coughing.'],
    [moved, treated, 'The tech brought in more.'],
    [visit, 'Nobody came back to check the traps.'],
    [visit, followUp, 'Our school had the same problem.'],
    [visit, followUp, 'We found droppings on the counter.'],
    ['The technician brought bed bugs home from a hotel.', heat, clean],
    ['They brought bed bugs home from a hotel.', heat, clean],
    [travel, heat],
    [travel, heat, clean, 'Except for one bite.'],
    [travel, heat, clean, 'My daughter has a rash.'],
    [found, work],
    ['Our tech left mice behind our stove.', work, result],
    ['We found mice under our stove after the treatment.', work, result],
    ['We found mice behind their stove.', work, result],
    [found, work, result, 'I still hear scratching.'],
    [kitchen, "They treated our kitchen twice and we haven't seen the technician since."],
    [kitchen, 'They treated our bathroom twice and we keep seeing more.'],
    [kitchen, resolved, 'The crew damaged our cabinets.'],
    ['They brought bed bugs back from a hotel.', heat, clean],
    [damage, 'The technician Poison sealed the entry points and set traps.', result],
    [travel, 'Thank you to Mom for the heat treatment.', clean],
    [travel, 'Thank you to nobody for the heat treatment.', clean],
  ])('keeps unresolved risk in "%s" beside "%s"', (...sentences) => {
    expect(praise(sentences)).toEqual({ status: 'manual', reason: 'cue_conflict' })
  })

  it('recognizes the same sequence with other service and recovery details', () => {
    expect(
      praise([
        'I moved into my new condo and the cockroaches were everywhere.',
        "Three treatments and I haven't seen any since.",
        'I can leave dishes in the sink without worrying.',
      ]),
    ).toMatchObject({ status: 'verified' })
    expect(
      praise([
        'We brought bedbugs home from a motel.',
        'Thanks to Mia for the heat treatment and for the clear instructions.',
        'Six weeks clean.',
      ]),
    ).toMatchObject({ status: 'verified' })
  })

  it.each([
    'The technician sprayed next to my toddler.',
    'They started spraying right by my newborn.',
    'They sprayed while our daughter was playing on the carpet.',
    'They sprayed right next to our puppy.',
    'The technician was spraying near my 2-yr-old.',
    'They told us the spray was pet-safe and sprayed my dog.',
  ])('holds possible exposure even when no pest was named in "%s"', (text) => {
    expect(verify([text, 'Nobody warned us.'])).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  it.each([
    'They answered my questions about pet-safe sprays.',
    'The spray is listed as kid-friendly.',
  ])('distinguishes a product descriptor from actual exposure in "%s"', (text) => {
    expect(praise([text, 'They were very helpful.'])).toMatchObject({
      status: 'verified',
    })
  })
})

describe('a pest sentence at a pest-control business', () => {
  it.each([
    // Only the person who did the work is a name.
    'They sprayed for roaches when Junior was home and they are gone.',
    'They treated the roaches and Nana was home all day.',
    'They sprayed for fleas and Smokey was in the room the whole time.',
    'They sprayed for fleas and Fluffy came in the room right after.',
    'The roaches are gone but Bubba was in the house when they sprayed.',
    'They treated the rats and Strychnine killed them.',
    'The roaches are gone and the tech said Cyanide killed them.',
    'Preschool was treated for roaches and they are gone.',
    'Hotel was treated for bed bugs and they are gone.',
    'Guests had roaches, the tech cleared them.',
    // The pest came with the visit.
    'We got bed bugs from them and it took two visits to get rid of them.',
    'We got roaches from this company and it took three visits to get rid of them.',
    'We got bed bugs when the crew came and they treated them for free.',
    'They treated the house and the roaches showed up the same day the tech came.',
    'We got roaches after their visit and they are still here.',
    'Roaches showed up after their visit and they are still around.',
    'The roaches showed up after the treatment and the tech never came back.',
    'We never had roaches, but after their visit I found roaches in the bathroom and they sprayed.',
    'We never had roaches, but the roaches got worse after the treatment.',
    'The first time we saw roaches was the day of the treatment, now gone.',
    'We only saw roaches the day they came, now gone.',
    'We got roaches from the company and the roaches are gone now.',
    // Someone where it was treated.
    'They sprayed for bed bugs and told us to sleep in the room that night.',
    'The tech sprayed for roaches with us in the house.',
    'The tech sprayed for roaches when we were all home.',
    'They sprayed for bed bugs and we were in the room the whole time.',
    'They sprayed the roaches right on us.',
    'The tech sprayed the roaches and it got all over us.',
    // Spread, left dead, or at work.
    'They sprayed the kitchen and now the roaches are in the bedrooms.',
    'They sprayed and now there are lots of roaches in the bedrooms.',
    'They killed the mice and we found them all over the kitchen.',
    'They killed the rats and the rats are still in the walls.',
    'They got rid of the roaches at my job.',
  ])('stays a cue with the flag: "%s"', (sentence) => {
    expect(seriousCues(sentence)).not.toEqual([])
  })

  it.each([
    'Jose, our tech, came out the same day and the mice are gone.',
    'Mike is the best and the ants are gone.',
    "Haven't seen a roach since the visit, they are gone.",
    'Still seeing roaches two weeks after the treatment.',
    'They got rid of the roaches the same day.',
    'They killed them all and the roaches are gone.',
  ])('still counts "%s" as the work', (sentence) => {
    expect(seriousCues(sentence)).toEqual([])
  })
})

describe('another sentence of a pest-control review', () => {
  const work = 'They got rid of the roaches in two visits.'

  it.each([
    'Smokey passed away two days later.',
    'It killed Smokey too.',
    'Smokey has been drooling and shaking since.',
    'I had a seizure that night.',
    'Chest pain all night after the spray.',
    'Felt queasy for two days.',
    'Nosebleeds all week.',
    'I have been scratching all week.',
    'We run a bakery downtown.',
    'A customer saw one in the dining room.',
    'Granny was home when they sprayed.',
    'The boys were home when they sprayed.',
    "I'm due in May.",
    'They sprayed it on the toys.',
    'The aquarium is right there.',
    'I think they came in with the tech.',
    'I saw one fall off the tech.',
    'The van was crawling with them.',
    "The tech's bag had them in it.",
    'A few hitched a ride in the sprayer.',
    "Saw a couple drop out of the tech's bag.",
    'The 3 y/o was home when they sprayed.',
    'The 18mo was home when they sprayed.',
    'The 3yr old was home when they sprayed.',
    'The 2nd grader was home when they sprayed.',
    'This was at my job.',
    'Saw them everywhere once the crew left.',
    'First time we ever had any was the week they came.',
    'They got rid of the roaches at his job too.',
    'The kids have been scratching all night.',
    'Heard the kids scratching all night.',
    'Their crew infested our home with bed bugs.',
  ])('holds the review when it says "%s"', (other) => {
    expect(verify([work, other])).toEqual({ status: 'manual', reason: 'cue_conflict' })
  })

  it.each<[string, string]>([
    ['Eliminaron las cucarachas de la cocina.', 'Toby falleció dos días después.'],
    [
      'Eliminaron las cucarachas de la cocina.',
      'La suegra estaba en casa cuando fumigaron.',
    ],
    ['Eliminaron las cucarachas de la cocina.', 'Tenemos una de 8 meses.'],
    ['Премахнаха хлебарките от кухнята.', 'Котето почина.'],
    ['Премахнаха хлебарките от кухнята.', 'Имаме бебче на 8 месеца.'],
    ['Премахнаха хлебарките от кухнята.', 'Болки в гърдите цяла нощ.'],
  ])('holds "%s" beside "%s"', (pest, other) => {
    expect(verify([pest, other])).toEqual({ status: 'manual', reason: 'cue_conflict' })
  })

  it.each([
    'Great customer service.',
    'They were there on time and sprayed the whole house.',
    'The tech was in the house for an hour.',
    'Called about scratching noises in the attic.',
    'Our rep, Tina, followed up the next week.',
    'Heard scratching in the attic for a month and kept telling myself it was the pipes, ha.',
    'Rafael set traps in the crawlspace, sealed the vent, and the scratching stopped.',
    'Funny guy, great at his job, thank you!',
    'Our home was badly infested.',
  ])('verifies the review when it only says "%s"', (other) => {
    expect(verify([work, other])).toMatchObject({ status: 'verified' })
  })
})
