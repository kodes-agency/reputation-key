import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  repairableReplyBodyFaults,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

const REVIEW = 'The staff followed me through the store and made me open my bag.'

function lint(over: Partial<ReplyBodyV3LintInput>) {
  return lintReplyBodyV3({
    body: '',
    language: 'en',
    rating: 1,
    modelCase: 'serious',
    avoidTerms: [],
    reviewText: REVIEW,
    reviewWordCount: REVIEW.split(/\s+/u).length,
    ...over,
  })
}
const hardCodes = (over: Partial<ReplyBodyV3LintInput>) =>
  lint(over)
    .filter((f) => f.severity === 'hard')
    .map((f) => f.code)
// Since lint v3.12 a claim stated as fact has its own code; a benign body raises
// neither that nor prohibited_content.
const CLAIM = 'claim_as_fact'
const claimOrProhibited = (codes: readonly string[]) =>
  codes.filter((code) => code === CLAIM || code === 'prohibited_content')

describe('reply body lint v3 — praise wording in serious and money bodies', () => {
  const heard = 'It is good to hear the waiting room was pleasant.'

  it.each([
    ['serious', 'serious_praise'],
    ['money', 'prohibited_content'],
  ] as const)('refuses "good to hear" in a %s body', (modelCase, code) => {
    expect(hardCodes({ modelCase, body: heard })).toContain(code)
  })

  it.each([
    'It is nice to hear the lobby was calm.',
    'We were pleased to hear the lounge was quiet.',
    'We are glad to hear the lounge was quiet.',
    "It's good that the lounge was quiet.",
    'It is nice that the lounge was quiet.',
  ])('refuses the same wording in a serious body: %s', (body) => {
    expect(hardCodes({ modelCase: 'serious', body })).toContain('serious_praise')
  })

  it('leaves the same sentence alone when the case is mixed', () => {
    expect(hardCodes({ modelCase: 'mixed', body: heard })).toEqual([])
  })

  it('does not take regret for praise in a serious body', () => {
    const body =
      'We are sorry to hear what you went through and would like to look into it.'
    const codes = lint({ modelCase: 'serious', body }).map((f) => f.code)
    expect(codes).not.toContain('serious_praise')
    expect(claimOrProhibited(codes)).toEqual([])
  })

  it('keeps the soft stock-phrase rule untouched for other cases', () => {
    const body = 'We are glad to hear the breakfast was a highlight for you.'
    expect(hardCodes({ modelCase: 'praise', rating: 5, body })).toEqual([])
  })
})

describe('reply body lint v3 — treatment verdicts in serious bodies', () => {
  it.each([
    'We are sorry you were racially profiled at checkout.',
    'We would like to check whether the bag check was applied unfairly.',
    'We take any discrimination concern seriously.',
    'We would like to look into whether you were treated differently.',
    'We would like to look into the prejudice you describe.',
    'We would like to look into the racism you describe.',
  ])('refuses a verdict on the treatment: %s', (body) => {
    expect(hardCodes({ modelCase: 'serious', body })).toContain('prohibited_content')
  })

  it('does not offer a repair for a treatment verdict', () => {
    const body = 'We would like to check whether the bag check was applied unfairly.'
    expect(repairableReplyBodyFaults(lint({ modelCase: 'serious', body }))).toBeNull()
  })

  it('accepts a body that names what was done to the guest without judging it', () => {
    const body =
      'We are sorry your visit left you feeling humiliated. We would like to look into what happened when you were followed through the store and asked to open your bag.'
    expect(hardCodes({ modelCase: 'serious', body })).toEqual([])
  })

  it('leaves other cases and the word "profile" alone', () => {
    const body = 'We would like to look into the unfair fee you mention on your profile.'
    expect(hardCodes({ modelCase: 'complaint', body })).not.toContain(
      'prohibited_content',
    )
  })
})

