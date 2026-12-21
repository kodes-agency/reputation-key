import { describe, expect, it } from 'vitest'
import { lintReplyBodyV3, type ReplyBodyV3LintInput } from './reply-body-v3-lint'

// Hostile review 4 (2026-12-19), the reply side: a pest-control reply may say
// the pest is gone only when the review says so plainly, once, and nothing in
// it undoes that: the pest back, seen again or short-lived, a denial or a wish,
// another pest, or thanks that carry more than the team or the tech's name.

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

const gone = "We're glad the roaches are gone."
const cleared =
  'Mike cleared out the roaches in our kitchen in one visit. Super friendly.'

describe('a pest-control reply that says the pest is gone', () => {
  it.each<[string, string]>([
    // Undone anywhere in the review.
    ['They got rid of the roaches in one visit. Came back within a week.', gone],
    ['They got rid of the roaches in one visit. Still there.', gone],
    ['They got rid of the roaches in one visit. Saw 3 yesterday.', gone],
    ["They got rid of the roaches in one visit. Didn't last.", gone],
    ['They got rid of the roaches in one visit. Those suckers are back.', gone],
    ['They got rid of the roaches in one visit. Needed a second treatment.', gone],
    ['They got rid of the roaches in one visit. Or so we thought.', gone],
    ['They got rid of the roaches. Lasted three days.', gone],
    ['Eliminaron las cucarachas. Volvieron.', gone],
    // Re-attack of review 4: partial, hedged, questioned or another company's work.
    ['They got rid of some of the roaches.', gone],
    ['They got rid of most of the roaches.', gone],
    ['The roaches are gone for now.', gone],
    ['They got rid of the roaches. Not.', gone],
    ['They got rid of the roaches. Not all of them.', gone],
    ['They got rid of the roaches. Kind of.', gone],
    ['They got rid of the roaches?', gone],
    ['The roaches are gone, per the tech.', gone],
    ['We hired a new company and they got rid of the roaches.', gone],
    ['Raid got rid of the roaches.', gone],
    // A room, count or speed the review does not give.
    [
      'They got rid of the roaches in two visits.',
      "We're glad we got rid of the roaches in one visit.",
    ],
    [
      'They got rid of the roaches in our garage.',
      "We're glad we got rid of the roaches in your kitchen.",
    ],
    [
      'They got rid of the roaches. It took months.',
      "We're glad we got rid of the roaches so quickly.",
    ],
    ['Премахнаха хлебарките. Върнаха се.', gone],
    // Denied, wanted, reported or for a while.
    ['They did not get rid of the roaches.', gone],
    ["They couldn't get rid of the roaches.", gone],
    ['Nobody got rid of the roaches.', gone],
    ['Need to get rid of the roaches.', gone],
    ['Called them to get rid of the roaches.', gone],
    ['The roaches were never treated.', gone],
    ['The roaches were gone for a week.', gone],
    ['The roaches would be gone in a week.', gone],
    ['Mike said the roaches would be gone.', gone],
    // Another pest in the same sentence.
    [
      'They treated the roaches but the bed bugs are a problem.',
      "We're glad the bed bugs are gone.",
    ],
    [
      'They got rid of the roaches but not the bed bugs.',
      "We're glad the bed bugs are gone.",
    ],
    [
      'They got rid of the roaches and now we have mice.',
      "We're glad the mice are gone.",
    ],
    ['They got rid of the roaches but the bed bugs are a problem.', gone],
    // Thanks about more than the team or a name the review gives.
    [
      cleared,
      "Thank you for the kind words about our safe spray. We're glad we cleared the roaches.",
    ],
    [
      cleared,
      "Thank you for the kind words about the free retreatment. We're glad we cleared the roaches.",
    ],
    [
      cleared,
      "Thank you for the kind words about our rude tech. We're glad we cleared the roaches.",
    ],
    [
      cleared,
      "Thank you for the kind words about Bob. We're glad we cleared the roaches.",
    ],
  ])('refuses it for "%s"', (reviewText, body) => {
    expect(hardCodes({ body, reviewText })).toContain('damaging_words')
  })

  it.each<[string, string]>([
    [
      cleared,
      "Thank you for the kind words about Mike. We're glad we cleared the roaches.",
    ],
    [
      cleared,
      "Thank you for the kind words about our team. We're glad the roaches are gone.",
    ],
    ['The fleas were gone in a week. Great service.', "We're glad the fleas are gone."],
    [cleared, "We're glad we cleared out the roaches in your kitchen in one visit."],
    [
      'Our house was infested with roaches and they got rid of the roaches in two visits.',
      "We're glad we got rid of the roaches in two visits.",
    ],
  ])('accepts it for "%s"', (reviewText, body) => {
    expect(hardCodes({ body, reviewText })).toEqual([])
  })
})
