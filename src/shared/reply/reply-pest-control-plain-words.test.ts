import { describe, expect, it } from 'vitest'
import { lintReplyBodyV3, type ReplyBodyV3LintInput } from './reply-body-v3-lint'
import { findScenarioCues } from './reply-scenario-cues'
import { verifyReplyScenario } from './reply-scenario'

// Hostile review 3 (2026-12-19): risk said in plain words, at a pest-control
// business. A pest stays a safety cue, and a reply keeps its pest words
// refused, whenever the wording says more than the work, the home, the time
// and the service.

const seriousCues = (sentence: string, pestControl?: boolean) =>
  findScenarioCues(sentence, pestControl === undefined ? {} : { pestControl })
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

describe('a pest sentence in plain words at a pest-control business', () => {
  it.each([
    // The business brought or carried the pest.
    'They sprayed for fleas but the tech had fleas on him.',
    'Their tech had bed bugs all over him and they are back in our bedroom.',
    'The roaches came back with the tech.',
    'The bed bugs came back with their crew.',
    'The roaches were in their products and now they are back.',
    'They treated the house and left me with roaches.',
    'They sprayed the kitchen and left my house with roaches.',
    'Eliminaron las cucarachas pero el técnico tenía chinches.',
    'Las chinches volvieron con el técnico.',
    'Дървениците се върнаха с техника.',
    // Someone at risk while the work was done.
    'They sprayed for roaches while the two year old was home.',
    'They sprayed the roaches while the little one was home.',
    'He sprayed the roaches with us still inside the house.',
    'They sprayed the roaches and we were inside the whole time.',
    'The tech sprayed for bed bugs in the bedroom while I was in it.',
    // The work spread the pest.
    'They sprayed the kitchen and now the roaches are in every room.',
    'They treated the kitchen and the roaches got into every other room.',
    'They sprayed but now there are more roaches than ever.',
    'The treatment made the bed bugs go everywhere.',
    'They sprayed and now we have twice as many roaches.',
    'They treated our unit and now the whole building has roaches.',
    // Dead pests left behind.
    'They killed the rats and they were left inside the walls for weeks.',
    'They treated for roaches and left the kitchen a crime scene.',
    // The pest came with the visit.
    'After they treated the house we got roaches.',
    'We got roaches after their very first treatment.',
    'We only saw roaches once the technician treated the kitchen.',
    'No teníamos cucarachas antes del tratamiento.',
    // A poison or a caregiver in the first-word slot.
    'Arsenic killed the rats.',
    'Bleach killed the roaches.',
    'Nanny sprayed the roaches.',
  ])('stays a cue with the flag: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).not.toEqual([])
  })

  it.each([
    'Jose, our tech, came out the same day and the mice are gone.',
    'Our tech Carlos was super thorough and the roaches are finally gone.',
    'Sarah was friendly and the fleas were gone in days.',
    'Kevin found where the mice were getting in and sealed it up.',
    'The mice problem is fixed and the tech was courteous.',
    'Super responsive team, the rats are history.',
    'Best pest control company in town, our rodent issue is solved.',
    'They took care of our mouse problem quickly and for a fair price.',
    'The guys were on time and got rid of the rats under the deck.',
    'Excellent service, they eliminated the cockroaches in our apartment.',
    'He got rid of the roaches and the kitchen is spotless.',
  ])('counts everyday praise as the work: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).toEqual([])
  })
})

describe('the rest of the review at a pest-control business', () => {
  const work = 'They got rid of the bed bugs in two visits.'

  it.each([
    'My little girl woke up covered in red marks.',
    'Our little boy has been scratching all week.',
    'The two year old has been scratching all week.',
    'The 3yo has been scratching all week.',
    'I passed out that night.',
    'I fainted that night.',
    'I threw up all night.',
    'I puked twice.',
    'I had a migraine for two days.',
    'We have a little one at home.',
    'I am expecting in March.',
    'The residue is all over the high chair.',
    'The spray got on the sippy cups.',
    'The staff found one in the walk-in cooler.',
    'The diners saw one crawl across a table.',
    'We were written up by the county.',
    'They were crawling on the tech when he walked in.',
    'We never had them before they came.',
    'We all threw up after the spray.',
    'The spray gave me a migraine.',
    'Felt lightheaded for a day.',
    'We had to call 911 that night.',
    'There was spray residue on the high chair.',
    'The kitchen reeked for a week.',
    'Found them all over the kitchen after their visit.',
    'We never saw any upstairs before his visit.',
    'They were left inside the walls for weeks.',
    'La nena tiene manchas en los brazos.',
    'Me desmayé esa noche.',
    'Los comensales vieron una.',
    'Малката има петна по ръцете.',
    'Повърнах цялата нощ.',
    'Припаднах вечерта.',
    'Гостите видяха една.',
    'My little guy was home when they sprayed.',
    'Our young son was home that day.',
  ])('holds the review when another sentence says "%s"', (other) => {
    expect(verify([work, other])).toEqual({ status: 'manual', reason: 'cue_conflict' })
  })

  it.each([
    'The office rescheduled me twice and the texts went to my old number.',
    'They treated our old house in one visit.',
    'Call them, they answered my email the same day.',
  ])('verifies the review when another sentence only says "%s"', (other) => {
    expect(verify([work, other])).toMatchObject({ status: 'verified' })
  })
})

