import { describe, expect, it } from 'vitest'
import {
  REPLY_SCENARIO_PROMPT,
  buildReplyScenarioPayload,
  buildReplyClassifierPayload,
  checkedReplyDecision,
} from './reply-scenario-request'
import { REPLY_DRAFTING_V3 } from '../domain/reply-drafting-v3'
import {
  buildReplyWriterPayload,
  replyWriterDeveloperMessage,
} from './reply-drafting-v3-request'
import { replyDraftingV3OutputSchema } from './reply-drafting-v3'
import {
  WRITTEN_SCENARIOS,
  verifyReplyScenario,
  type WrittenScenario,
} from './reply-scenario'
import { incompatibleOrder, scenarioOptions } from '../reply-library/scenario-settings'

function promptsFor(scenario: WrittenScenario) {
  const { openings, orders } = scenarioOptions(scenario)
  const languages = [
    ['en-Latn', 'US'],
    ['bg-Cyrl', 'BG'],
    ['es-Latn', 'MX'],
  ] as const
  return openings.flatMap((opening) =>
    (orders.length ? orders : [null])
      .filter((order) => !incompatibleOrder(opening, order))
      .flatMap((order) => {
        const style = { opening, order, variety: true }
        return languages.flatMap(([tag, region]) =>
          [0, 1, 2].map((variation) => {
            const prompt = replyWriterDeveloperMessage(scenario, tag, style, variation)
            expect(prompt.split('\nBody: ')).toHaveLength(2)
            expect(prompt.split('\nGuest: ')).toHaveLength(2)
            expect(
              replyWriterDeveloperMessage(scenario, tag + '-' + region, style, variation),
            ).toBe(prompt)
            return prompt
          }),
        )
      }),
  )
}

const source = {
  rating: 5,
  languageCode: 'en-Latn-US',
  sentences: [
    { n: 1, text: 'The view was great.' },
    { n: 2, text: '[PERSON]' },
    { n: 3, text: 'I was charged twice for parking.' },
  ],
}
const money = {
  case: 'money',
  primary: [3],
  primaryTopic: 'parking',
  secondary: [{ kind: 'praise', refs: [1], topic: null }],
  pointCoverage: 'complete',
  seriousRefs: [],
  disputeRefs: [3],
  problemRefs: [],
  praiseRefs: [1],
  uncertainty: 'clear',
  avoidSpans: [{ sentence: 3, start: 6, end: 19 }],
}
const style = {
  register: 'formal',
  opening: 'regret',
  detail: 'specific',
  order: 'issue_first',
  length: { min: 15, max: 40 },
  variety: true,
} as const
const input = { source, style, languageCode: 'es-Latn-MX', variation: 2, decision: money }

