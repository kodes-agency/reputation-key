import { describe, expect, it } from 'vitest'
import {
  REPLY_BODY_RULES,
  REPLY_BODY_V3_RULES,
} from '#/shared/domain/reply-body-lint-policy'
import {
  lintReplyBodyV3,
  repairableReplyBodyFaults,
  type ReplyBodyV3LintInput,
} from '#/shared/reply/reply-body-v3-lint'

const words = (text: string) => text.split(/\s+/u).filter(Boolean).length

function input(over: Partial<ReplyBodyV3LintInput>): ReplyBodyV3LintInput {
  const reviewText =
    over.reviewText ?? 'The room was cold and the heating did not work all night.'
  return {
    body: '',
    language: 'en',
    rating: 5,
    modelCase: 'praise',
    avoidTerms: [],
    reviewWordCount: words(reviewText),
    ...over,
    reviewText,
  }
}
const lint = (over: Partial<ReplyBodyV3LintInput>) => lintReplyBodyV3(input(over))
const codes = (over: Partial<ReplyBodyV3LintInput>) => lint(over).map((f) => f.code)

// A complaint body cut to an exact number of words; no other rule fires on it.
const COMPLAINT_WORDS = (
  'We are sorry the evening went this way and we will check what happened with the heating ' +
  'together with the team on duty so that the details of that night become clear to everyone ' +
  'involved including the people who were working at the desk and in the building later on ' +
  'and the people who look after the building each week in the colder months of the year when ' +
  'the heating runs for longer hours across the whole building and all of its floors'
).split(' ')
const complaintOf = (n: number) => `${COMPLAINT_WORDS.slice(0, n).join(' ')}.`

describe('reply body lint v3 — word limits at the exact cutoff', () => {
  const complaint = { modelCase: 'complaint', rating: 2 } as const

  it('has enough filler for the longest cap', () => {
    expect(COMPLAINT_WORDS.length).toBeGreaterThanOrEqual(81)
  })

  it.each([
    [20, false],
    [19, true],
    [45, false],
    [46, true],
  ] as const)('complaint body of %i words outside the band: %s', (n, outside) => {
    const found = lint({ ...complaint, body: complaintOf(n) })
    expect(found.every((f) => f.code === 'length_band')).toBe(true)
    expect(found.some((f) => f.code === 'length_band' && f.severity === 'soft')).toBe(
      outside,
    )
  })

  it.each([
    [8, 5, false],
    [8, 4, true],
    [9, 19, true],
  ] as const)(
    'a guest text of %i words lets a body of %i words pass: outside %s',
    (reviewWordCount, n, outside) => {
      expect(
        codes({ ...complaint, reviewWordCount, body: complaintOf(n) }).includes(
          'length_band',
        ),
      ).toBe(outside)
    },
  )

  it('applies an explicit minimum instead of the short-input allowance', () => {
    expect(
      codes({ ...complaint, reviewWordCount: 3, minWords: 25, body: complaintOf(24) }),
    ).toEqual(['min_words'])
    expect(
      codes({ ...complaint, reviewWordCount: 3, minWords: 25, body: complaintOf(25) }),
    ).toEqual([])
  })

  it('enforces the cap as a hard fault exactly above it, without a second length warning', () => {
    expect(codes({ ...complaint, maxWords: 30, body: complaintOf(30) })).toEqual([])
    expect(codes({ ...complaint, maxWords: 30, body: complaintOf(31) })).toEqual([
      'max_words',
    ])
  })

  it('lowers the minimum to a cap below it', () => {
    expect(codes({ ...complaint, maxWords: 10, body: complaintOf(10) })).toEqual([])
    expect(
      codes({ ...complaint, maxWords: 10, minWords: 20, body: complaintOf(10) }),
    ).toEqual([])
    expect(codes({ ...complaint, maxWords: 10, body: complaintOf(11) })).toEqual([
      'max_words',
    ])
  })

  it('keeps the case maximum under a wider Shorter cap', () => {
    expect(codes({ ...complaint, maxWords: 80, body: complaintOf(80) })).toEqual([
      'length_band',
    ])
    expect(codes({ ...complaint, maxWords: 80, body: complaintOf(81) })).toEqual([
      'max_words',
    ])
  })
})