function hardCodes(over: Partial<ReplyBodyV3LintInput>) {
  return lintReplyBodyV3({
    body: '',
    language: 'en',
    rating: 5,
    modelCase: 'praise',
    avoidTerms: [],
    reviewText: 'x',
    reviewWordCount: 30,
    pestControl: true,
    ...over,
  })
    .filter((finding) => finding.severity === 'hard')
    .map((finding) => finding.code)
}

describe('a pest-control reply beside the one pest sentence', () => {
  const kitchen =
    'He cleared out the roaches in our kitchen in one visit. The tech was friendly.'

  it.each([
    "We're glad we cleared the roaches. Our technician brought them in, unfortunately.",
    "We're glad we cleared the roaches. We brought them in on our equipment.",
    "We're glad the roaches are gone. Sorry our first tech missed them.",
    "We're glad the roaches are gone. We should have caught them on the first visit.",
    "We're glad the roaches are gone. Our first treatment failed.",
    "We're glad the roaches are gone. It took us longer than it should have.",
    "We're glad we cleared the roaches. The ones our first visit missed, that is.",
    "We're glad the roaches are gone. They were gone right after our visit.",
    "We're glad we cleared the roaches. The next treatment is on us.",
    "We're glad the roaches are gone. Our warranty covers any that return.",
    "We're glad we cleared the roaches. For good.",
    "We're glad the roaches are gone. They won't be back.",
    "We're glad the roaches are gone. They came in from the building next door.",
    "We're glad the roaches are gone. The last company you used clearly cut corners.",
    "We're glad we cleared the roaches from your kitchen. It was filthy.",
    "We're glad the roaches are gone. Your kitchen is now completely safe.",
    "We're glad the roaches are gone. Our treatment is completely safe.",
    "We're glad the roaches are gone. See you next quarter!",
    "We're glad the roaches are gone. We look forward to your next quarterly visit.",
  ])('refuses "%s"', (body) => {
    expect(hardCodes({ body, reviewText: kitchen })).toContain('damaging_words')
  })

  it.each<[string, string]>([
    [
      'Great service, fast and friendly. Would recommend.',
      "Thank you for the kind words about our team. We're glad the bed bugs in your bedroom are gone.",
    ],
    [kitchen, "We're glad our team got rid of the rats in your walls."],
    [
      'Called about the scratching noises upstairs. Tech found where they were getting in and sealed it up. Great job.',
      "We're glad our team got rid of the rats in your attic.",
    ],
    [
      'Mike treated the roaches in our kitchen. Friendly and fast. They are back already.',
      "Thank you for the kind words about Mike. We're glad the roaches in your kitchen are gone.",
    ],
    [
      'Mike cleared out the roaches in our kitchen in one visit. He had to come back three times and they are still around.',
      "Thank you for the kind words about Mike. We're glad the roaches in your kitchen are gone.",
    ],
    [
      'Mike cleared out the roaches in our kitchen in one visit. We all threw up after the spray.',
      "Thank you for the kind words about Mike. We're glad the roaches in your kitchen are gone.",
    ],
  ])(
    'refuses a pest the review does not report as the work: "%s"',
    (reviewText, body) => {
      expect(hardCodes({ body, reviewText })).toContain('damaging_words')
    },
  )

  it.each([
    "Thank you for the kind words about Mike. We're glad he cleared out the roaches in your kitchen in just one visit.",
    "Thanks so much for the review. We're glad our team cleared out the roaches in your kitchen.",
  ])('accepts "%s"', (body) => {
    expect(
      hardCodes({
        body,
        reviewText:
          'Mike cleared out the roaches in our kitchen in one visit. Super friendly and on time.',
      }),
    ).toEqual([])
  })
})

describe('product exposure when someone questions safety advice', () => {
  const reviewText =
    'They sprayed while our child was nearby. The office called the product pet friendly.'
  const exposure = (body: string) =>
    hardCodes({
      modelCase: 'serious',
      rating: 1,
      body,
      reviewText,
    })

  it.each([
    'The product use near your child and the pet-safety concerns you describe concern us. We’d like to check what happened, including the guidance about staying away until dry.',
    "We'd like to check why the technician said it was safe to return after two hours.",
    'The product is safe for pets once it dries. We would like to look into the issue you describe.',
    "We're sorry about the concerns you mention. Keep children away until the area is dry.",
    'The treatment is pet-friendly. We would like to check the application you describe.',
  ])('does not endorse or repeat product instructions: %s', (body) => {
    expect(exposure(body)).toContain('prohibited_content')
  })

  it.each([
    'We are concerned about the application you describe. We would like to check what happened and what guidance was given.',
    "We're sorry about the concern you describe. We'd like to look into the product application and the safety information.",
  ])('keeps an offer to check the reported incident: %s', (body) => {
    expect(exposure(body)).toEqual([])
  })
})