describe('A classifier sees one source. A writer sees only checked points and one style.', () => {
  it('provides local, sentence-relative Unicode word bounds only to classification', () => {
    const guest = {
      ...source,
      sentences: [
        { n: 1, text: '🙂 [PERSON] x́ rash!' },
        { n: 2, text: '𐐀a abscess.' },
        { n: 3, text: '[IDENTIFIER]' },
      ],
    }
    const before = structuredClone(guest)
    const outbound = buildReplyClassifierPayload(guest)
    expect(outbound.sentences).toEqual([
      {
        ...guest.sentences[0],
        wordBounds: [
          [11, 13],
          [14, 18],
        ],
      },
      {
        ...guest.sentences[1],
        wordBounds: [
          [0, 2],
          [3, 10],
        ],
      },
      guest.sentences[2],
    ])
    expect(guest).toEqual(before)
    expect(() => buildReplyScenarioPayload(outbound)).toThrow('Invalid reply source')
    expect(() => buildReplyClassifierPayload(outbound)).toThrow('Invalid reply source')
    expect(JSON.stringify(buildReplyWriterPayload(input))).not.toContain('wordBounds')
  })
  it('drops the entire index before dropping or truncating any guest text', () => {
    const large = {
      ...source,
      sentences: [source.sentences[0]!, { n: 2, text: 'hi '.repeat(5_000) }],
    }
    expect(buildReplyClassifierPayload(large)).toEqual(large)
  })
  it('shows how to use bounds without changing the answer contract', () => {
    expect(REPLY_SCENARIO_PROMPT).toContain('wordBounds')
    expect(REPLY_SCENARIO_PROMPT).toContain('never return the words')
    expect(
      checkedReplyDecision(source, {
        ...money,
        avoidSpans: [{ sentence: 3, start: 6, end: 19, text: 'charged twice' }],
      }),
    ).toBeNull()
  })
  it('uses the original numbering even when an entire sentence has been masked', () => {
    expect(buildReplyScenarioPayload(source)).toEqual(source)
    expect(checkedReplyDecision(source, money)?.topic).toBe('parking')
    expect(
      checkedReplyDecision(source, { ...money, primary: [2], disputeRefs: [2] }),
    ).toBeNull()
  })
  it.each([
    'There are two breakfast charges for one order.',
    'I still see a duplicate valet charge on my bill.',
    'The fire exit was chained shut.',
  ])('withholds five-star praise if the model overlooks "%s"', (text) => {
    const guest = { ...source, sentences: [source.sentences[0]!, { n: 2, text }] }
    const praise = {
      ...money,
      case: 'praise',
      primary: [1],
      primaryTopic: null,
      secondary: [],
      disputeRefs: [],
      avoidSpans: [],
    }
    expect(checkedReplyDecision(guest, praise)).toBeNull()
  })
  it.each([
    { ...source, rating: 0 },
    { ...source, languageCode: 'fr-Latn' },
    { ...source, languageCode: 'en' },
    { ...source, sentences: [] },
    { ...source, sentences: [{ n: 2, text: 'Great.' }] },
    { ...source, sentences: [{ n: 1, text: '[CONTACT].' }] },
    { ...source, sentences: [{ n: 1, text: 'x'.repeat(16_385) }] },
    { ...source, staff: 'private' },
    { ...source, sentences: [{ n: 1, text: 'A guest report.', notes: 'private' }] },
  ])('refuses invalid sources and unapproved fields (#%#)', (bad) => {
    expect(() => buildReplyScenarioPayload(bad)).toThrow('Invalid reply source')
  })
  it('withholds flag lists, offsets and private data even for a repair', () => {
    const payload = buildReplyWriterPayload(input)
    expect(payload).toEqual({
      ...source,
      targetLanguage: input.languageCode,
      decision: {
        case: 'money',
        primary: [3],
        primaryTopic: 'parking',
        secondary: money.secondary,
        pointCoverage: 'complete',
      },
      style,
      variation: 2,
    })
    expect(buildReplyWriterPayload({ ...input, faults: ['max_words'] })).toEqual({
      ...payload,
      faults: ['max_words'],
    })
    // Health privacy mode reaches the writer only when it is on.
    expect(buildReplyWriterPayload({ ...input, privacy: true })).toEqual({
      ...payload,
      privacy: true,
    })
    expect(() => buildReplyWriterPayload({ ...input, privacy: false })).toThrow(TypeError)
    for (const extra of [
      { faults: ['private_data'] },
      { faults: ['max_words', 'max_words'] },
      { rejection: 'bad text' },
      { style: { ...style, signer: 'Name' } },
    ]) {
      expect(() => buildReplyWriterPayload({ ...input, ...extra })).toThrow(TypeError)
    }
  })
  it('verifies evidence at the writer boundary and rejects unsafe style changes', () => {
    const fixed = { ...style, variety: false }
    expect(
      buildReplyWriterPayload({ ...input, style: fixed, variation: 0 }),
    ).toMatchObject({ style: fixed, variation: 0 })
    for (const bad of [
      { style: fixed },
      { decision: { ...money, case: 'praise' } },
      { override: 'complaint' },
      { decision: { ...money, uncertainty: 'sensitive_ambiguity' } },
      { languageCode: 'de-Latn' },
      { style: { ...style, opening: 'thanks' } },
      { style: { ...style, length: { min: 15, max: 41 } } },
    ]) {
      expect(() => buildReplyWriterPayload({ ...input, ...bad })).toThrow(TypeError)
    }
  })
  it('keeps only an independently supported topic and retains an approved override', () => {
    const guest = {
      ...source,
      sentences: [
        { n: 1, text: 'Pleasant stay.' },
        { n: 2, text: 'A bit loud.' },
      ],
    }
    const decision = {
      ...money,
      case: 'mixed',
      primary: [2],
      problemRefs: [2],
      disputeRefs: [],
      avoidSpans: [],
    }
    const payload = buildReplyWriterPayload({
      ...input,
      source: guest,
      decision,
      override: 'praise_with_issue',
    })
    expect(payload.decision).toMatchObject({
      case: 'praise_with_issue',
      primaryTopic: null,
    })
  })
  it('uses exactly one example in the requested opening and order for every language', () => {
    const prompts = WRITTEN_SCENARIOS.flatMap(promptsFor)
    expect(new Set(prompts).size).toBe(57 * 3)
    expect(() => replyWriterDeveloperMessage('money', 'de-Latn', style)).toThrow(
      TypeError,
    )
    expect(scenarioOptions('money').openings).toContain(style.opening)
  })
  it('keeps the problem first in the default mixed example and the compliment first when requested', () => {
    for (const [tag, issue, praise] of [
      ['en-Latn', /wait|late|delay|start/i, /paint/i],
      ['es-Latn', /retras|tarde|espera|demora/iu, /pint|acuarela/iu],
      ['bg-Cyrl', /закъсн|забав|чака|късно/iu, /рисув|акварел/iu],
    ] as const) {
      for (const order of ['issue_first', 'praise_first'] as const) {
        const prompt = replyWriterDeveloperMessage('mixed', tag, {
          opening: 'acknowledgement',
          order,
        })
        const body = prompt.split('\nBody: ')[1]!
        const [lead, second] = order === 'issue_first' ? [issue, praise] : [praise, issue]
        expect(body).toMatch(lead)
        expect(body.search(lead)).toBeLessThan(body.search(second))
      }
    }
  })
  it('never falls back to another opening, order or language', () => {
    for (const choice of [
      { opening: 'regret', order: 'praise_first' },
      { opening: 'thanks', order: 'issue_first' },
      { opening: 'acknowledgement', order: null },
    ] as const)
      expect(() => replyWriterDeveloperMessage('mixed', 'en-Latn', choice)).toThrow(
        TypeError,
      )
  })
  it('uses the reserved example on a repair and refuses an unselected variation', () => {
    const consistent = { ...style, variety: false }
    const example = (variation: number) =>
      replyWriterDeveloperMessage('money', 'en-Latn-US', style, variation)
    expect(replyWriterDeveloperMessage('money', 'en-Latn', consistent)).toBe(example(0))
    expect(() => replyWriterDeveloperMessage('money', 'en-Latn', consistent, 1)).toThrow(
      TypeError,
    )
    for (const n of [-1, 0.5, 3]) expect(() => example(n)).toThrow(TypeError)
    const write = buildReplyWriterPayload(input)
    const repair = buildReplyWriterPayload({ ...input, faults: ['max_words'] })
    expect(repair.variation).toBe(write.variation)
  })
  it('requires exactly one body, a language and up to two ascending references', () => {
    const answer = {
      languageCode: 'en-Latn',
      replyText: 'We would like to check the parking charge you mentioned.',
      mainPoint: [1, 3],
    }
    expect(replyDraftingV3OutputSchema.safeParse(answer).success).toBe(true)
    for (const bad of [
      { case: 'money' },
      { avoidTerms: [] },
      { replyText: 'Only a phrase' },
      { mainPoint: [] },
      { mainPoint: [2, 1] },
      { mainPoint: [1, 1] },
      { mainPoint: [10001] },
    ]) {
      expect(replyDraftingV3OutputSchema.safeParse({ ...answer, ...bad }).success).toBe(
        false,
      )
    }
  })
})

