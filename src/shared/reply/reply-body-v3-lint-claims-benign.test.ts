import { describe, expect, it } from 'vitest'
import {
  lintReplyBodyV3,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

// Verification round 3: replies a careful manager would write, chosen as the
// hardest of 30 new ones. Each names who did the service, the effect on the
// guest's own visit or occasion, or the guest's own sense of the issue; none
// states the guest's claim as fact.

function claimCodes(body: string, modelCase: ReplyBodyV3LintInput['modelCase']) {
  return lintReplyBodyV3({
    body,
    language: 'en',
    rating: modelCase === 'praise_with_issue' ? 4 : 2,
    modelCase,
    avoidTerms: [],
    reviewText: 'x',
    reviewWordCount: 30,
  })
    .filter((finding) => finding.severity === 'hard')
    .map((finding) => finding.code)
}

describe('reply body lint v3 — benign replies from verification round 3', () => {
  it.each([
    [
      'complaint',
      "Thank you for sharing this with us. We're sorry the long wait you describe took away from your anniversary dinner, and we'd like to check with the team who worked the floor that night.",
    ],
    [
      'complaint',
      "Thank you for letting us know. We're sorry about the scratch on the dresser you mention, which added stress to an already busy moving day. We'd like to look into your move with the crew lead who handled your job.",
    ],
    [
      'complaint',
      "Thanks for your review. We're sorry to hear about the missed callback you describe, as we know how much your plans depended on it. We'd like to follow up on your reservation with our front desk manager.",
    ],
    [
      'complaint',
      "Thank you for reaching out. We're sorry about the leak you mention, which we know disrupted your whole day. We'd like to review the work order with the plumber who came out to your home.",
    ],
    [
      'complaint',
      "Thank you for your review. We're sorry the room you describe fell short of what you expected for your trip, and we'd like to look into how room changes were handled that evening.",
    ],
    [
      'complaint',
      "Thank you for telling us about this. We're sorry the party you describe didn't go as you planned, especially since it was your son's birthday. We'd like to check with the party host who ran your event.",
    ],
    [
      'complaint',
      "Thanks for the review. We're sorry the wash you describe didn't meet your expectations, and we'd like to look into your visit with the attendant who finished your car.",
    ],
    [
      'complaint',
      "Thank you for sharing your experience. We're sorry about the wait you describe, which cut into your workday. We'd like to review the schedule for your appointment with our front office.",
    ],
    [
      'mixed',
      "Thank you for the kind words about the food. We're sorry the patio was colder than you'd like, and we'd like to look into how we heat that space on cooler nights.",
    ],
    [
      'mixed',
      "We're so glad you enjoyed your massage. We're sorry checkout took longer than you hoped, and we'd like to check with the team that was at the front desk that afternoon.",
    ],
    [
      'mixed',
      "Thanks for the feedback about your room. We're sorry about the noise you describe, which made it hard to get a good night's sleep, and we'd like to look into how our night staff responded.",
    ],
    [
      'praise_with_issue',
      "Thank you so much for the lovely review! We're glad you loved brunch, and we're sorry the wait was longer than you'd hoped.",
    ],
    [
      'praise_with_issue',
      "Thank you for trusting us with your pup. We're sorry the cost was more than you expected, and we're glad the visit went well.",
    ],
    [
      'praise_with_issue',
      "Thanks for joining us and for the great review! We're sorry finding the entrance was tricky for you the first time.",
    ],
    [
      'praise_with_issue',
      "Thank you for the wonderful review. We're glad you enjoyed dinner, and we're sorry the music was a bit louder than you would like.",
    ],
    [
      'praise_with_issue',
      "Thank you for the kind words about our team. We're sorry the waiting room wasn't as comfortable for you as it could be.",
    ],
    [
      'money',
      "Thank you for letting us know. We're sorry the final bill was higher than you expected, and we'd like to look into your invoice with the technician who quoted the job.",
    ],
    [
      'complaint',
      "Thank you for telling us. We're sorry to hear about your dog's visit and the injury you describe, and we'd like to speak with the groomer who worked with your dog that day.",
    ],
    [
      'complaint',
      "Thank you for your review. We're sorry about the late start you describe, with your boat departing so soon after, and we'd like to check with the guide who led your tour.",
    ],
    [
      'complaint',
      "Thank you for sharing this. We're sorry the robe and locker you describe weren't what you expected from us, and we'd like to follow up on your visit with our spa manager.",
    ],
  ] as const)('accepts a %s reply: "%s"', (modelCase, body) => {
    expect(claimCodes(body, modelCase)).not.toContain('claim_as_fact')
  })
})
