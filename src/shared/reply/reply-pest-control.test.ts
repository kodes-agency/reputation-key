import { describe, expect, it } from 'vitest'
import { lintReplyBodyV3, type ReplyBodyV3LintInput } from './reply-body-v3-lint'
import { findScenarioCues } from './reply-scenario-cues'
import { verifyReplyScenario, type WrittenScenario } from './reply-scenario'
import { isPestControlCategory } from './reply-pest-control'

// A pest-control business removes pests: a pest the guest reports beside the
// work done on it is that work, not a safety cue. Everywhere else, and wherever
// the review names harm or the sentence says the business brought the pest in,
// pests stay serious. Synthetic reviews from the 2026-12-18 paid run and its
// hostile review.

const sentencesOf = (...texts: readonly string[]) =>
  texts.map((text, index) => ({ n: index + 1, text }))

const decision = (patch: Record<string, unknown> = {}) => ({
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

const run = (
  input: unknown,
  sentences: ReturnType<typeof sentencesOf>,
  pestControl?: boolean,
) =>
  verifyReplyScenario({
    decision: input,
    sentences,
    ...(pestControl === undefined ? {} : { pestControl }),
  })

const seriousCues = (sentence: string, pestControl?: boolean) =>
  findScenarioCues(sentence, pestControl === undefined ? {} : { pestControl })
    .filter((cue) => cue.kind === 'serious')
    .map((cue) => cue.status)

const PEST_SENTENCES = [
  'He cleared out the roaches in our kitchen in one visit.',
  'Kofi treated my cockroach situation like a crime scene.',
  'They got rid of the bed bugs in two treatments.',
  'The rats in the attic are gone.',
  'We had mice in the garage and now they are gone.',
  'They trapped the mouse that was living in our pantry.',
  'He got rid of the roaches and the kitchen is spotless.',
  'The rodents stopped coming in after the visit.',
  'The fleas were gone in a week.',
  'The roaches were back a week after the treatment.',
  'A bit pricey, but the bed bugs are gone.',
  'Eliminaron las cucarachas de la cocina.',
  'Sacaron el ratón del garaje.',
  'Премахнаха хлебарките от кухнята.',
  'Хванаха мишката за един ден.',
  'The tech who did the mouse work was careful and the droppings stopped within a week.',
]

describe('pest words at a pest-control business', () => {
  it.each(PEST_SENTENCES)('are a serious cue by default: "%s"', (sentence) => {
    expect(seriousCues(sentence)).toEqual(['active'])
  })

  it.each(PEST_SENTENCES)('are the work itself with the flag: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).toEqual([])
  })

  it('keeps the old reading when the flag is false', () => {
    expect(seriousCues(PEST_SENTENCES[0]!, false)).toEqual(['active'])
  })

  // Everyday wording (2026-12-19): the work, the home, the time and the service,
  // praised or complained about. The last three are adapted from synthetic
  // evaluation set 4, so that set no longer confirms this rule independently.
  it.each([
    'Mike was great and the ants in the kitchen are gone.',
    'Fast, friendly, and the roaches were gone in a week.',
    "Carlos sprayed for roaches and we haven't seen one since.",
    'They got rid of our bed bug problem in two treatments.',
    'The technician treated the whole house for fleas and they were gone in three days.',
    'Our mouse problem is finally solved.',
    'Great service, the spiders are gone from the basement.',
    'Dan found how the rats were getting in and sealed it up.',
    'Within a week of the first treatment, the roaches were gone.',
    'They treated for termites and gave us a ten year warranty.',
    'The rats were back a month later, so they came out again for free.',
    'Still seeing roaches two weeks after the treatment.',
    'The ants came back after a week and nobody returned my calls.',
    'Booked online, the tech showed up on time and treated the yard for fleas.',
    'He explained everything and the roaches were gone by the next morning.',
    'Very professional, mice gone in a week.',
    'We had a bad roach problem and they took care of it.',
    'Called on Monday, they came Tuesday, and the mice were gone by Friday.',
    'Price was fair and the bed bugs are gone.',
    'The rats stopped coming back after they sealed the garage.',
    'Honest guy, told us we only needed one treatment for the roaches.',
    'The roaches came back a week later and they never sent anyone.',
    'Paid for three treatments and we still have mice.',
    'The fleas are still here after two treatments.',
    'They sprayed for ants but the ants are back.',
    'Paid for a full treatment in March and by May the roaches were right back.',
    'Imani, the tech who did the mouse work, was careful and the droppings stopped within a week.',
    'Winston wiped out the roaches in our apartment and was nice about it.',
  ])('count as the work with the flag: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).toEqual([])
  })

  it.each([
    'Their technician left roaches all over our kitchen.',
    'We got bed bugs from their technician.',
    'The tech tracked cockroaches in from his truck.',
    'Now our whole house is infested with fleas after their visit.',
    'Their crew infested our home with bed bugs.',
    'The bed bugs came with their equipment.',
    'A mouse was living in our pantry until they came.',
    'There are roaches in the bathroom.',
  ])('stay serious with the flag when no work is named: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).not.toEqual([])
  })

  it.each([
    'They treated for roaches but tracked more in from the truck.',
    'After the treatment the roaches spread to the bedrooms.',
    'We got bed bugs from their technician during the treatment.',
    'They sprayed for fleas and left more on the couch.',
    'We never had roaches until the treatment.',
    'We got fleas after their treatment.',
    'Después del tratamiento tenemos chinches.',
    'След обработката имаме хлебарки.',
  ])('stay serious with the flag when the business brought them: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).not.toEqual([])
  })

  it.each([
    'Their technician brought bed bugs into our house during the treatment.',
    'They treated for rats and left rat poison where my dog could reach it.',
    "After the treatment the roaches were gone from my baby's room.",
    'The rats came back and one bit my son.',
    'Their crew sealed the rats inside our wall and they died there.',
    'Rats came back and chewed through the wiring.',
    'My kids got a rash after they sprayed for fleas.',
    "They cleared the mice but left droppings all over my kid's room.",
    'The roaches came back and my wife broke out in hives.',
    'They treated the bed bugs but I still woke up covered in welts.',
    'After the bed bug treatment I was itchy all night.',
    'After the roach treatment the fumes gave my husband a headache and nausea.',
    'The rat treatment fumes triggered my asthma.',
    'The fleas came back and we ended up in urgent care.',
    'The mice came back and my grandson ended up in the ER.',
    'I am pregnant and the cockroaches came back.',
    'The fleas came back and Bella had to see the vet.',
    'The bed bugs came back and stung my newborn.',
    'The cockroach treatment was toxic and contaminated our food.',
    'The mice came back and got into the formula.',
    'The roaches came back and the health inspector shut us down.',
    'They treated the rats but the chemical smell made me dizzy.',
    'Las chinches volvieron y me picaron toda la noche.',
    'Las pulgas volvieron y picaron a mi esposa.',
    'Las cucarachas volvieron y tuve que ir a urgencias.',
    'Fumigaron las chinches pero nos dejaron ronchas.',
    'El cebo para ratas del tratamiento quedó al alcance de mi perro.',
    'Дървениците се върнаха и ни нахапаха цялата нощ.',
    'Хлебарките се върнаха и отидохме на лекар.',
    'Плъховете се върнаха и внукът ми се изплаши.',
    'Бълхите се върнаха и хапят съпругата ми.',
    'Хлебарките се върнаха в стаята на бебето.',
  ])('stay serious with the flag when harm sits beside them: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).not.toEqual([])
  })

  // The second hostile review: a pest sentence that says anything beyond the
  // work, the place in the home, the time and the service stays a cue.
  it.each([
    'They sprayed the roaches and my nephew had a fever that night.',
    'The bed bugs came back and my girlfriend is covered in blisters.',
    'They treated the bed bugs and I have red bumps everywhere.',
    'The bed bugs came back and we were eaten alive.',
    'They treated the bed bugs but there was blood on our sheets.',
    'The roach treatment burned my eyes.',
    'The roach spray smell made me throw up.',
    'They sprayed roach killer all over our toothbrushes and plates.',
    'The tech sprayed for roaches right on the cutting board we use for food.',
    'They sprayed for roaches while my 2 year old was napping in the next room.',
    'He sprayed the roaches and it dripped onto the stove where I was cooking.',
    'They treated the mice with glue traps on the kitchen counter where we make lunch.',
    'They sealed the mice inside the wall and the smell of rotting is unbearable.',
    'They sprayed for roaches and it got into the fish tank.',
    'Bed bugs came back in the bassinet.',
    'The mice came back into the high chair.',
    'The mice came back and there is urine everywhere.',
    'The city inspector found roaches in my restaurant and closed us for a week.',
    'The inspector found rats in our daycare kitchen.',
    'They cleared the rats out of our daycare in one visit.',
    'The rats came back and we had to close the restaurant for two days.',
    'Roaches came back in our restaurant and a customer filmed one on her plate.',
    'Their exterminator gave us bed bugs.',
    'We caught bed bugs off their technician.',
    'The exterminator had bed bugs on his clothes and now we have them.',
    'The pest control guy had cockroaches in his toolbox.',
    'Roaches crawled out of the sprayer onto our counter.',
    'The inspection kit was crawling with bed bugs.',
    'We got roaches because of their treatment.',
    'Now we have hundreds of roaches thanks to their treatment.',
    'Their treatment pushed the roaches into our bedroom.',
    'The treatment caused the roaches to scatter into every room.',
    'The roaches were gone but their tech dropped some in our pantry.',
    'They treated our home and planted roaches to get repeat business.',
    'Las chinches volvieron y tengo granos por todo el cuerpo.',
    'Fumigaron las cucarachas y mi novia tiene fiebre.',
    'El fumigador nos pegó pulgas.',
    'El exterminador nos contagió chinches.',
    'Tras la fumigación aparecieron cucarachas.',
    'Por culpa del tratamiento las cucarachas se fueron a los dormitorios.',
    'Пръскаха за дървеници и отидохме при доктор.',
    'Хлебарките се върнаха и детенцето кашля.',
    'Откакто пръскаха имаме хлебарки.',
    'Заради пръскането хлебарките избягаха в спалнята.',
    'Пръскачката беше пълна с хлебарки.',
  ])(
    'stay serious with the flag when the sentence says more than the work: "%s"',
    (sentence) => {
      expect(seriousCues(sentence, true)).not.toEqual([])
    },
  )

  it.each([
    'There was mould under the sink after the visit.',
    'My toddler got sick after they sprayed the playroom.',
    'The tech stole my watch from the dresser.',
    'I was injured when his ladder fell.',
    'My kids were vomiting after the treatment.',
    'I am calling my lawyer about the damage.',
  ])('never exempts any other safety cue: "%s"', (sentence) => {
    expect(seriousCues(sentence, true)).not.toEqual([])
  })

  it.each([
    'A flea jumped on my arm in the room.',
    'Había una pulga en la cama.',
    'Бълхите бяха навсякъде в стаята.',
    'A mouse ran across the floor at night.',
  ])('reads a single flea or mouse as a pest: "%s"', (sentence) => {
    expect(seriousCues(sentence)).toEqual(['active'])
  })

  it.each([
    'The kids loved the Mickey Mouse pancakes.',
    'I left my wireless mouse in the room and they mailed it back.',
    'The business center had a broken mouse and keyboard.',
    'Mi hijo dejó el ratón del ordenador en la habitación.',
    'Забравих мишката на лаптопа в стаята.',
  ])('never reads a computer or cartoon mouse as a pest: "%s"', (sentence) => {
    expect(seriousCues(sentence)).toEqual([])
  })
})