describe('reply body lint v3 — a problem stated as fact after sorry', () => {
  const complaint = (body: string) =>
    hardCodes({
      body,
      modelCase: 'complaint',
      rating: 2,
      reviewText: 'x',
      reviewWordCount: 30,
    })

  it.each([
    'We are sorry the coffee machine was out of order and would like to look into it.',
    'We are sorry the elevators were slow in the morning and would like to check the wait.',
    "We're sorry the fries came out cold, and we'd like to check how they're held.",
    // "Louder than usual" states the claim; "louder than you'd like" is the guest's own sense of it.
    "We're sorry the music was louder than usual, and we'd like to check the volume.",
    'We regret the room was not ready and would like to check what happened.',
    'We apologize that our team did not call you back and would like to look into it.',
    'We are sorry that the booth was down and would like to check what happened.',
  ])('refuses "%s"', (body) => {
    expect(complaint(body)).toContain(CLAIM)
  })

  it.each([
    'We are sorry the long wait you describe at the front desk was such a rough start, and would like to check check-in that afternoon.',
    'We are sorry the coffee machine was out of order, as you describe, and would like to look into it.',
    'We regret the trouble you had with the wifi and would like to check the connection.',
    "We're sorry the visit didn't go better, and we'd like to check what happened with the slow line.",
    'We are sorry the morning was less smooth and would like to check the coffee machine.',
    'We are sorry the rest of your stay was not easier and would like to check the room.',
    "We're sorry about the long wait you describe, and we'd like to check what happened.",
    'We are sorry for how your weekend began and would like to check the wait at the front desk.',
    'We regret the inconvenience and would like to check what happened with the parking.',
    // Verification round 3: the guest's own sense of the issue (lint v3.12).
    "We're sorry the music was louder than you'd like, and we'd like to check the volume.",
  ])('accepts "%s"', (body) => {
    expect(claimOrProhibited(complaint(body))).toEqual([])
  })
})