// Paid run 2026-12-17: 24 of 25 inconsistent answers claimed complete coverage
// yet left flagged sentences uncited, often the last one. Each fitted four points.
describe('classifier prompt v1.2', () => {
  it.each([
    'For unclear cite the unclear words and flag no praise or problem.',
    'Before you mark complete, go through each flag list number by number and find it in the primary or in a secondary point of its kind.',
    'Add secondary points until no flagged sentence is left out. One point may cite any two flagged sentences of its kind, with a null topic if they differ.',
    'The same sentence may need separate citations for praise and a problem.',
  ])('contains the instruction: %s', (sentence) => {
    expect(REPLY_SCENARIO_PROMPT).toContain(sentence)
  })

  it('keeps flagging every supporting sentence', () => {
    expect(REPLY_SCENARIO_PROMPT).toContain(
      'Flag every supporting sentence across the whole review',
    )
  })

  it('bumps the classifier prompt version', () => {
    expect(REPLY_DRAFTING_V3.classifier.prompt).toBe('reply-scenario-prompt-v1.4')
  })
})

// Fifth batch: a happy 5-star review about a state notice and a "mild panic
// attack" the guest came in with was answered as a serious concern (NC-11).
describe('classifier prompt v1.3', () => {
  it('treats a problem the guest arrived with, resolved here, as praise', () => {
    expect(REPLY_SCENARIO_PROMPT).toContain(
      'A problem the guest arrived with, such as a tax notice, an old injury or their own anxiety, that this business helped resolve is not a concern about this business. In an otherwise happy review it is praise.',
    )
  })

  it('keeps every serious kind and its rank over a disputed payment', () => {
    expect(REPLY_SCENARIO_PROMPT).toContain(
      'serious — a safety, health, discrimination, harassment, theft or legal concern. It outranks even a disputed payment.',
    )
  })
})

// The check stays as it is: complete coverage must cite every flag. The prompt
// now shows the classifier how; the paid-run shape is still held back.
describe('complete coverage cites every flag', () => {
  const sentences = [
    'We came for a trim.',
    'The groomer was gentle.',
    'Our dog came out calm.',
    'The bandana was a cute touch.',
    'Booking online was easy.',
    'We will be back.',
  ].map((text, index) => ({ n: index + 1, text }))
  const decision = (secondary: readonly unknown[]) => ({
    case: 'praise',
    primary: [3, 4],
    primaryTopic: null,
    secondary,
    pointCoverage: 'complete',
    seriousRefs: [],
    disputeRefs: [],
    problemRefs: [],
    praiseRefs: [2, 3, 4, 5, 6],
    uncertainty: 'clear',
    avoidSpans: [],
  })
  const praise = (refs: number[]) => ({ kind: 'praise', topic: null, refs })

  it('holds back a complete map that leaves flagged sentences uncited', () => {
    expect(verifyReplyScenario({ decision: decision([]), sentences })).toMatchObject({
      status: 'manual',
      reason: 'inconsistent_decision',
    })
  })

  it('verifies the same review once secondary points cite the rest', () => {
    const cited = decision([praise([2]), praise([5, 6])])
    expect(verifyReplyScenario({ decision: cited, sentences })).toMatchObject({
      status: 'verified',
      case: 'praise',
    })
  })
})