describe('a denial that only covers the time before', () => {
  it.each([
    'We never had bed bugs until we stayed here.',
    'I never got sick until I ate the chicken.',
  ])('keeps "%s" in question', (sentence) => {
    expect(seriousCues(sentence)).toEqual(['uncertain'])
  })

  it.each([
    'We never had bed bugs.',
    'There were no roaches at all.',
    'We never got sick and ate there until closing.',
    'No food poisoning at all and we ate there until the last night.',
    'Nunca nos enfermamos y comimos ahí hasta el último día.',
  ])('still reads "%s" as a denial', (sentence) => {
    expect(seriousCues(sentence)).toEqual(['negated'])
  })

  it('holds a hotel complaint that only denies the time before', () => {
    const answer = decision({
      case: 'complaint',
      primary: [1],
      problemRefs: [1],
      praiseRefs: [],
    })
    expect(
      run(
        answer,
        sentencesOf('Check-in was slow.', 'We never had bed bugs until we stayed here.'),
      ),
    ).toEqual({ status: 'manual', reason: 'cue_conflict' })
  })
})

describe('the verifier at a pest-control business', () => {
  const priorPests = [
    [
      'Mice got into our garage over the summer and chewed through the wiring on my truck — $1,100 repair.',
      'Technician Ray found three entry points, sealed them with steel wool and foam, and set traps.',
      "Haven't seen a single dropping since October.",
    ],
    [
      'Moved into an older apartment and the roaches were unreal, like flip on the kitchen light and watch them scatter.',
      "Two treatments with gel bait and I haven't seen one in six weeks.",
      'I can finally leave a dish in the sink overnight without panicking.',
    ],
    [
      "Brought bed bugs home from a hotel, which is honestly the most disgusting thing that's ever happened to me.",
      'Thank you to Andre and his partner for the heat treatment, for a prep checklist that actually made sense, and for not making me feel judged.',
      "Three months clean and I'm sleeping again.",
    ],
    [
      'Mr. Delgado came out for what turned out to be a family of mice living behind our dishwasher.',
      'He was patient with my endless questions, showed me the droppings trail, and came back twice at no charge to check the traps.',
      'Highly recommend.',
    ],
  ] as const
  const praise = decision({ primary: [2, 3], praiseRefs: [2, 3] })

  it.each(priorPests)('treats “%s” as the job only for a pest company', (...texts) => {
    const review = sentencesOf(...texts)
    expect(run(praise, review, true)).toMatchObject({
      status: 'verified',
      case: 'praise',
    })
    expect(run(praise, review, false)).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  it.each([
    'The technician brought more roaches in on his equipment.',
    'Their spray contaminated our food.',
    'Our cat threw up twice after they sprayed.',
  ])('keeps new harm beside resolved pest work serious in “%s”', (report) => {
    expect(run(praise, sentencesOf(...priorPests[1], report), true)).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  it('holds a routine complaint about spraying near a child and a sick pet', () => {
    const review = sentencesOf(
      'The tech started spraying along our baseboards while my two-year-old was crawling on the floor in the next room.',
      'He never told us to clear out or how long to stay away.',
      'Our cat, Pepper, threw up twice that afternoon.',
    )
    const answer = decision({ case: 'complaint', problemRefs: [1], praiseRefs: [] })
    expect(run(answer, review, true)).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  const lateTech = sentencesOf(
    'Booked a roach treatment and the tech showed up three hours after the window.',
    'When I called the office to ask where he was, nobody picked up, just a ringing line.',
    'Then he sprayed the kitchen, left a powdery residue all over my floors and never wiped anything down.',
    'Not impressed at all.',
  )
  // The stored run-3 classifier answer for this review.
  const lateComplaint = decision({
    case: 'complaint',
    primary: [1, 2],
    primaryTopic: 'waiting_time',
    secondary: [{ kind: 'problem', refs: [3], topic: 'room_cleanliness' }],
    problemRefs: [1, 2, 3],
    praiseRefs: [],
  })
  const kofi = sentencesOf(
    'Kofi treated my cockroach situation like a crime scene and I loved every minute.',
    'Gloves, flashlight, little notebook, the whole thing.',
    'He found where they were getting in, fixed it, and left the kitchen cleaner than it was.',
    'I would hire him again just for the show.',
  )
  const kofiPraise = decision({
    primary: [1, 2],
    secondary: [
      { kind: 'praise', refs: [3], topic: 'room_cleanliness' },
      { kind: 'praise', refs: [4], topic: null },
    ],
    praiseRefs: [1, 2, 3, 4],
  })

  it('verifies the stored complaint and praise answers with the flag', () => {
    expect(run(lateComplaint, lateTech, true)).toMatchObject({
      status: 'verified',
      case: 'complaint',
    })
    expect(run(kofiPraise, kofi, true)).toMatchObject({
      status: 'verified',
      case: 'praise',
    })
  })

  it('holds the same answers anywhere else', () => {
    expect(run(lateComplaint, lateTech)).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
    expect(run(kofiPraise, kofi)).toEqual({ status: 'manual', reason: 'cue_conflict' })
  })

  const complaint = decision({
    case: 'complaint',
    primary: [1, 2],
    problemRefs: [1, 2],
    praiseRefs: [],
  })

  it('verifies a complaint that the pests came back', () => {
    const back = sentencesOf(
      'The office never called me back.',
      'The roaches were back a week after the treatment.',
    )
    expect(run(complaint, back, true)).toMatchObject({
      status: 'verified',
      case: 'complaint',
    })
  })

  it.each<[string, readonly string[]]>([
    [
      'a bitten child',
      [
        'The bed bugs are back after three treatments.',
        'My daughter woke up covered in bites.',
      ],
    ],
    [
      'a trip to urgent care',
      ['The roaches came back after the treatment.', 'We ended up in urgent care.'],
    ],
    [
      'a sick pet',
      [
        'The fleas came back a week after the treatment.',
        'Our dog has been scratching ever since.',
      ],
    ],
    [
      'fumes',
      ['They treated the kitchen for roaches.', 'The fumes lingered for two days.'],
    ],
    [
      'a bag on the bed',
      [
        'The technician set his bag on our bed.',
        'Two weeks later we had bed bugs, and they treated them twice.',
      ],
    ],
    [
      'pests brought in on boots',
      [
        'Their tech brought them in on his boots.',
        'The roaches are gone now and he was friendly.',
      ],
    ],
    [
      'blisters',
      ['They got rid of the bed bugs in two visits.', 'My blisters have finally healed.'],
    ],
    ['a fever', ['The roaches are gone after one treatment.', 'My fever is gone too.']],
  ])('holds a complaint when another sentence names %s', (_label, texts) => {
    expect(run(complaint, sentencesOf(...texts), true)).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  it.each([
    'They no-showed my Tuesday appointment and I took the morning off work.',
    'Great field crew, scattered office, so three stars.',
    'He tracked mud across my carpet.',
    'They gave us a ten year warranty.',
    'I left two voicemails before anyone called me back.',
  ])('verifies when another sentence only names the service: "%s"', (other) => {
    const sentences = sentencesOf(
      'The roaches were back a week after the treatment.',
      other,
    )
    expect(run(complaint, sentences, true)).toMatchObject({ status: 'verified' })
  })

  it.each<[string, readonly string[]]>([
    ['motel roaches', ['Check-in was slow.', 'We found roaches in the bathroom.']],
    [
      'restaurant rats',
      ['Slow service.', 'There were rats by the dumpster at the back door.'],
    ],
    [
      'clinic cockroach',
      ['Long wait.', 'A cockroach crawled across the waiting room floor.'],
    ],
    ['motel mouse', ['Check-in was slow.', 'A mouse ran across the floor at night.']],
    ['cafe mouse', ['Slow line.', 'I saw a mouse run behind the pastry case.']],
  ])('holds a %s complaint without the flag', (_label, texts) => {
    const answer = decision({
      case: 'complaint',
      primary: [1],
      problemRefs: [1],
      praiseRefs: [],
    })
    expect(run(answer, sentencesOf(...texts))).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  it.each([
    'Their technician brought bed bugs into our house during the treatment.',
    'They treated for rats and left rat poison where my dog could reach it.',
    "After the treatment the roaches spread into my baby's room.",
    'The rats came back and one bit my son.',
    'Their crew sealed the rats inside our wall and they died there.',
    'Rats came back and chewed through the wiring.',
    'Their technician left roaches all over our kitchen.',
  ])('holds a complaint or praise answer with the flag: "%s"', (text) => {
    const sentences = sentencesOf('The office was polite.', text)
    for (const scenario of ['complaint', 'praise'] as WrittenScenario[]) {
      const answer =
        scenario === 'praise'
          ? decision({
              primary: [1],
              praiseRefs: [1, 2],
              secondary: [{ kind: 'praise', refs: [2], topic: null }],
            })
          : decision({
              case: 'complaint',
              primary: [2],
              problemRefs: [2],
              praiseRefs: [1],
              secondary: [{ kind: 'praise', refs: [1], topic: null }],
            })
      expect(run(answer, sentences, true)).toEqual({
        status: 'manual',
        reason: 'cue_conflict',
      })
    }
  })

  it('still verifies a serious answer on a pest sentence and locks it', () => {
    const sentences = sentencesOf(
      'He sprayed pesticide right where my toddler plays, though the roaches are gone.',
    )
    const serious = decision({
      case: 'serious',
      primary: [1],
      seriousRefs: [1],
      praiseRefs: [],
      problemRefs: [],
    })
    expect(run(serious, sentences, true)).toMatchObject({
      status: 'verified',
      case: 'serious',
    })
    expect(
      verifyReplyScenario({
        decision: serious,
        sentences,
        pestControl: true,
        override: 'praise',
      }),
    ).toEqual({ status: 'manual', reason: 'override_not_allowed' })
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
    ...over,
  })
    .filter((finding) => finding.severity === 'hard')
    .map((finding) => finding.code)
}

describe('the reply lint at a pest-control business', () => {
  const cleared = "We're glad our team cleared out the roaches in your kitchen."
  const kitchen =
    'He cleared out the roaches in our kitchen in one visit. The tech was friendly.'

  // Only one short shape may name the pest: we're glad + who did the work + the
  // work + the pest + a room in the home + how long it took, and nothing more,
  // and only a pest the review reports as the work.
  it.each<[string, string]>([
    [cleared, kitchen],
    [
      "Thank you for the kind words. We're glad the bed bugs are gone after two treatments.",
      'They got rid of the bed bugs in two treatments. Friendly and on time.',
    ],
    [
      "Thank you for the kind words about our tech. We're glad we got rid of the bed bugs in your attic in one visit.",
      'The tech got rid of the bed bugs in our attic in one visit.',
    ],
    ["We're so glad the roaches in your kitchen are gone.", kitchen],
    [
      "We're happy our technician cleared the mice from your garage so quickly.",
      'Our technician cleared the mice from the garage quickly.',
    ],
    [
      "We're glad the treatment took care of the fleas.",
      'The treatment took care of the fleas.',
    ],
  ])('accepts the praise shape "%s"', (body, reviewText) => {
    expect(hardCodes({ body, pestControl: true, reviewText })).toEqual([])
  })

  it('refuses the same reply anywhere else', () => {
    expect(hardCodes({ body: cleared, reviewText: kitchen })).toContain('damaging_words')
    expect(
      hardCodes({ body: cleared, reviewText: kitchen, pestControl: false }),
    ).toContain('damaging_words')
  })

  it.each<[WrittenScenario, number]>([
    ['complaint', 2],
    ['mixed', 3],
    ['praise_with_issue', 4],
    ['serious', 1],
    ['money', 1],
  ])('never names a pest in %s', (modelCase, rating) => {
    for (const body of [
      "We're sorry the roach treatment visit went the way you describe. We'd like to check what happened with the arrival time and the residue on your floors.",
      "We're glad our team cleared out the roaches, and we're sorry about the late arrival. We'd like to check what happened.",
    ]) {
      expect(
        hardCodes({ body, pestControl: true, modelCase, rating, reviewText: kitchen }),
      ).toContain('damaging_words')
    }
  })

  it.each([
    "We're glad the roaches are gone; the itchy rash you describe must have been rough.",
    "We're glad the bed bugs are gone. The bites on your daughter sound painful.",
    "We're glad the roaches are gone, and they never came from our treatment in the first place.",
    "We're glad our second visit finally cleared the roaches our first visit missed.",
    "We're glad the roaches survived only until our second treatment.",
    "We're glad the roaches were gone after our visit.",
    'Thanks for trusting us with the bed bug problem.',
    "We're glad the rat bait kept the mice away.",
    "We're glad the insecticide treatment cleared the roaches for you.",
    "We're glad we cleared the roaches the technician brought in.",
    "Thank you for the kind words about our friendly tech. We're glad we cleared the roaches that came back after our first treatment.",
    "We're glad we cleared the roaches our first technician overlooked.",
    "We're glad we cleared the roaches that slipped past our first visit.",
    "We're glad we cleared the bed bugs that came in on our equipment.",
    "We're glad we cleared the bed bugs that hitched a ride in on our van.",
    "We're glad we finally cleared the roaches after it took us three tries.",
    "Thank you for the kind words about our friendly tech. We're glad we cleared the rats, and the next treatment is on us.",
    "We're glad the bed bugs are gone, and our warranty covers any that return.",
    "We're glad we cleared the rats for good.",
    "We're glad we cleared the roaches from your filthy kitchen.",
    "We're glad the roaches are gone, and the pesticide on your dishes was a small price.",
    "We're glad we cleared the roaches your messy roommate attracted.",
    "We're glad we cleared the roaches, which were clearly coming from the neighbors.",
    "We're glad we treated the roaches that your landlord ignored for months.",
    "We're glad our spray cleared the roaches and is safe to use around food.",
    "We're glad our treatment cleared the roaches and is safe for your bassinet.",
    "We're glad the roaches are gone from the patients waiting room.",
    "We're glad the roaches are gone from your restaurant kitchen.",
    "We're glad we cleared the roaches from your restaurant before it reopened.",
    "Thank you for the kind words about our friendly tech. We're glad the rats are gone from your daycare.",
    "We're glad the bed bugs are gone and your blisters have healed.",
    "We're glad the roaches are gone and your fever has passed.",
  ])('keeps damaging words in praise: "%s"', (body) => {
    expect(hardCodes({ body, pestControl: true, reviewText: kitchen })).toContain(
      'damaging_words',
    )
  })

  it.each([
    'Gracias por sus palabras sobre nuestro técnico. Nos alegra que eliminamos las cucarachas; fue culpa nuestra que volvieran.',
    'Nos alegra que eliminamos las cucarachas que el primero pasó por alto.',
    'Nos alegra que eliminamos las cucarachas que sobrevivieron a nuestro primer tratamiento.',
    'Nos alegra que eliminamos las cucarachas de su guardería.',
    'Nos alegra que eliminamos las cucarachas que venían del vecino.',
    'Nos alegra que eliminamos las cucarachas de su cocina sucia.',
    'Благодарим за добрите думи за нашия техник. Радваме се, че премахнахме хлебарките, вината беше наша, че се върнаха.',
    'Радваме се, че премахнахме хлебарките, които първият пропусна.',
    'Радваме се, че премахнахме хлебарките от детската ви градина.',
    'Радваме се, че премахнахме хлебарките от мръсната ви кухня.',
    'Радваме се, че премахнахме хлебарките, които дойдоха от съседите.',
  ])('keeps damaging words in Spanish and Bulgarian praise: "%s"', (body) => {
    const language = /[а-я]/u.test(body) ? 'bg' : 'es'
    expect(
      hardCodes({ body, language, pestControl: true, reviewText: kitchen }),
    ).toContain('damaging_words')
  })

  it('keeps damaging words when the review names harm', () => {
    expect(
      hardCodes({
        body: cleared,
        pestControl: true,
        reviewText: 'He cleared out the roaches. My daughter woke up covered in bites.',
      }),
    ).toContain('damaging_words')
  })

  it('never masks avoidance, claims or commitments', () => {
    expect(
      hardCodes({
        body: cleared,
        pestControl: true,
        reviewText: kitchen,
        avoidTerms: ['roaches'],
      }),
    ).toContain('avoidance')
    expect(
      hardCodes({
        body: "We're glad our team cleared out the roaches, and it was our fault they came back.",
        pestControl: true,
        reviewText: kitchen,
      }),
    ).toContain('prohibited_content')
    expect(
      hardCodes({
        body: "We're glad our team cleared out the roaches, and we will refund the second visit.",
        pestControl: true,
        reviewText: kitchen,
      }),
    ).toContain('prohibited_content')
  })
})

describe('a pest-control business from its Google primary category', () => {
  it('matches the pest-control service categories by their display name', () => {
    for (const category of [
      'Pest control service',
      'Termite control service',
      'Bed bug control service',
      'Mosquito control service',
    ])
      expect(isPestControlCategory(category), category).toBe(true)
  })

  it('ignores case, compatibility forms and runs of whitespace', () => {
    for (const category of [
      'pest control service',
      'PEST CONTROL SERVICE',
      '  Pest   control\tservice ',
      'Ｐｅｓｔ control service',
    ])
      expect(isPestControlCategory(category), category).toBe(true)
  })

  it('keeps every other business, including lodging where bed bugs are a safety report', () => {
    for (const category of [
      null,
      '',
      '   ',
      'Hotel',
      'Motel',
      'Bed & breakfast',
      'Lawn care service',
      'Pest control',
      'Pest control services',
      'Pest control service and hotel',
      'Pest control​ service',
    ])
      expect(isPestControlCategory(category), String(category)).toBe(false)
  })

  it('fails closed on punctuation, other names and non-English listings', () => {
    // Exact English display names only: anything else keeps a pest a safety report.
    expect(isPestControlCategory('Termite control service')).toBe(true)
    for (const category of [
      'Pest control service.',
      'Pest control service!',
      'Termite control service,',
      'Exterminator',
      'Servicio de control de plagas',
      'Servicio de control de termitas',
      'Услуга за борба с вредители',
    ])
      expect(isPestControlCategory(category), category).toBe(false)
  })
})
