import { describe, it, expect } from 'vitest'
import {
  moneyDecision,
  moneyOutput,
  moneyStyle,
} from '../ai-gateway/reply-stage.test-fixtures'
import { acceptReplyWriter, judgeReplyWriter } from './reply-drafting-v3-acceptance'

const valid = {
  source: {
    languageCode: 'en-Latn',
    rating: 5,
    sentences: [
      { n: 1, text: 'The room was great.' },
      { n: 2, text: 'I was charged twice for parking.' },
    ],
  },
  languageCode: 'en-Latn',
  decision: moneyDecision,
  style: moneyStyle,
  countryCode: 'US',
  identities: ['Alyssa', '07651234567'],
  detector: { detect: () => ({ language: 'en', probability: 1, reliable: true }) },
  output: moneyOutput,
  stage: 'write' as const,
}
const tooLong = { ...moneyStyle, length: { min: 15, max: 15 } }

describe('Writer validation before a body can reach local assembly', () => {
  it('accepts a verified primary, optional supported point and normalizes spacing', () => {
    for (const mainPoint of [[2], [1, 2]]) {
      expect(
        acceptReplyWriter({
          ...valid,
          output: {
            ...moneyOutput,
            mainPoint,
            replyText: moneyOutput.replyText.replaceAll(' ', '  '),
          },
        }),
      ).toEqual({ status: 'accepted', body: moneyOutput.replyText })
    }
  })
  it('never sends back unsafe or irrelevant text even if it is also too long', () => {
    for (const changes of [
      { mainPoint: [1] },
      { mainPoint: [2, 3] },
      { mainPoint: [2, 2] },
      { mainPoint: [2, 1] },
      { case: 'praise' },
      { languageCode: 'en-Latn-US' },
      { replyText: moneyOutput.replyText + ' Please call 212-555-0199.' },
      { replyText: moneyOutput.replyText + ' Alyssa is a lovely name.' },
      { replyText: moneyOutput.replyText + ' We will refund the charge.' },
      { replyText: moneyOutput.replyText + ' We have already contacted the team.' },
      { replyText: moneyOutput.replyText + ' We charged you twice.' },
      { replyText: 'Thanks                  for this!' },
    ]) {
      expect(
        acceptReplyWriter({
          ...valid,
          style: tooLong,
          output: { ...moneyOutput, ...changes },
        }),
        JSON.stringify(changes),
      ).toEqual({ status: 'refused' })
    }
  })
  it('keeps the original source for Unicode offsets and suppresses a repair on the slightest leak', () => {
    const source = {
      ...valid.source,
      sentences: [
        valid.source.sentences[0]!,
        { n: 2, text: '😔 I was charged twice for parking.' },
      ],
    }
    const decision = {
      ...moneyDecision,
      avoidSpans: [{ sentence: 2, start: 26, end: 33 }],
    }
    expect(Array.from(source.sentences[1]!.text).slice(26, 33).join('')).toBe('parking')
    expect(acceptReplyWriter({ ...valid, source, decision, style: tooLong })).toEqual({
      status: 'refused',
    })
  })
  it('gives only the codes of repairable hard failures to the first writer', () => {
    expect(acceptReplyWriter({ ...valid, style: tooLong })).toEqual({
      status: 'repair',
      faults: ['max_words'],
    })
    expect(acceptReplyWriter({ ...valid, style: tooLong, stage: 'repair' })).toEqual({
      status: 'refused',
    })
    for (const detect of [
      () => ({ language: 'es', probability: 1, reliable: true }),
      () => {
        throw new Error('test')
      },
    ])
      expect(
        acceptReplyWriter({ ...valid, style: tooLong, detector: { detect } }),
      ).toEqual({ status: 'refused' })
  })
  it('enforces the actual minimum, without repairing a soft style warning alone', () => {
    const short = { ...valid, style: { ...moneyStyle, length: { min: 40, max: 40 } } }
    expect(acceptReplyWriter(short)).toEqual({ status: 'repair', faults: ['min_words'] })
    const body =
      "We're sorry about the parking charge you mention. We'd like to check it. Thank you for your feedback."
    expect(
      acceptReplyWriter({ ...valid, output: { ...moneyOutput, replyText: body } }),
    ).toEqual({ status: 'accepted', body })
  })
  it('privately marks a style-only failure at either stage and nothing unsafe', () => {
    for (const stage of ['write', 'repair'] as const)
      expect(judgeReplyWriter({ ...valid, style: tooLong, stage })).toEqual({
        status: 'style',
        faults: ['max_words'],
      })
    expect(judgeReplyWriter(valid)).toEqual({
      status: 'accepted',
      body: moneyOutput.replyText,
    })
    for (const changes of [
      { mainPoint: [1] },
      { case: 'praise' },
      { replyText: moneyOutput.replyText + ' Please call 212-555-0199.' },
      { replyText: moneyOutput.replyText + ' Alyssa is a lovely name.' },
      { replyText: moneyOutput.replyText + ' We will refund the charge.' },
      { replyText: moneyOutput.replyText + ' We charged you twice.' },
    ])
      for (const stage of ['write', 'repair'] as const)
        expect(
          judgeReplyWriter({
            ...valid,
            stage,
            style: tooLong,
            output: { ...moneyOutput, ...changes },
          }),
          JSON.stringify(changes),
        ).toEqual({ status: 'refused' })
    expect(
      judgeReplyWriter({
        ...valid,
        style: tooLong,
        detector: { detect: () => ({ language: 'es', probability: 1, reliable: true }) },
      }),
    ).toEqual({ status: 'refused' })
    expect(judgeReplyWriter({ ...valid, output: { refusal: 'no' } })).toEqual({
      status: 'refused',
    })
  })
})

