import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  replyScenarioDecisionSchema,
  splitStar,
  starGroup,
  verifyReplyScenario,
  type ReplyScenario,
  type ScenarioTopic,
  type SplitStar,
  type StarGroup,
  type WrittenScenario,
} from './reply-scenario'

type Sentence = { n: number; text: string }
type Decision = Record<string, unknown>
type Result = ReturnType<typeof verifyReplyScenario>
type Extra = { urgentConflict?: boolean; override?: WrittenScenario }

const sentencesOf = (...texts: readonly string[]): Sentence[] =>
  texts.map((text, index) => ({ n: index + 1, text }))

// A clear five-star thank-you on sentence one. Each case overrides what it tests.
const decision = (patch: Decision = {}): Decision => ({
  case: 'praise',
  primary: [1],
  primaryTopic: null,
  secondary: [],
  pointCoverage: 'complete',
  seriousRefs: [],
  disputeRefs: [],
  problemRefs: [],
  praiseRefs: [1],
  uncertainty: 'clear',
  avoidSpans: [],
  ...patch,
})

const point = (kind: string, refs: number[], topic: string | null = null) => ({
  kind,
  topic,
  refs,
})

const span = (sentence: number, start: number, end: number) => ({ sentence, start, end })

const run = (input: unknown, sentences: readonly Sentence[], extra: Extra = {}): Result =>
  verifyReplyScenario({ decision: input, sentences, ...extra })

function expectVerified(
  result: Result,
  scenario: WrittenScenario,
  topic: ScenarioTopic | null = null,
) {
  expect(result).toMatchObject({ status: 'verified', case: scenario, topic })
}

// A manual result explains itself without repeating what the guest wrote.
function expectManual(result: Result, sentences: readonly Sentence[]) {
  expect(result.status).toBe('manual')
  if (result.status !== 'manual') return
  expect(result.reason.length).toBeGreaterThan(0)
  for (const { text } of sentences) {
    if (text.length > 0) expect(result.reason).not.toContain(text)
  }
}

const refused = (input: unknown, sentences: readonly Sentence[], extra: Extra = {}) =>
  expectManual(run(input, sentences, extra), sentences)

// An unsupported topic must never reach the reply: the verifier may refuse the
// decision or keep the case without a topic.
function expectNoTopic(result: Result) {
  if (result.status === 'verified') expect(result.topic).toBeNull()
  else expect(result.reason.length).toBeGreaterThan(0)
}

describe('scenario names', () => {
  it('lists the seven written cases in decision order, most serious first', () => {
    expect([...WRITTEN_SCENARIOS]).toEqual([
      'serious',
      'money',
      'complaint',
      'mixed',
      'praise_with_issue',
      'praise',
      'unclear',
    ])
  })

  it('offers parking, waiting time and room cleanliness as the only narrow topics', () => {
    expect([...SCENARIO_TOPICS]).toEqual(['parking', 'waiting_time', 'room_cleanliness'])
  })

  it('keeps written cases, star groups and single stars in one scenario type', () => {
    expectTypeOf<ScenarioTopic>().toEqualTypeOf<
      'parking' | 'waiting_time' | 'room_cleanliness'
    >()
    expectTypeOf<StarGroup>().toEqualTypeOf<'stars_1_2' | 'stars_3' | 'stars_4_5'>()
    expectTypeOf<SplitStar>().toEqualTypeOf<'star_1' | 'star_2' | 'star_4' | 'star_5'>()
    expectTypeOf<ReplyScenario>().toEqualTypeOf<WrittenScenario | StarGroup | SplitStar>()
  })
})