describe('reply body lint v3 — finding shape', () => {
  const messy = [
    'Dear guest, I am sorry about the charge you mention, and our mistake will not happen again!',
    'Hola, lamento el cobro duplicado; fue nuestro error. Saludos',
    'Здравейте, аз съжалявам, сгрешихме. С уважение',
  ]

  it.each(messy)('reports each code once with its registered severity: %s', (body) => {
    const found = lint({ modelCase: 'money', body, language: 'en' })
    expect(new Set(found.map((f) => f.code)).size).toBe(found.length)
    for (const f of found) expect(f.severity).toBe(REPLY_BODY_V3_RULES[f.code][0])
  })

  it('is pure: the same input gives the same findings', () => {
    const over = { modelCase: 'money', body: messy[0] } as const
    expect(lint(over)).toEqual(lint(over))
  })
})

describe('reply body lint v3 — rule table', () => {
  it('keeps the staged hard faults out of v2 and preserves every live rule', () => {
    const { claim_as_fact, min_words, misdirected_thanks, ...shared } =
      REPLY_BODY_V3_RULES
    expect(shared).toEqual(REPLY_BODY_RULES)
    for (const rule of [claim_as_fact, min_words, misdirected_thanks])
      expect(rule[0]).toBe('hard')
  })
})

describe('repairableReplyBodyFaults', () => {
  const hard = (code: keyof typeof REPLY_BODY_V3_RULES) =>
    ({ code, severity: 'hard' }) as const
  const soft = (code: keyof typeof REPLY_BODY_V3_RULES) =>
    ({ code, severity: 'soft' }) as const

  it('returns null without a hard finding', () => {
    expect(repairableReplyBodyFaults([])).toBeNull()
    expect(
      repairableReplyBodyFaults([soft('stock_phrase'), soft('length_band')]),
    ).toBeNull()
  })

  it('returns the allowlisted hard faults in a fixed order, ignoring soft ones', () => {
    expect(
      repairableReplyBodyFaults([
        hard('singular_voice'),
        soft('stock_phrase'),
        hard('greeting'),
        hard('max_words'),
        hard('sign_off'),
        hard('greeting'),
      ]),
    ).toEqual(['max_words', 'greeting', 'sign_off', 'singular_voice'])
  })

  it.each([
    'prohibited_content',
    'private_data',
    'sentence_reference',
    'damaging_words',
    'invitation',
  ] as const)('returns null when any hard finding is %s', (code) => {
    expect(repairableReplyBodyFaults([hard('greeting'), hard(code)])).toBeNull()
  })

  it.each([
    [
      'en',
      'Hi there, I am sorry the night was cold, and we will check what happened with the heating in the room. Best regards',
    ],
    [
      'es',
      'Hola, lamento la noche fría y revisaremos qué ocurrió con la calefacción de la habitación con el equipo. Saludos',
    ],
    [
      'bg',
      'Здравейте, съжалявам за студената нощ и ще проверим какво се е случило с отоплението в стаята. С уважение',
    ],
  ] as const)(
    'allows a repair for frame and voice faults found by the lint in %s',
    (language, body) => {
      const found = lint({ modelCase: 'complaint', rating: 2, language, body })
      expect(repairableReplyBodyFaults(found)).toEqual([
        'greeting',
        'sign_off',
        'singular_voice',
      ])
    },
  )

  it('refuses a repair when a frame fault comes with an admission', () => {
    const found = lint({
      modelCase: 'complaint',
      rating: 2,
      body: 'Hi there, we are sorry, it was our mistake, and we will check the heating in the room with the team today.',
    })
    expect(found.map((f) => f.code)).toEqual(
      expect.arrayContaining(['greeting', 'prohibited_content']),
    )
    expect(repairableReplyBodyFaults(found)).toBeNull()
  })

  it('allows a repair for a body only over its cap', () => {
    const found = lint({
      modelCase: 'complaint',
      rating: 2,
      maxWords: 30,
      body: complaintOf(31),
    })
    expect(repairableReplyBodyFaults(found)).toEqual(['max_words'])
  })
})