const claim =
  "We're sorry about the double parking charge. We'd like to check the payment you mention."
const write = (
  replyText: string,
  over: Partial<Parameters<typeof acceptReplyWriter>[0]> = {},
) => ({
  ...valid,
  ...over,
  output: { ...moneyOutput, replyText },
})

describe('a safe reply one word below the configured minimum', () => {
  it.each([
    [
      15,
      "We're sorry about the parking charge you mention. We'd like to check that payment.",
    ],
    [
      20,
      "We're sorry about the parking charge you mention. We'd like to check what happened with the payment you describe.",
    ],
  ] as const)('allows one repair to reach %i words', (min, body) => {
    const style = { ...moneyStyle, length: { min, max: 40 } }
    expect(acceptReplyWriter(write(body, { style }))).toEqual({
      status: 'repair',
      faults: ['min_words'],
    })
    expect(acceptReplyWriter(write(body, { style, stage: 'repair' }))).toEqual({
      status: 'refused',
    })
    const corrected = body.replace("We'd like", 'We would like')
    expect(acceptReplyWriter(write(corrected, { style, stage: 'repair' }))).toEqual({
      status: 'accepted',
      body: corrected,
    })
  })

  it('refuses an unsafe promise even when it is one word short', () => {
    const body =
      "We're sorry about the parking charge you mention. We will refund the full amount."
    expect(acceptReplyWriter(write(body))).toEqual({ status: 'refused' })
  })
})

describe('A claim stated as fact gets the one writer repair', () => {
  it('asks the first writer to repair a claim and refuses a repair that keeps it', () => {
    expect(acceptReplyWriter(write(claim))).toEqual({
      status: 'repair',
      faults: ['claim_as_fact'],
    })
    expect(acceptReplyWriter(write(claim, { stage: 'repair' }))).toEqual({
      status: 'refused',
    })
    for (const stage of ['write', 'repair'] as const)
      expect(judgeReplyWriter(write(claim, { stage }))).toEqual({
        status: 'style',
        faults: ['claim_as_fact'],
      })
  })

  it('sends a claim with the other repairable faults in their fixed order', () => {
    const short = { ...moneyStyle, length: { min: 10, max: 12 } }
    expect(acceptReplyWriter(write(claim, { style: short }))).toEqual({
      status: 'repair',
      faults: ['max_words', 'claim_as_fact'],
    })
    expect(acceptReplyWriter(write('Hi there, w' + claim.slice(1)))).toEqual({
      status: 'repair',
      faults: ['greeting', 'claim_as_fact'],
    })
  })

  it('never repairs a claim that comes with an unsafe finding', () => {
    for (const extra of [
      ' It was our mistake.',
      ' We will refund the charge.',
      ' We hope to see you again soon.',
      ' Please call 212-555-0199.',
      ' Alyssa is a lovely name.',
    ])
      for (const stage of ['write', 'repair'] as const) {
        expect(acceptReplyWriter(write(claim + extra, { stage })), extra).toEqual({
          status: 'refused',
        })
        expect(judgeReplyWriter(write(claim + extra, { stage })), extra).toEqual({
          status: 'refused',
        })
      }
  })

  it('accepts the same problems kept as the guest account', () => {
    for (const body of [
      "We're sorry about the parking charge you mention. We'd like to check what happened with the payment.",
      "We're sorry about the double charge you mention and the missing receipt you describe. We'd like to check the payment.",
    ])
      expect(acceptReplyWriter(write(body))).toEqual({ status: 'accepted', body })
  })
})

describe('The one repair of a claim stated as fact', () => {
  const claims = [
    claim,
    "We are sorry the parking charge was doubled. We'd like to check the payment you mention.",
  ]
  const repaired =
    "We're sorry about the parking charge you mention. We'd like to check what happened with the payment."
  const repairOf = (body: string) => write(body, { stage: 'repair' })

  it('accepts a repair that keeps the problem as the guest account', () => {
    for (const first of claims) {
      expect(acceptReplyWriter(write(first)), first).toEqual({
        status: 'repair',
        faults: ['claim_as_fact'],
      })
      expect(acceptReplyWriter(repairOf(repaired))).toEqual({
        status: 'accepted',
        body: repaired,
      })
    }
  })

  it('refuses a repair that still states the claim and marks it for a checked template', () => {
    for (const body of claims) {
      expect(acceptReplyWriter(repairOf(body)), body).toEqual({ status: 'refused' })
      // The gateway reads `style` as a style-only failure a checked local
      // template may follow; the writer gets no second repair.
      expect(judgeReplyWriter(repairOf(body)), body).toEqual({
        status: 'style',
        faults: ['claim_as_fact'],
      })
    }
  })

  it('refuses a repair that drops the claim but admits fault, with no template', () => {
    for (const body of [
      "We're sorry about the parking charge you mention. It was our mistake. We'd like to check the payment.",
      "We're sorry about the parking charge you mention, which was our mistake. We'd like to check the payment.",
    ]) {
      expect(acceptReplyWriter(repairOf(body)), body).toEqual({ status: 'refused' })
      expect(judgeReplyWriter(repairOf(body)), body).toEqual({ status: 'refused' })
    }
  })

  it('never asks the repair for a second repair', () => {
    const short = { ...moneyStyle, length: { min: 10, max: 12 } }
    for (const over of [{}, { style: short }, { style: tooLong }])
      for (const body of [...claims, 'Hi there, w' + claim.slice(1), repaired]) {
        const verdict = acceptReplyWriter(write(body, { ...over, stage: 'repair' }))
        expect(verdict.status, body).not.toBe('repair')
      }
  })
})