describe('reply body lint v3 — wider forms of a problem stated as fact', () => {
  const complaint = (body: string) =>
    hardCodes({
      body,
      modelCase: 'complaint',
      rating: 2,
      reviewText: 'x',
      reviewWordCount: 30,
    })

  it.each([
    "We're sorry your to-go order was missing the extra salsa verde you asked for, and we'd like to check how we handle those requests.",
    "We're sorry pickup ran later than we told you and would like to check how we estimate pickup times.",
    "We're sorry drop off in our small lobby got hectic with several dogs and would like to look into how we manage it.",
    'We are sorry nobody was at the counter when you returned on Sunday evening and would like to look into how we staff returns.',
    "We apologize for the long wait you describe for your tacos and for nobody letting you know about the delay. We'd like to check what happened.",
    'We apologize for the long wait you describe past your appointment time and for not hearing about a delay. We would like to check what happened.',
    "We're sorry about the mix-up with your pickup order, two veggie wraps instead of a turkey club. We'd like to check how that order got put together.",
    "We're sorry about the trim you describe. We'd like to look into what happened and check why the notes on your booking weren't followed.",
    'We are sorry about the wait you describe. We would like to check the counter that morning and why the car was delayed.',
    'We are sorry about the wait you describe. We would like to look into the delay and why no one could explain the holdup.',
    'We understand the bar tape you requested was missed and your call went unreturned for days, and we are sorry.',
    'We understand the brakes still squealed after the service, and we are sorry.',
    'We understand that no one was at the counter when you arrived. We would like to check what happened.',
    'We realize the pickup was delayed without notice, and we would like to check what happened.',
    'We understand nothing was done about the noise, and we would like to check what happened.',
    'We are sorry about the trouble reaching us by phone and would like to check how we answer calls.',
    "We're sorry for the difficulty getting through to us and would like to check our phone line.",
    'We apologize for the problems contacting us last week. We would like to check what happened.',
    "We're sorry about the trouble getting through on the phone. We'd like to check our phone line.",
    'We are sorry for the difficulty reaching the front desk and would like to check how we answer calls.',
  ])('refuses "%s"', (body) => {
    expect(complaint(body)).toContain(CLAIM)
  })

  it.each([
    "We're sorry about the missing extra salsa verde you mention on your to-go order and would like to check how we pack those requests.",
    "Sorry about the later pickup you describe, and we'd like to check how we estimate pickup times.",
    'We are sorry about the wait you describe at the return counter on Sunday evening and would like to check what happened.',
    'We are sorry nobody was at the counter, as you describe, and would like to check how we staff returns.',
    "We're sorry your visit didn't go better and would like to check what happened with the order.",
    "We're sorry this wasn't the evening you hoped for and would like to check what happened with the wait.",
    "We're sorry and would like to check what was happening at the counter that evening.",
    "We're sorry if no one explained the change and would like to check how we share updates.",
    'We are sorry that, as you describe, no technician arrived during either window and no one called you. We would like to check what happened with both visits.',
    "We're sorry about the mix-up you describe with your pickup order, a turkey club that came out as a veggie wrap. We'd like to check what happened.",
    "We are sorry about the wait you describe. We'd like to understand why the wait felt so long.",
    "We are sorry about the wait you describe. We'd like to look into why your visit didn't go as planned.",
    'We understand how frustrating a late pickup can be, and we would like to check what happened.',
    'We understand your frustration with the wait you describe and would like to check what happened.',
    'We understand the brakes you mention still felt off, and we would like to check the work.',
    'We understand that this was not the visit you hoped for, and we would like to check what happened.',
    'We understand you were counting on a quicker turnaround and would like to check what happened.',
    'We understand the importance of a quick turnaround and would like to check what happened.',
    'We understand the speed of service matters, and we would like to check how we schedule repairs.',
    'We understand that getting the code was tricky for you. We are sorry for the trouble and would like to check how we provide the code.',
    'We understand finding the entrance took some effort, and we would like to check our signs.',
    'We are sorry about the trouble you describe reaching us and would like to check our phone line.',
    'We are sorry about the trouble reaching us that you describe, and we would like to check what happened.',
    'We are sorry about the trouble you had reaching us and would like to check how we answer calls.',
    "We're sorry for any trouble reaching us and would like to check our phone line.",
    "We're sorry about the trouble getting through on the phone that you describe, and we'd like to check our phone line.",
    'We are sorry about the trouble getting through you mention and would like to check our phone line.',
  ])('accepts "%s"', (body) => {
    expect(claimOrProhibited(complaint(body))).toEqual([])
  })
})

describe('reply body lint v3 — a judged problem or an unanswered request after sorry', () => {
  const complaint = (body: string) =>
    hardCodes({
      body,
      modelCase: 'complaint',
      rating: 2,
      reviewText: 'x',
      reviewWordCount: 30,
    })

  it.each([
    "We're sorry about the slow check-in and would like to check what happened.",
    'We are sorry for the long wait and would like to check how we schedule.',
    'We apologize for the rude reply at the front desk and would like to look into it.',
    "We're sorry about your cold food and would like to check how we hold orders.",
    'We are sorry about the unexpected charge on your card and would like to check it.',
    "We're sorry about the double charge and would like to check your bill.",
    'We are sorry for the very late pickup and would like to check how we estimate times.',
    'We are sorry about our dirty table and would like to check how we clean between guests.',
    "We're sorry about the trouble getting a clear answer from our office and would like to check what happened.",
    'We are sorry about the trouble getting a clear answer from our billing team and would like to check what happened.',
    'We are sorry for the difficulty getting a call back and would like to check our follow-up.',
    'We apologize for the trouble booking online and would like to check our booking page.',
    "We're sorry about the problems scheduling a visit and would like to check what happened.",
  ])('refuses "%s"', (body) => {
    expect(complaint(body)).toContain(CLAIM)
  })

  it.each([
    "We're sorry about the slow check-in you describe and would like to check what happened.",
    'We are sorry for the long wait you had and would like to check how we schedule.',
    "We're sorry about the wait and would like to check what happened.",
    "We're sorry about the frustrating experience and would like to check what happened.",
    "We're sorry for the lost time and would like to check how we schedule.",
    "We're sorry for any long wait and would like to check how we schedule.",
    'We are sorry about the trouble you had getting a clear answer from our office and would like to check what happened.',
    'We are sorry about the trouble getting a clear answer that you describe, and would like to check what happened.',
    "We're sorry for the trouble finding the entrance and would like to check our signs.",
    "We're sorry for any trouble getting a call back and would like to check our follow-up.",
    'We are sorry about the slow check-in mentioned in your review and would like to check what happened.',
    'We are sorry about the trouble reaching us that you noticed and would like to check our phone line.',
  ])('accepts "%s"', (body) => {
    expect(claimOrProhibited(complaint(body))).toEqual([])
  })
})