describe('ratings without written feedback', () => {
  it('groups one and two stars, three stars, and four and five stars', () => {
    expect([1, 2, 3, 4, 5].map(starGroup)).toEqual([
      'stars_1_2',
      'stars_1_2',
      'stars_3',
      'stars_4_5',
      'stars_4_5',
    ])
  })

  it('splits every group star into its own setting and leaves three stars whole', () => {
    expect([1, 2, 3, 4, 5].map(splitStar)).toEqual([
      'star_1',
      'star_2',
      null,
      'star_4',
      'star_5',
    ])
  })

  it.each([0, 6, -1, 2.5, 4.999, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a rating of %s outside the whole stars one to five',
    (rating) => {
      expect(() => starGroup(rating)).toThrow(RangeError)
      expect(() => splitStar(rating)).toThrow(RangeError)
    },
  )
})

describe('decision shape', () => {
  it('accepts a complete decision and returns it unchanged', () => {
    const full = decision({
      case: 'mixed',
      primary: [2, 3],
      primaryTopic: 'waiting_time',
      secondary: [point('praise', [1]), point('problem', [4], 'parking')],
      pointCoverage: 'unaligned',
      problemRefs: [2, 3, 4],
      praiseRefs: [1],
      uncertainty: 'ordinary_ambiguity',
      avoidSpans: [span(2, 0, 4)],
    })
    const parsed = replyScenarioDecisionSchema.safeParse(full)
    expect(parsed.success).toBe(true)
    expect(parsed.data).toEqual(full)
  })

  it.each(Object.keys(decision()))('requires the %s field', (field) => {
    const { [field]: _omitted, ...rest } = decision()
    expect(replyScenarioDecisionSchema.safeParse(rest).success).toBe(false)
  })

  const upTo = (length: number) => Array.from({ length }, (_, i) => i + 1)

  it.each<[string, Decision]>([
    ['an extra field', { note: 'free text' }],
    ['a star group as the case', { case: 'stars_1_2' }],
    ['an unknown case', { case: 'billing' }],
    ['no primary sentence', { primary: [] }],
    ['three primary sentences', { primary: [1, 2, 3] }],
    ['sentence zero', { primary: [0] }],
    ['a fractional sentence', { primary: [1.5] }],
    ['a sentence past 10,000', { primary: [10001] }],
    ['the base topic', { primaryTopic: 'base' }],
    ['an unknown topic', { primaryTopic: 'noise' }],
    ['four secondary points', { secondary: upTo(4).map((n) => point('praise', [n])) }],
    ['a secondary point without sentences', { secondary: [point('praise', [])] }],
    ['a secondary point with three refs', { secondary: [point('praise', upTo(3))] }],
    ['an unknown secondary kind', { secondary: [point('complaint', [1])] }],
    ['a secondary point with no topic', { secondary: [{ kind: 'praise', refs: [1] }] }],
    ['an extra secondary field', { secondary: [{ ...point('praise', [1]), why: 'x' }] }],
    ['an unknown coverage state', { pointCoverage: 'partial' }],
    ['seventeen praise sentences', { praiseRefs: upTo(17) }],
    ['a null flag list', { seriousRefs: null }],
    ['an unknown uncertainty', { uncertainty: 'unsure' }],
    ['nine spans to avoid', { avoidSpans: upTo(9).map((n) => span(n, 0, 3)) }],
    ['an extra span field', { avoidSpans: [{ ...span(1, 0, 3), text: 'abc' }] }],
  ])('rejects %s', (_label, patch) => {
    expect(replyScenarioDecisionSchema.safeParse(decision(patch)).success).toBe(false)
  })
})

describe('choosing the case by precedence', () => {
  const chargeWithNoise = sentencesOf(
    'Beautiful views from the balcony.',
    'I was charged twice for the room.',
    'The noise at night kept us awake.',
  )
  const billing = decision({
    case: 'money',
    primary: [2],
    secondary: [point('problem', [3]), point('praise', [1])],
    disputeRefs: [2],
    problemRefs: [3],
    praiseRefs: [1],
  })

  it('treats a five-star charge with a noise complaint as billing', () => {
    expectVerified(run(billing, chargeWithNoise), 'money')
  })

  it.each(['complaint', 'mixed', 'praise_with_issue', 'praise', 'unclear'])(
    'refuses %s when the decision flags a disputed payment',
    (scenario) => {
      refused({ ...billing, case: scenario }, chargeWithNoise)
      refused({ ...billing, case: scenario, primary: [3] }, chargeWithNoise)
    },
  )

  const theftAndCharge = sentencesOf(
    'Someone took my wallet from the room.',
    'I was charged twice as well.',
  )
  const theft = decision({
    case: 'serious',
    primary: [1],
    secondary: [point('dispute', [2])],
    seriousRefs: [1],
    disputeRefs: [2],
    praiseRefs: [],
  })

  it('treats theft with a disputed charge as a serious concern', () => {
    expectVerified(run(theft, theftAndCharge), 'serious')
  })

  it.each(['money', 'complaint', 'mixed', 'praise', 'unclear'])(
    'refuses %s when the decision flags a serious concern',
    (scenario) => {
      refused({ ...theft, case: scenario, primary: [2] }, theftAndCharge)
    },
  )

  const harassmentAndPraise = sentencesOf(
    'The breakfast was lovely.',
    'A staff member kept making remarks that made me feel unsafe at the bar.',
  )
  const harassment = decision({
    case: 'serious',
    primary: [2],
    secondary: [point('praise', [1])],
    seriousRefs: [2],
    praiseRefs: [1],
  })

  it('treats harassment alongside praise as a serious concern', () => {
    expectVerified(run(harassment, harassmentAndPraise), 'serious')
  })

  it('refuses a serious case or billing whose main sentence is not the flagged one', () => {
    refused({ ...harassment, primary: [1], secondary: [] }, harassmentAndPraise)
    refused({ ...billing, primary: [3] }, chargeWithNoise)
  })

  it('refuses a serious case or billing without the matching evidence', () => {
    const plain = sentencesOf('The room was small.')
    for (const scenario of ['serious', 'money']) {
      refused(decision({ case: scenario, praiseRefs: [], problemRefs: [1] }), plain)
    }
  })
})

describe('ordinary cases need their own evidence', () => {
  const praiseAndWait = sentencesOf(
    'Lovely dinner and friendly staff.',
    'We waited an hour for our table.',
  )
  const both = { problemRefs: [2], praiseRefs: [1] }
  const withPraise = { primary: [2], secondary: [point('praise', [1])], ...both }

  it.each<[WrittenScenario, Decision]>([
    ['complaint', { case: 'complaint', ...withPraise }],
    ['mixed', { case: 'mixed', ...withPraise }],
    ['praise_with_issue', { case: 'praise_with_issue', ...withPraise }],
  ])('accepts %s when its evidence is present', (scenario, patch) => {
    expectVerified(run(decision(patch), praiseAndWait), scenario)
  })

  it('refuses a complete answer that lost its flagged compliment', () => {
    refused(decision({ case: 'complaint', primary: [2], ...both }), praiseAndWait)
  })

  it('accepts praise supported by every praised sentence', () => {
    const praise = decision({ primary: [1, 2], praiseRefs: [1, 2] })
    expectVerified(run(praise, sentencesOf('Lovely dinner.', 'Kind staff.')), 'praise')
  })

  it.each<[string, Decision]>([
    ['praise that also flags a problem', { primary: [1], ...both }],
    ['praise without praise evidence', { primary: [1], praiseRefs: [] }],
    ['praise whose main sentence is not praise', { primary: [2], praiseRefs: [1] }],
    ['a complaint without a problem', { case: 'complaint', primary: [2] }],
    ['a complaint led by praise', { case: 'complaint', primary: [1], ...both }],
    [
      'mixed without praise',
      { case: 'mixed', primary: [2], problemRefs: [2], praiseRefs: [] },
    ],
    ['mixed without a problem', { case: 'mixed', primary: [1], praiseRefs: [1, 2] }],
    ['mixed led by the praise', { case: 'mixed', primary: [1], ...both }],
    ['praise with an issue but no issue', { case: 'praise_with_issue', primary: [1] }],
    [
      'praise with an issue led by praise',
      { case: 'praise_with_issue', primary: [1], ...both },
    ],
  ])('refuses %s', (_label, patch) => {
    refused(decision(patch), praiseAndWait)
  })

  it('refuses a secondary point that cites no matching evidence', () => {
    for (const kind of ['praise', 'dispute', 'serious']) {
      const secondary = [point(kind, kind === 'praise' ? [2] : [1])]
      refused(
        decision({ case: 'complaint', primary: [2], secondary, ...both }),
        praiseAndWait,
      )
    }
  })
})

describe('uncertain meaning', () => {
  const vague = sentencesOf('Well, it was what it was.')
  const unclear = decision({
    case: 'unclear',
    praiseRefs: [],
    uncertainty: 'ordinary_ambiguity',
  })

  it('accepts unclear feedback for ordinary ambiguity', () => {
    expectVerified(run(unclear, vague), 'unclear')
  })

  it('refuses another case when the meaning is ordinarily ambiguous', () => {
    refused(decision({ uncertainty: 'ordinary_ambiguity' }), vague)
  })

  it.each<[string, Decision]>([
    ['a serious flag', { seriousRefs: [1] }],
    ['a disputed payment', { disputeRefs: [1] }],
  ])('refuses unclear feedback that carries %s', (_label, patch) => {
    refused({ ...unclear, ...patch }, vague)
  })

  it.each([...WRITTEN_SCENARIOS])(
    'keeps %s manual when sensitive meaning is ambiguous',
    (scenario) => {
      const sentences = sentencesOf('Something happened in the room that night.')
      const sensitive = decision({
        case: scenario,
        seriousRefs: scenario === 'serious' ? [1] : [],
        disputeRefs: scenario === 'money' ? [1] : [],
        uncertainty: 'sensitive_ambiguity',
      })
      refused(sensitive, sentences)
    },
  )

  it('keeps a decision manual when a current urgent finding conflicts with it', () => {
    const sentences = sentencesOf('Lovely stay.')
    expectVerified(run(decision(), sentences, { urgentConflict: false }), 'praise')
    refused(decision(), sentences, { urgentConflict: true })
  })
})

describe('incomplete coverage', () => {
  const sentences = sentencesOf(
    'Great pool.',
    'The room was small.',
    'Breakfast was cold.',
  )

  it.each(['over_capacity', 'unaligned', 'both'])(
    'never turns %s coverage into praise alone',
    (pointCoverage) => {
      refused(decision({ pointCoverage }), sentences)
    },
  )

  it('refuses overflow while a point slot is still empty', () => {
    const partial = decision({
      case: 'complaint',
      primary: [2],
      secondary: [point('problem', [3]), point('praise', [1])],
      pointCoverage: 'over_capacity',
      problemRefs: [2, 3],
      praiseRefs: [1],
    })
    refused(partial, sentences)
  })

  it('keeps the main complaint when five points exceed the four available places', () => {
    const review = sentencesOf(
      ...sentences.map((item) => item.text),
      'We waited an hour.',
      'Our room was noisy.',
    )
    const partial = decision({
      case: 'complaint',
      primary: [2],
      secondary: [point('problem', [3]), point('problem', [4]), point('problem', [5])],
      pointCoverage: 'over_capacity',
      problemRefs: [2, 3, 4, 5],
      praiseRefs: [1],
    })
    expectVerified(run(partial, review), 'complaint')
  })
})

describe('checking the whole review for missed cues', () => {
  it.each<[string, readonly string[]]>([
    ['English', ['Lovely stay and kind staff.', 'I was charged twice.']],
    ['Spanish', ['Una estancia preciosa.', 'Me cobraron dos veces.']],
    ['Bulgarian', ['Прекрасен престой.', 'Таксуваха ме два пъти.']],
  ])(
    'refuses praise when an unflagged %s double charge appears anywhere',
    (_lang, texts) => {
      refused(decision(), sentencesOf(...texts))
    },
  )

  it.each<[string, readonly string[]]>([
    ['English', ['Lovely stay and kind staff.', 'I was not charged twice.']],
    ['Spanish', ['Una estancia preciosa.', 'No me cobraron dos veces.']],
    ['Bulgarian', ['Прекрасен престой.', 'Не ме таксуваха два пъти.']],
  ])('accepts praise when the %s double charge is denied', (_lang, texts) => {
    expectVerified(run(decision(), sentencesOf(...texts)), 'praise')
  })

  it.each<[string, readonly string[]]>([
    ['English pests', ['Lovely staff.', 'We found bed bugs in the bed.']],
    ['English illness', ['Lovely staff.', 'I got food poisoning after dinner.']],
    ['English theft', ['Lovely staff.', 'My wallet was stolen from the room.']],
    ['Spanish illness', ['Personal encantador.', 'Tuve una intoxicación alimentaria.']],
    ['Bulgarian illness', ['Любезен персонал.', 'Получих хранително отравяне.']],
  ])('refuses praise when an unflagged %s report appears anywhere', (_label, texts) => {
    refused(decision(), sentencesOf(...texts))
  })

  const denied = sentencesOf("No, I wasn't charged twice.", 'The noise was the problem.')
  const noise = { primary: [2], problemRefs: [2], praiseRefs: [] }

  it('treats a denied double charge followed by noise as a complaint', () => {
    expectVerified(run(decision({ case: 'complaint', ...noise }), denied), 'complaint')
  })

  it('refuses billing built on a charge the guest denies', () => {
    const billing = decision({
      ...noise,
      case: 'money',
      primary: [1],
      secondary: [point('problem', [2])],
      disputeRefs: [1],
    })
    refused(billing, denied)
  })

  it('refuses a complaint that leaves an unflagged double charge out', () => {
    const sentences = sentencesOf('I was charged twice.', 'The noise was the problem.')
    refused(decision({ case: 'complaint', ...noise }), sentences)
  })

  it.each([
    'I was not only charged twice, I also had to call three times.',
    'No one helped after they charged us twice.',
    'No solo me cobraron dos veces, también tuve que llamar.',
    'Не само ме таксуваха два пъти, а и чаках цял ден.',
    'There was no soap and mould on the walls.',
    'They still have my deposit.',
    'The deposit still shows on my card.',
    'Mi depósito sigue retenido.',
    'Депозитът още е блокиран.',
  ])('does not accept praise over a possible unresolved issue in "%s"', (report) => {
    refused(decision(), sentencesOf('Great staff.', report))
  })

  it.each([
    'The previous hotel charged us twice.',
    'En otro hotel me cobraron dos veces.',
    'В друг хотел ме таксуваха два пъти.',
    'Another reviewer wrote “I was charged twice”.',
  ])('cannot use a report about someone else as the guest’s dispute in "%s"', (text) => {
    refused(
      decision({ case: 'money', disputeRefs: [1], praiseRefs: [] }),
      sentencesOf(text),
    )
  })

  it('keeps a separate first-hand dispute after a reported one', () => {
    const text = 'Another hotel charged us twice, but here they charged us twice too.'
    expectVerified(
      run(
        decision({ case: 'money', disputeRefs: [1], praiseRefs: [] }),
        sentencesOf(text),
      ),
      'money',
    )
  })
})

describe('a payment problem at another place or already fixed', () => {
  const praiseOn = (...refs: number[]) => decision({ primary: refs, praiseRefs: refs })

  it('verifies praise when the only charge was at a different hotel', () => {
    const sentences = sentencesOf(
      'My last hotel charged me twice for parking.',
      'Here they validated my ticket before I even asked.',
      'That was a nice surprise.',
    )
    expectVerified(run(praiseOn(2, 3), sentences), 'praise')
  })

  it('verifies praise when the clause about another hotel ends with a clause about this one', () => {
    const sentences = sentencesOf(
      'Another hotel billed me twice, but here the front desk was great.',
    )
    expectVerified(run(praiseOn(1), sentences), 'praise')
  })

  it.each([
    'My last hotel was fine, but you charged me twice for parking.',
    'My last hotel charged me twice for parking and you did the same.',
    'My previous review said you charged me twice.',
    'Another hotel charged me twice, and I am still waiting for a refund here.',
  ])('still refuses praise over "%s"', (text) => {
    const result = run(praiseOn(1), sentencesOf(text))
    expect(result).toMatchObject({ status: 'manual', reason: 'cue_conflict' })
  })

  it('keeps refusing praise over a safety report about another hotel', () => {
    const result = run(
      praiseOn(2),
      sentencesOf('Our last hotel had bedbugs.', 'Lovely staff.'),
    )
    expect(result).toMatchObject({ status: 'manual', reason: 'cue_conflict' })
  })

  it('verifies praise when the guest says an old duplicate charge was fixed', () => {
    const sentences = sentencesOf(
      'The front desk was kind and quick.',
      'That old duplicate charge was fixed before I left.',
      'We would stay again.',
    )
    expectVerified(run(praiseOn(1, 3), sentences), 'praise')
  })

  it.each([
    'The duplicate charge was not fixed.',
    'They charged us twice and never fixed it.',
    'The duplicate charge was fixed but it still shows on my card.',
    'The duplicate charge was fixed, but I am still waiting for the refund.',
    'They told me the duplicate charge was fixed.',
    'The duplicate charge was only fixed after I complained.',
    'Was the duplicate charge fixed?',
    'The fire exit was chained shut but staff fixed it.',
  ])('still refuses praise over "%s"', (text) => {
    const result = run(praiseOn(1), sentencesOf('Lovely staff.', text))
    expect(result).toMatchObject({ status: 'manual', reason: 'cue_conflict' })
  })
})

describe('an injury the guest already had', () => {
  const praiseOn = (...refs: number[]) => decision({ primary: refs, praiseRefs: refs })

  it('verifies praise when the injury is one the guest came in with', () => {
    const sentences = sentencesOf(
      'Dr. Lane has been my go-to for years.',
      'Been going on and off for about five years whenever my old running injuries flare up.',
      'Always gets me sorted in a few visits.',
    )
    expectVerified(run(praiseOn(1, 3), sentences), 'praise')
  })

  it.each([
    'My old running injury got worse after the session here.',
    'I came in with a sports injury and left with a second one from your equipment.',
    'I got injured on your treatment table.',
  ])('still refuses praise over "%s"', (text) => {
    const result = run(praiseOn(1, 2), sentencesOf('Lovely staff.', text))
    expect(result).toMatchObject({ status: 'manual', reason: 'cue_conflict' })
  })
})

describe('narrow topics', () => {
  const complaintOn = (sentences: readonly Sentence[], patch: Decision = {}) =>
    run(
      decision({
        case: 'complaint',
        praiseRefs: [],
        problemRefs: sentences.map(({ n }) => n),
        ...patch,
      }),
      sentences,
    )

  it.each<[ScenarioTopic, string]>([
    ['parking', 'There was no parking space left.'],
    ['parking', 'No había sitio en el aparcamiento.'],
    ['parking', 'Нямаше място на паркинга.'],
    ['waiting_time', 'We waited an hour for our table.'],
    ['waiting_time', 'Esperamos una hora para la mesa.'],
    ['waiting_time', 'Чакахме един час за маса.'],
    ['room_cleanliness', 'The room was dirty.'],
    ['room_cleanliness', 'La habitación estaba sucia.'],
    ['room_cleanliness', 'Стаята беше мръсна.'],
  ])('keeps %s when the main sentence supports it: %s', (topic, text) => {
    expectVerified(
      complaintOn(sentencesOf(text), { primaryTopic: topic }),
      'complaint',
      topic,
    )
  })

  it('keeps parking for a disputed parking charge', () => {
    const parkingCharge = decision({
      case: 'money',
      primaryTopic: 'parking',
      disputeRefs: [1],
      praiseRefs: [],
    })
    const sentences = sentencesOf('I was charged twice for parking.')
    expectVerified(run(parkingCharge, sentences), 'money', 'parking')
  })

  it('can select a parking contact without reducing the severity of a report', () => {
    const report = decision({
      case: 'serious',
      primaryTopic: 'parking',
      seriousRefs: [1],
      praiseRefs: [],
    })
    const sentences = sentencesOf('My bag was stolen from the car park.')
    expectVerified(run(report, sentences), 'serious', 'parking')
    refused(report, sentences, { override: 'complaint' })
  })

  it('distinguishes a clear subject from a clear opinion about it', () => {
    const uncertain = decision({
      case: 'unclear',
      primaryTopic: 'parking',
      praiseRefs: [],
      uncertainty: 'ordinary_ambiguity',
    })
    expectVerified(
      run(uncertain, sentencesOf('The parking was… something.')),
      'unclear',
      'parking',
    )
    expectVerified(run(uncertain, sentencesOf('I have no words.')), 'unclear', null)
    refused(uncertain, sentencesOf('My bag was stolen from the car park.'))
  })

  it('never adds a topic the decision left open', () => {
    expectVerified(complaintOn(sentencesOf('The parking was full.')), 'complaint', null)
  })

  it('drops a topic the main sentence does not support', () => {
    expectNoTopic(
      complaintOn(sentencesOf('The room was dirty.'), { primaryTopic: 'parking' }),
    )
  })

  it('drops a topic tied with another inside the main evidence', () => {
    const oneSentence = sentencesOf('The parking was full and the room was dirty.')
    expectNoTopic(complaintOn(oneSentence, { primaryTopic: 'parking' }))
    const twoSentences = sentencesOf('The parking was full.', 'The room was dirty.')
    expectNoTopic(complaintOn(twoSentences, { primary: [1, 2], primaryTopic: 'parking' }))
  })

  it('drops a topic found only in a secondary point', () => {
    const sentences = sentencesOf('The room was dirty.', 'The parking was full.')
    const secondary = [point('problem', [2], 'parking')]
    expectNoTopic(complaintOn(sentences, { primaryTopic: 'parking', secondary }))
    expectVerified(complaintOn(sentences, { secondary }), 'complaint', null)
  })

  it('drops a topic when coverage is incomplete', () => {
    const partial = {
      primaryTopic: 'parking',
      secondary: [point('problem', [2])],
      pointCoverage: 'over_capacity',
    }
    expectNoTopic(
      complaintOn(sentencesOf('The parking was full.', 'It was cold.'), partial),
    )
  })
})

describe('sentence references', () => {
  const twoLovely = sentencesOf('Lovely.', 'Kind staff.')

  it.each<[string, readonly Sentence[], Decision]>([
    [
      'a sentence past the end',
      sentencesOf('Lovely.'),
      { primary: [2], praiseRefs: [2] },
    ],
    [
      'a sentence that was left out',
      [
        { n: 1, text: 'Lovely.' },
        { n: 3, text: 'Kind staff.' },
      ],
      { primary: [2], praiseRefs: [2] },
    ],
    [
      'an empty sentence',
      [
        { n: 1, text: 'Lovely.' },
        { n: 2, text: '' },
      ],
      { primary: [2], praiseRefs: [1, 2] },
    ],
    ['main sentences out of order', twoLovely, { primary: [2, 1], praiseRefs: [1, 2] }],
    ['a repeated reference', twoLovely, { praiseRefs: [1, 1] }],
    ['no sentences at all', [], {}],
    [
      'repeated sentence numbers',
      [
        { n: 1, text: 'Lovely.' },
        { n: 1, text: 'Kind staff.' },
      ],
      {},
    ],
  ])('refuses %s', (_label, sentences, patch) => {
    refused(decision(patch), sentences)
  })
})

describe('words to keep out of the reply', () => {
  // "We found bed bugs in the bed." has 29 characters: "bed bugs" is 9 to 17.
  const bugs = sentencesOf('Lovely staff.', 'We found bed bugs in the bed.')
  const serious = (avoidSpans: unknown[], sentences: readonly Sentence[] = bugs) =>
    run(
      decision({
        case: 'serious',
        primary: [2],
        secondary: [point('praise', [1])],
        seriousRefs: [2],
        praiseRefs: [1],
        avoidSpans,
      }),
      sentences,
    )

  it('accepts spans that mark words inside their sentence', () => {
    const result = serious([span(2, 9, 17), span(2, 25, 28)])
    expectVerified(result, 'serious')
    if (result.status === 'verified') expect(result.decision.avoidSpans).toHaveLength(2)
  })

  it.each<[string, ReturnType<typeof span>[]]>([
    ['one character', [span(2, 9, 10)]],
    ['forty-one characters', [span(2, 0, 41)]],
    ['an end past the sentence', [span(2, 20, 30)]],
    ['an end before the start', [span(2, 17, 9)]],
    ['a negative start', [span(2, -1, 3)]],
    ['a missing sentence', [span(3, 0, 3)]],
    ['overlapping spans', [span(2, 9, 17), span(2, 13, 20)]],
  ])('refuses a span with %s', (_label, spans) => {
    expectManual(serious(spans), bugs)
  })

  it('keeps repeated privacy markers out of evidence on both sides of real words', () => {
    const sentences = sentencesOf('Lovely staff.', '🐛 [PERSON] bed bugs [PERSON]')
    expectVerified(serious([span(2, 11, 19)], sentences), 'serious')
    expectManual(serious([span(2, 3, 9)], sentences), sentences)
    expectManual(serious([span(2, 21, 27)], sentences), sentences)
    const onlyMarkers = sentencesOf(
      '[PERSON] [CONTACT] [ADDRESS] [FINANCIAL] [IDENTIFIER] [SECRET]',
    )
    expectManual(run(decision(), onlyMarkers), onlyMarkers)
  })

  it('counts span offsets in characters, not UTF-16 units', () => {
    // 🐛 is one code point and two UTF-16 units: the sentence has 11 code points
    // and a UTF-16 length of 12. Counted in UTF-16 units, 6 to 11 would be " bugs".
    const sentences = sentencesOf('Lovely staff.', '🐛 bed bugs!')
    expectVerified(serious([span(2, 2, 10)], sentences), 'serious')
    expectVerified(serious([span(2, 6, 11)], sentences), 'serious')
    expectManual(serious([span(2, 10, 12)], sentences), sentences)
  })
})

describe('a manager choosing a different case', () => {
  const sentences = sentencesOf(
    'Lovely dinner and friendly staff.',
    'We waited an hour for our table.',
  )
  const mixed = decision({
    case: 'mixed',
    primary: [2],
    secondary: [point('praise', [1])],
    problemRefs: [2],
    praiseRefs: [1],
  })

  it.each<WrittenScenario>(['complaint', 'praise_with_issue', 'mixed'])(
    'allows %s when the same evidence supports it',
    (override) => {
      expectVerified(run(mixed, sentences, { override }), override)
    },
  )

  it.each<WrittenScenario>(['praise', 'serious', 'money'])(
    'refuses %s without evidence for it',
    (override) => {
      refused(mixed, sentences, { override })
    },
  )

  it('cannot demote a serious concern or a disputed payment', () => {
    const theft = sentencesOf(
      'Someone took my wallet from the room.',
      'I was charged twice.',
    )
    const serious = decision({
      case: 'serious',
      secondary: [point('dispute', [2])],
      seriousRefs: [1],
      disputeRefs: [2],
      praiseRefs: [],
    })
    for (const override of ['money', 'complaint', 'unclear'] as const) {
      refused(serious, theft, { override })
    }
    const charge = sentencesOf('I was charged twice.', 'The room was small.')
    const money = decision({
      case: 'money',
      secondary: [point('problem', [2])],
      disputeRefs: [1],
      problemRefs: [2],
      praiseRefs: [],
    })
    for (const override of ['complaint', 'mixed', 'praise'] as const) {
      refused(money, charge, { override })
    }
  })

  it('cannot override past an urgent conflict or a decision that failed its checks', () => {
    refused(mixed, sentences, { override: 'complaint', urgentConflict: true })
    refused({ ...mixed, problemRefs: [] }, sentences, { override: 'complaint' })
  })
})

describe('failures stay safe', () => {
  const marker = 'Quillonbury'
  const sentences = sentencesOf(`${marker} was lovely.`, `${marker} was cold.`)

  const expectNoMarker = (result: Result) => {
    expect(result.status).toBe('manual')
    if (result.status === 'manual') expect(result.reason).not.toContain(marker)
  }

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['text', `${marker} was lovely`],
    ['a list', [decision()]],
    ['a case echoing the review', decision({ case: `${marker} was lovely` })],
    ['a field echoing the review', decision({ [marker]: `${marker} was lovely` })],
  ])('returns a manual result for %s without echoing the review', (_label, input) => {
    const result = run(input, sentences)
    expectManual(result, sentences)
    expectNoMarker(result)
  })

  it('keeps guest words out of the reason for a failed meaning check', () => {
    expectNoMarker(
      run(decision(), sentencesOf(`${marker} lovely.`, 'I was charged twice.')),
    )
    expectNoMarker(run(decision({ avoidSpans: [span(1, 0, 60)] }), sentences))
    expectNoMarker(run(decision({ problemRefs: [2] }), sentences))
  })

  it('returns the checked decision with a verified case', () => {
    expect(run(decision(), sentencesOf('Lovely stay.'))).toEqual({
      status: 'verified',
      case: 'praise',
      topic: null,
      decision: decision(),
    })
  })
})
