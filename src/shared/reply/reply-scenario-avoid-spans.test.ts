import { describe, expect, it } from 'vitest'
import { verifyReplyScenario } from './reply-scenario'

type Sentence = { n: number; text: string }
type Result = ReturnType<typeof verifyReplyScenario>

const sentencesOf = (...texts: readonly string[]): Sentence[] =>
  texts.map((text, index) => ({ n: index + 1, text }))
const span = (sentence: number, start: number, end: number) => ({ sentence, start, end })

// "We found bed bugs in the bed." has 29 characters: "bed bugs" is 9 to 17.
const bugs = sentencesOf('Lovely staff.', 'We found bed bugs in the bed.')
const serious = (avoidSpans: unknown[], sentences: readonly Sentence[] = bugs): Result =>
  verifyReplyScenario({
    sentences,
    decision: {
      case: 'serious',
      primary: [2],
      primaryTopic: null,
      secondary: [{ kind: 'praise', topic: null, refs: [1] }],
      pointCoverage: 'complete',
      seriousRefs: [2],
      disputeRefs: [],
      problemRefs: [],
      praiseRefs: [1],
      uncertainty: 'clear',
      avoidSpans,
    },
  })
const expectVerified = (result: Result) =>
  expect(result).toMatchObject({ status: 'verified', case: 'serious' })
const expectManual = (result: Result) =>
  expect(result).toEqual({ status: 'manual', reason: 'invalid_avoid_span' })

// Paid runs 1 to 4 held 25 reviews back for spans one character off.
describe('avoided spans a classifier miscounted (verifier v1.5)', () => {
  // Classifiers often miscount by one: " bed bug" or "ed bugs " for "bed bugs".
  it.each<[string, ReturnType<typeof span>, Sentence[]]>([
    ['one too early', span(2, 8, 16), bugs],
    ['one too late', span(2, 10, 18), bugs],
    ['a trailing space', span(2, 9, 18), bugs],
    ['a leading space', span(2, 8, 17), bugs],
    ['a cut last letter', span(2, 9, 16), bugs],
    [
      'a cut first letter before a full stop',
      span(2, 10, 18),
      sentencesOf('Hi.', 'We found bed bugs.'),
    ],
  ])('moves a span with %s onto the whole words it meant', (_label, near, sentences) => {
    const result = serious([near], sentences)
    expectVerified(result)
    if (result.status === 'verified')
      expect(result.decision.avoidSpans).toEqual([span(2, 9, 17)])
  })

  it('completes a last word the span stops inside', () => {
    const sentences = sentencesOf('Hi.', 'We found cockroaches.')
    const result = serious([span(2, 9, 14)], sentences)
    if (result.status !== 'verified') throw new Error(result.reason)
    expect(result.decision.avoidSpans).toEqual([span(2, 9, 20)])
  })

  it('keeps an exact span, even one ending on a full stop, and moves only the one that missed', () => {
    const result = serious([span(2, 21, 29), span(2, 8, 16)])
    if (result.status !== 'verified') throw new Error(result.reason)
    expect(result.decision.avoidSpans).toEqual([span(2, 21, 29), span(2, 9, 17)])
  })

  // A span that cuts into the start of a word names nothing a reply could
  // avoid: "d bed bu" was accepted before version 1.4. A space on both sides
  // is as often a longer shift that lands on spaces (" old rolled his " for
  // "rolled his ankle") as a slip of one, so its words cannot be trusted.
  it.each<[string, ReturnType<typeof span>[], Sentence[]]>([
    ['a cut word two characters off', [span(2, 7, 15)], bugs],
    [
      'a word cut deeper than one letter',
      [span(2, 11, 16)],
      sentencesOf('Hi.', 'We found cockroaches.'),
    ],
    [
      'a repair that would leave one letter',
      [span(2, 8, 10)],
      sentencesOf('Hi.', 'We found a bed bug.'),
    ],
    [
      'two repairs that both fit',
      [span(2, 1, 4)],
      sentencesOf('Hi.', 'x y z w bed bugs.'),
    ],
    [
      'a repair onto a redaction marker',
      [span(2, 2, 9)],
      sentencesOf('Hi.', '[PERSON] bed bugs.'),
    ],
    ['a repair onto another span', [span(2, 9, 17), span(2, 10, 18)], bugs],
    ['a space on both sides', [span(2, 8, 18)], bugs],
    [
      'a longer shift that lands on spaces',
      [span(2, 10, 26)],
      sentencesOf('Hi.', 'My 12 year old rolled his ankle.'),
    ],
    [
      'an end one past the sentence',
      [span(2, 10, 18)],
      sentencesOf('Hi.', 'We found bed bugs'),
    ],
  ])('still refuses %s', (_label, spans, sentences) => {
    expectManual(serious(spans, sentences))
  })
})