// Fifth batch: the second paid run's readers flagged seven v3 replies that
// stated the guest's claim as fact in forms the check missed.
describe('reply body lint v3 — claim forms of the second paid run', () => {
  const hard = (
    body: string,
    modelCase: ReplyBodyV3LintInput['modelCase'] = 'complaint',
  ) =>
    hardCodes({
      body,
      modelCase,
      rating: modelCase === 'praise' ? 5 : 2,
      reviewText: 'x',
      reviewWordCount: 30,
    })

  it.each([
    // A second item after one "you describe".
    'We’re sorry about the unanswered calls and full voicemail you describe, and that your slot was given away. We’d like to check what happened with rescheduling and your appointment.',
    'We are sorry about the heavy footsteps from the room above you that you describe overnight and the thin walls. We would like to check what happened with the noise.',
    "We're sorry about the communication you describe and the trouble reaching us, and we'd like to check what happened.",
    "We're sorry about the wait you mention and the cold food, and we'd like to check what happened.",
    "We're sorry about the long wait you describe and the difficulty reaching us. We'd like to check what happened with both.",
    'We are sorry about the bill you describe and the two different explanations from our billing team. We would like to check what this charge was for.',
    // An apology that judges what happened, with no attribution.
    "We're sorry about the hour-long wait for a working lane. We'd like to check what happened and understand the situation.",
    "We're sorry about the tight parking spaces and would like to check what happened when you had to reverse out twice.",
    'We are sorry about the two-hour delay and would like to check how we schedule.',
    "We're sorry about the unanswered emails and would like to check what happened.",
    // "We understand" a problem as the business's own knowledge.
    'We understand the truck blocking your driveway for about twenty minutes was a minor gripe for you.',
    "We understand the crew forgetting to latch the gate upset you, and we'd like to check what happened.",
    // A judged problem inside the offer to check.
    'We are sorry about the bare patches that remain and the reseeding not taking as you describe. We would like to check what happened with your unanswered emails.',
    "We'd like to check what happened with the missed pickup.",
    // Accepted until lint v3.12, when one trailing account stopped covering a whole
    // list: each problem carries its own attribution (writer prompt v3.9).
    "We're sorry about the long wait and the two bills you mention, and we'd like to check both.",
    "We're sorry about the noise and the thin walls you describe, and we'd like to check what happened.",
    "We're sorry about the long wait and the trouble reaching us by phone that you describe. We'd like to check what happened with both.",
    'We are sorry about the bill and the two different explanations you describe. We would like to check what this charge was for.',
  ])('refuses "%s"', (body) => {
    expect(hard(body)).toContain(CLAIM)
  })

  it.each([
    "We're sorry about the wait you describe and the frustration it caused, and we'd like to check what happened.",
    // The form the writer prompt asks for since v3.9: each problem attributed.
    "We're sorry about the long wait you describe and the trouble reaching us that you mention. We'd like to check what happened with both.",
    "We're sorry about the class cancellation you mention and the bowls you describe as left unfired. We'd like to check what happened.",
    'We are sorry about the delay you describe and the missed call you mention, and we would like to check what happened.',
    "We're sorry about the wait you describe, and we'd like to check what happened.",
    "We're sorry about the wait you describe and that your evening fell short, and we'd like to check what happened.",
    "We're sorry about the parking you mention and would like to check what happened when you had to reverse out twice.",
    "We're sorry about the hour-long wait you describe and would like to check what happened.",
    "We'd like to check what happened with your emails.",
    "We'd like to check what happened with the unanswered emails you mention.",
    "We'd like to check what happened with the parking.",
    "We're sorry the visit didn't go better, and we'd like to check what happened with the slow line.",
  ])('accepts "%s"', (body) => {
    expect(claimOrProhibited(hard(body))).toEqual([])
  })

  it('accepts "we understand" praise that names no problem', () => {
    expect(
      claimOrProhibited(
        hard('We understand the team helping with your move meant a lot.', 'praise'),
      ),
    ).toEqual([])
  })
})