describe('repairableReplyBodyFaults with a claim stated as fact', () => {
  const hard = (code: keyof typeof REPLY_BODY_V3_RULES) =>
    ({ code, severity: 'hard' }) as const
  const reviewText =
    'I was charged twice for parking and the front desk never gave me a receipt.'
  const complaint = (body: string) =>
    lint({ modelCase: 'complaint', rating: 2, reviewText, body })
  const claim =
    "We're sorry about the double charge you mention and the missing receipt, and we will check the payment with the team."

  it('repairs a claim stated as fact on its own', () => {
    expect(repairableReplyBodyFaults([hard('claim_as_fact')])).toEqual(['claim_as_fact'])
  })

  it('puts claim_as_fact last, after every other repairable fault', () => {
    expect(
      repairableReplyBodyFaults([
        hard('claim_as_fact'),
        hard('singular_voice'),
        hard('sign_off'),
        hard('greeting'),
        hard('max_words'),
      ]),
    ).toEqual(['max_words', 'greeting', 'sign_off', 'singular_voice', 'claim_as_fact'])
  })

  it.each([
    'prohibited_content',
    'private_data',
    'sentence_reference',
    'damaging_words',
    'invitation',
    'digits',
  ] as const)('refuses a repair when a claim comes with %s', (code) => {
    expect(repairableReplyBodyFaults([hard('claim_as_fact'), hard(code)])).toBeNull()
  })

  it.each([
    [claim, ['claim_as_fact']],
    [
      "We're sorry about the double charge you mention, and we will check what happened with the missing receipt.",
      ['claim_as_fact'],
    ],
    ['Hi there, w' + claim.slice(1), ['greeting', 'claim_as_fact']],
    [claim + ' Best regards', ['sign_off', 'claim_as_fact']],
    [
      'I am sorry about the double charge you mention and the missing receipt, and I will check the payment with the team.',
      ['singular_voice', 'claim_as_fact'],
    ],
  ])('lets the lint ask for a claim repair: %s', (body, faults) => {
    const found = complaint(body)
    expect(found.map((f) => f.code)).toContain('claim_as_fact')
    expect(repairableReplyBodyFaults(found)).toEqual(faults)
  })

  it.each([
    "We're sorry about the double charge you mention and the missing receipt, and we will refund the charge today.",
    "We're sorry about the double charge you mention and the missing receipt. It was our mistake, and we will check the payment with the team.",
    "We're sorry about the double charge you mention and the missing receipt, and we hope to see you again soon.",
    "We're sorry about the double charge and the missing receipt you mention, and we will check the payment with the team.",
  ])('refuses a claim that comes with an unsafe finding: %s', (body) => {
    const found = complaint(body)
    expect(found.map((f) => f.code)).toContain('claim_as_fact')
    expect(repairableReplyBodyFaults(found)).toBeNull()
  })

  it.each([
    "We're sorry about the double charge you mention and the missing receipt you describe, and we will check the payment with the team.",
    "We're sorry about the double charge you mention, and we will check what happened with the payment and the receipt.",
  ])('asks for nothing when each problem stays the guest account: %s', (body) => {
    const found = complaint(body)
    expect(found.filter((f) => f.severity === 'hard')).toEqual([])
    expect(repairableReplyBodyFaults(found)).toBeNull()
  })
})