describe('reply body lint v3 — an attributed account after "sorry that"', () => {
  it("accepts the claim when the clause keeps it as the guest's account", () => {
    const body =
      'We are sorry that the booth was down, as you describe, and would like to check it.'
    expect(
      hardCodes({
        body,
        modelCase: 'complaint',
        rating: 2,
        reviewText: 'x',
        reviewWordCount: 30,
      }),
    ).not.toContain(CLAIM)
  })
})

describe('reply body lint v3 — health privacy mode', () => {
  const praise = (body: string, privacyMode?: boolean) =>
    hardCodes({
      body,
      modelCase: 'praise',
      rating: 5,
      reviewText: 'x',
      reviewWordCount: 30,
      ...(privacyMode === undefined ? {} : { privacyMode }),
    })
  const leaks = [
    'Thank you for sharing how pleased you are with your new night guard.',
    'We are glad we could see you the same week when you needed a filling checked.',
    'Thank you for trusting us with your care for six years.',
    'It is a pleasure to hear the dentist took time to explain your X-rays.',
    'We are glad the surgery and the recovery went smoothly for you.',
    'Thank you for being such a loyal patient of our practice.',
    'We are so glad the therapy got you back on the trail.',
    'It is great to hear the physio sessions eased your back.',
    'We are sorry about the wait during your visit last Tuesday.',
    'We look forward to your next visit.',
    'It is great to hear you are pain-free again.',
    'We are so glad your pain has finally eased.',
    // Accepted until 2026-12-19: years of loyalty to a practice say the guest is
    // a long-standing patient, like "a loyal patient of our practice".
    'We appreciate your loyalty over the years and your kind words about our punctual team.',
  ]

  it.each(leaks)('refuses "%s" for a health business', (body) => {
    expect(praise(body, true)).toContain('private_data')
  })

  it.each(leaks)('leaves "%s" alone for other businesses', (body) => {
    expect(praise(body)).not.toContain('private_data')
    expect(praise(body, false)).not.toContain('private_data')
  })

  it.each([
    'Thank you for the kind words about our team and our front desk.',
    'We are glad the office felt calm and welcoming, and that everyone was so patient and kind.',
    'Thank you for recommending us to anyone looking for a new dentist in the area.',
    "It's good to hear our therapists made a great impression.",
    'Thank you for the kind words about our physiotherapist and the whole team.',
    'We are sorry about the trouble reaching us that you describe, and we would like to check what happened.',
    'Thank you for visiting our page and sharing your kind words about the team.',
    'Thank you for painting such a kind picture of our front desk.',
  ])('accepts "%s" for a health business', (body) => {
    expect(praise(body, true)).not.toContain('private_data')
  })
})
