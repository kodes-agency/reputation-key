import { GOOGLE_LOCATION_PRIMARY_RESOURCE } from '#/shared/testing/google-provider-identifiers-v1'
import { describe, expect, it } from 'vitest'
import { GatewayPreparationError } from './contracts'
import { ACTIVE_AI_RUNTIME_POLICY } from '../merchant-ai-notice/ai-runtime-capability-contract'
import {
  moneyDecision,
  moneyOutput,
  stageRequest,
  syntheticStagePolicy,
  REPLY_TRIAL_NOW as START,
} from '../ai-gateway/reply-stage.test-fixtures'
import {
  parseAiGatewayRequest,
  replyStyleDigest,
  type AiGatewayRequest,
  type ReplyStageRequest,
} from '../ai-gateway/ai-gateway-transport-contract'
import { replyRequest } from '../ai-gateway/ai-gateway-transport-contract.test-fixtures'
import { replyPayloadSafe } from '../ai-redaction/reply-input-redaction'
import { createSensitiveSourceLease } from './source-lease'
import type { ReplyDraftingProgress } from '../reply/reply-drafting-progress'
import { trialPreparer, trialService } from './reply-stages.test-fixtures'
import { REPLY_DRAFTING_V3 } from '../domain/reply-drafting-v3'

async function exercise(
  request: ReplyStageRequest,
  options: Parameters<typeof trialService>[0],
) {
  const trial = trialService(options)
  const lease = createSensitiveSourceLease<AiGatewayRequest>()
  const copy = structuredClone(request)
  lease.attachSource(copy, (r) => r.source)
  const progress: ReplyDraftingProgress[] = []
  const result = await trial.gateway.execute(lease, new AbortController().signal, (e) =>
    progress.push(e),
  )
  expect(Object.values(copy.source).every((v) => v === null)).toBe(true)
  return { ...trial, progress, result }
}

type NameFlags = Readonly<{ keepStaffNames?: true; maskGivenNames?: true }>
/** The request under exactly these name rules, and no other. */
function named(request: ReplyStageRequest, names: NameFlags): ReplyStageRequest {
  const { keepStaffNames: _keep, maskGivenNames: _mask, ...source } = request.source
  return { ...request, source: { ...source, ...names } }
}
const sentBytes = (request: ReplyStageRequest, language = 'en') =>
  new TextDecoder().decode(
    trialPreparer(language).prepare(request).invocation.canonicalProviderBytes,
  )

const examples = [
  [
    'en-Latn',
    'The room was great and our waiter Priya was lovely during the whole of our stay. I was charged twice for parking even though I only left the car for one night and I only received one receipt on my way out.',
    'Priya',
    moneyOutput.replyText,
  ],
  [
    'es-Latn',
    'La habitación era estupenda y la recepcionista Lucía fue muy amable. Me cobraron dos veces por el aparcamiento aunque solo dejé el coche allí una noche y me dieron un único recibo al salir.',
    'Lucía',
    'Lamentamos la preocupación por el cobro duplicado que menciona y revisaremos la transacción de su tarjeta con atención.',
  ],
  [
    'bg-Cyrl',
    'Стаята беше прекрасна и рецепционистката Десислава беше много любезна през целия ни престой в този малък семеен хотел близо до плажа. Таксуваха ме два пъти за паркинга въпреки че бяхме оставили колата пред хотела само за една нощ и това плащане се вижда и на двете разписки за същия ден, като на първата разписка е посочен часът на пристигане, а на втората виждам сумата отново, без никакво обяснение защо се налага да плащам още веднъж за същото паркомясто, след като освободихме стаята рано сутринта и потеглихме веднага след закуска.',
    'Десислава',
    'Съжаляваме за двойното таксуване, което описвате, и ще проверим внимателно посочената транзакция по картата Ви.',
  ],
] as const

describe.each(examples)(
  'Unserved %s trial, with the real connector and a local fetch',
  (languageCode, text, thirdParty, replyText) => {
    it.each(['write', 'repair'] as const)(
      'never sends the staff name to a privacy-mode %s',
      (stage) => {
        const health = stageRequest(stage, text, languageCode, true)
        const raw = sentBytes(health, languageCode.slice(0, 2))
        expect(raw).toContain('[PERSON]')
        expect(raw).not.toContain(thirdParty)
      },
    )
    it.each([
      ['classify', false],
      ['write', false],
      ['repair', false],
      ['classify', true],
    ] as const)(
      'captures the exact %s request (masking given names: %s) and releases only a settled result',
      async (stage, masks) => {
        const classifier = stage === 'classify'
        const people =
          languageCode === 'bg-Cyrl'
            ? ['Ива Костова', 'Вяра Ангелова']
            : ['Jordan Blake', 'Dana Whitfield']
        const title =
          languageCode === 'bg-Cyrl'
            ? 'Регионален управител'
            : languageCode === 'es-Latn'
              ? 'Supervisor regional'
              : 'Regional Supervisor'
        const seeded = [
          ...people,
          title,
          'frontdesk@harborlight.example',
          GOOGLE_LOCATION_PRIMARY_RESOURCE,
          '+34 612 345 678',
        ]
        const request = stageRequest(
          stage,
          text +
            ' ' +
            people.join(', ') +
            ', ' +
            title +
            ', Example Hotel' +
            `. “+34 612 345 678” frontdesk@harborlight.example ${GOOGLE_LOCATION_PRIMARY_RESOURCE}.`,
          languageCode,
          masks,
        )
        request.source.identities = seeded
        const { result, sent, settlements, progress } = await exercise(request, {
          answer: classifier
            ? moneyDecision
            : { ...moneyOutput, languageCode, replyText },
          language: languageCode.slice(0, 2),
        })
        expect(sent, JSON.stringify(result)).toHaveLength(1)
        const raw = sent[0]!
        // Outside privacy mode the staff member after a job title reaches the model.
        if (!masks) expect(raw).toContain(thirdParty)
        for (const forbidden of [
          ...seeded,
          ...(masks ? [thirdParty] : []),
          'Example Hotel',
          request.internalSubjectId,
          request.actorId,
          'avoidTerms',
          'identities',
          'repairParentOperationId',
          'replyDraftingV3',
          'intentOptionsDigest',
          request.source.intentOptionsDigest,
          'rejectedBody',
        ]) {
          expect(raw).not.toContain(forbidden)
        }
        expect(replyPayloadSafe(raw, seeded)).toBe(true)
        expect(replyPayloadSafe(raw + seeded[0], seeded)).toBe(false)
        const sdk = JSON.parse(raw)
        const profile = classifier
          ? REPLY_DRAFTING_V3.classifier
          : REPLY_DRAFTING_V3.writer
        expect(sdk).toMatchObject({
          model: 'gpt-6-luna',
          stream: false,
          store: false,
          text: { format: { name: profile.schema, strict: true } },
          max_output_tokens: profile.outputTokens,
        })
        expect(sdk.prompt_cache_key).toContain(profile.prompt)
        const payload = JSON.parse(sdk.input[1].content)
        expect(Object.keys(payload).sort()).toEqual(
          [
            'rating',
            'languageCode',
            'sentences',
            ...(!classifier ? ['targetLanguage', 'style', 'decision', 'variation'] : []),
            ...(stage === 'repair' ? ['faults'] : []),
          ].sort(),
        )
        expect(JSON.stringify(payload)).not.toContain('avoidSpans')
        expect(payload.sentences[1]).toMatchObject({ n: 2 })
        if (stage === 'repair') expect(payload.faults).toEqual(['max_words'])
        expect(result).toMatchObject({
          status: 'success',
          result: classifier
            ? { stage, decision: moneyDecision }
            : { stage, body: replyText },
        })
        expect(JSON.stringify(result)).not.toContain('provenanceToken')
        expect(settlements).toHaveLength(1)
        expect(settlements[0]).toMatchObject({ usageKnown: true, disposition: 'success' })
        expect(progress).toEqual([
          classifier
            ? { step: 'reading' }
            : stage === 'repair'
              ? { step: 'rewording', ordinal: 1 }
              : { step: 'writing' },
          { step: 'checking' },
        ])
      },
    )
  },
)

describe('Two-stage gateway safety', () => {
  it.each([
    ['WA-03', 'Rosa', 'Thank you Rosa for the plaid bandana!'],
    ['WC-05', 'Luis', "Huge thanks to Luis for squeezing in my daughter's Civic."],
    ['WD-01', 'Marisol', 'Big thanks to Marisol at the front desk for a late checkout.'],
    ['WD-10', 'Jolene', 'Shout out to Jolene in events for keeping everything on track.'],
    ['WE-10', 'Kenji', 'Shout out to Kenji, who taught my child to read music.'],
  ] as const)(
    'keeps the thanked staff name in %s outside privacy mode',
    (_id, name, praise) => {
      const text = praise + ' I was charged twice for parking.'
      for (const stage of ['classify', 'write', 'repair'] as const) {
        expect(sentBytes(stageRequest(stage, text))).toContain(name)
      }
    },
  )
  it.each([
    [
      'WF-10',
      'Tamika',
      'The assistant, Tamika, held up a mirror and explained everything.',
    ],
    [
      'WG-03',
      'Marcus',
      'Thank you, Marcus, for pushing me without making me feel stupid.',
    ],
    ['WH-02', 'Ellen', 'Thank you, Ellen, for taking the time to listen to my concerns.'],
  ] as const)(
    'protects the name in %s before the first classifier call',
    async (_id, name, praise) => {
      const text = praise + ' I was charged twice for parking.'
      const request = stageRequest('classify', text, 'en-Latn', true)
      const changed = named(request, { keepStaffNames: true })
      let authorized = false
      const { result, sent } = await exercise(changed, {
        answer: moneyDecision,
        beforeAuthorize: () => {
          authorized = true
        },
      })
      expect(sent).toHaveLength(0)
      expect(authorized).toBe(false)
      expect(result).toMatchObject({ status: 'error', code: 'invalid_request' })
      expect(() => parseAiGatewayRequest(changed, syntheticStagePolicy)).toThrow(
        TypeError,
      )
      for (const stage of ['classify', 'write', 'repair'] as const) {
        const bytes = sentBytes(stageRequest(stage, text, 'en-Latn', true))
        expect(bytes).toContain('[PERSON]')
        expect(bytes).not.toContain(name)
      }
    },
  )
  it.each(['classify', 'write', 'repair'] as const)(
    'keeps the original line numbers and masks a whole line at %s',
    async (stage) => {
      const request = stageRequest(
        stage,
        'The room was great and we enjoyed the view\nJane\nI was charged twice for parking',
      )
      const decision = { ...moneyDecision, primary: [3], disputeRefs: [3] }
      if (request.source.writer) request.source.writer.decision = decision
      const { sent, result } = await exercise(request, {
        answer: stage === 'classify' ? decision : { ...moneyOutput, mainPoint: [3] },
      })
      expect(sent, JSON.stringify(result)).toHaveLength(1)
      expect(JSON.parse(JSON.parse(sent[0]!).input[1].content).sentences).toEqual([
        {
          n: 1,
          text: 'The room was great and we enjoyed the view',
          ...(stage === 'classify'
            ? {
                wordBounds: [
                  [0, 3],
                  [4, 8],
                  [9, 12],
                  [13, 18],
                  [19, 22],
                  [23, 25],
                  [26, 33],
                  [34, 37],
                  [38, 42],
                ],
              }
            : {}),
        },
        { n: 2, text: '[PERSON]' },
        {
          n: 3,
          text: 'I was charged twice for parking',
          ...(stage === 'classify'
            ? {
                wordBounds: [
                  [0, 1],
                  [2, 5],
                  [6, 13],
                  [14, 19],
                  [20, 23],
                  [24, 31],
                ],
              }
            : {}),
        },
      ])
      expect(result.status).toBe('success')
    },
  )
  it('refuses lost, out-of-order or substituted evidence and an unseparated translation before admission', async () => {
    const missing = stageRequest()
    const reordered = stageRequest()
    const different = stageRequest()
    Object.assign(missing.source, { sentences: undefined })
    Object.assign(reordered.source, {
      sentences: [{ number: 2, text: reordered.source.text }],
    })
    Object.assign(different.source, {
      sentences: [{ number: 1, text: 'Uneventful visit.' }],
    })
    for (const request of [
      missing,
      reordered,
      different,
      stageRequest(
        'classify',
        '(Translated by Google) My card was charged twice\n\n(Original)\nThe room was great. I was charged twice for parking.',
      ),
      stageRequest(
        'classify',
        'The room was great. I was charged twice for parking.\n\n(Translated by Google)\nThe bill was off.',
      ),
    ]) {
      const { sent, settlements } = await exercise(request, { answer: moneyDecision })
      expect(sent).toHaveLength(0)
      expect(settlements).toHaveLength(0)
    }
  })
  it('requires an active binding, grant and exact provider before preparation', () => {
    const trial = trialPreparer()
    const request = stageRequest()
    expect(() =>
      trialPreparer('en', () => START, ACTIVE_AI_RUNTIME_POLICY).prepare(request),
    ).toThrow(GatewayPreparationError)
    expect(() => trial.prepare(replyRequest())).toThrow(GatewayPreparationError)
    for (const changed of [
      { ...request, provider: { ...request.provider, model: 'other' } },
      {
        ...request,
        provider: { ...request.provider, requestProfileDigest: 'a'.repeat(64) },
      },
      {
        ...request,
        binding: { ...request.binding, redactionProfileVersion: 'gbp-review-global-v1' },
      },
      {
        ...request,
        binding: { ...request.binding, sourceCanonicalizerDigest: 'c'.repeat(64) },
      },
      {
        ...request,
        binding: { ...request.binding, replyBrandDisplayNameDigest: 'f'.repeat(64) },
      },
    ])
      expect(() => trial.prepare(changed)).toThrow(GatewayPreparationError)
  })
  it('sends the health privacy instructions only with a privacy-mode writer request', () => {
    const plain = stageRequest('write')
    const instruction = 'The business is a health provider. Never confirm that the guest'
    expect(sentBytes(plain)).not.toContain(instruction)
    expect(sentBytes(stageRequest('write', undefined, 'en-Latn', true))).toContain(
      instruction,
    )
  })
  it('lets a pest-control flag reach the checks but never the provider', async () => {
    const text =
      'He cleared out the roaches in our kitchen in one visit.\nThe tech was friendly.'
    const praise = {
      case: 'praise',
      primary: [1],
      primaryTopic: null,
      secondary: [{ kind: 'praise', refs: [2], topic: null }],
      pointCoverage: 'complete',
      seriousRefs: [],
      disputeRefs: [],
      problemRefs: [],
      praiseRefs: [1, 2],
      uncertainty: 'clear',
      avoidSpans: [],
    }
    const plain = stageRequest('classify', text)
    const pest: ReplyStageRequest = {
      ...plain,
      source: { ...plain.source, pestControl: true },
    }
    const sent = (request: ReplyStageRequest) =>
      new TextDecoder().decode(
        trialPreparer().prepare(request).invocation.canonicalProviderBytes,
      )
    expect(sent(pest)).toBe(sent(plain))
    expect(parseAiGatewayRequest(pest, syntheticStagePolicy)).toEqual(pest)
    expect(() =>
      parseAiGatewayRequest(
        { ...plain, source: { ...plain.source, pestControl: false } },
        syntheticStagePolicy,
      ),
    ).toThrow('Invalid AI gateway request or runtime')
    expect((await exercise(pest, { answer: praise })).result.status).toBe('success')
    expect((await exercise(plain, { answer: praise })).result.status).not.toBe('success')
  })
  it('sends a name after a staff job title only when the request keeps staff names', () => {
    const keep = named(
      stageRequest('classify', 'Coach Tess was patient with my son.\nThe gym was clean.'),
      { keepStaffNames: true },
    )
    const mask = stageRequest('classify', keep.source.text, 'en-Latn', true)
    expect(sentBytes(mask)).toContain('Coach [PERSON]')
    expect(sentBytes(mask)).not.toContain('Tess')
    expect(sentBytes(keep)).toContain('Coach Tess')
    expect(parseAiGatewayRequest(keep, syntheticStagePolicy)).toEqual(keep)
    expect(() =>
      parseAiGatewayRequest(
        { ...keep, source: { ...keep.source, keepStaffNames: false } },
        syntheticStagePolicy,
      ),
    ).toThrow('Invalid AI gateway request or runtime')
  })
  it('masks bare given names only when the request asks for privacy-mode masking', () => {
    const keep = named(
      stageRequest(
        'classify',
        'Linda at the front desk was kind.\nThe clinic was clean.',
      ),
      { keepStaffNames: true },
    )
    const privacy = stageRequest('classify', keep.source.text, 'en-Latn', true)
    expect(sentBytes(keep)).toContain('Linda at the front desk')
    expect(sentBytes(privacy)).toContain('[PERSON] at the front desk')
    expect(sentBytes(privacy)).not.toContain('Linda')
    expect(parseAiGatewayRequest(privacy, syntheticStagePolicy)).toEqual(privacy)
    expect(() =>
      parseAiGatewayRequest(
        { ...privacy, source: { ...privacy.source, maskGivenNames: false } },
        syntheticStagePolicy,
      ),
    ).toThrow('Invalid AI gateway request or runtime')
  })
  it.each(['classify', 'write', 'repair'] as const)(
    'accepts only the name rule bound to the %s request',
    (stage) => {
      for (const privacy of [false, true]) {
        const request = stageRequest(stage, undefined, 'en-Latn', privacy)
        expect(parseAiGatewayRequest(request, syntheticStagePolicy)).toEqual(request)
        const wrong: NameFlags = privacy
          ? { keepStaffNames: true }
          : { maskGivenNames: true }
        for (const flags of [
          {},
          wrong,
          { keepStaffNames: true, maskGivenNames: true },
        ] as const) {
          expect(() =>
            parseAiGatewayRequest(named(request, flags), syntheticStagePolicy),
          ).toThrow(TypeError)
        }
      }
    },
  )
  it.each(['write', 'repair'] as const)(
    'rejects a %s whose instructions conflict with correctly bound masking even with a matching style digest',
    (stage) => {
      const request = stageRequest(stage, undefined, 'en-Latn', true)
      const writer = stageRequest(stage).source.writer!
      request.source.writer = writer
      request.binding.replyDraftingV3 = {
        ...request.binding.replyDraftingV3!,
        styleDigest: replyStyleDigest(writer),
      }
      expect(() => parseAiGatewayRequest(request, syntheticStagePolicy)).toThrow(
        TypeError,
      )
    },
  )
  it.each(['write', 'repair'] as const)(
    'stops a %s with matching flags and style but a different classifier intent',
    async (stage) => {
      const plain = stageRequest(stage)
      const health = stageRequest(stage, undefined, 'en-Latn', true)
      plain.binding.replyDraftingV3 = {
        ...plain.binding.replyDraftingV3!,
        intentDigest: health.binding.replyDraftingV3!.intentDigest,
      }
      const { result, sent } = await exercise(plain, { answer: moneyOutput })
      expect(sent).toHaveLength(0)
      expect(result).toMatchObject({ status: 'error', code: 'invalid_request' })
    },
  )
  it('refuses a stale, missing or substituted intent before classification', () => {
    const request = stageRequest()
    const { intentOptionsDigest, ...source } = request.source
    const stage = request.binding.replyDraftingV3!
    for (const changed of [
      { ...request, source },
      { ...request, source: { ...source, intentOptionsDigest: 'a'.repeat(64) } },
      {
        ...request,
        binding: {
          ...request.binding,
          replyDraftingV3: { ...stage, intentDigest: intentOptionsDigest },
        },
      },
    ]) {
      expect(() => parseAiGatewayRequest(changed, syntheticStagePolicy)).toThrow(
        TypeError,
      )
    }
  })
  it('stops all traffic when source safety or the writer evidence fails', async () => {
    const invalid = stageRequest('write')
    invalid.source.writer!.decision.disputeRefs = []
    const oversized = stageRequest()
    oversized.source.text = 'a'.repeat(16_385)
    // Mostly masked once the waiter's name is masked too, as the masking rule does.
    const short = (['classify', 'write', 'repair'] as const).map((stage) => {
      const withheld = stageRequest(
        stage,
        `The room was great and our waiter Priya was lovely during the whole of our stay. I was charged twice for parking even though I only left the car for one night. Jordan Blake, Dana Whitfield, Regional Supervisor, Example Hotel. “+34 612 345 678” frontdesk@harborlight.example ${GOOGLE_LOCATION_PRIMARY_RESOURCE}.`,
        'en-Latn',
        true,
      )
      withheld.source.identities = [
        'Jordan Blake',
        'Dana Whitfield',
        'Regional Supervisor',
        'frontdesk@harborlight.example',
        GOOGLE_LOCATION_PRIMARY_RESOURCE,
        '+34 612 345 678',
      ]
      return withheld
    })
    const mixedScript = stageRequest(
      'classify',
      `Стаята беше прекрасна и рецепционистката Десислава беше много любезна. Таксуваха ме два пъти за паркинга. Jordan Blake, Dana Whitfield. frontdesk@harborlight.example ${GOOGLE_LOCATION_PRIMARY_RESOURCE}.`,
      'bg-Cyrl',
    )
    for (const request of [
      invalid,
      ...short,
      mixedScript,
      stageRequest('classify', 'Jane'),
      stageRequest(
        'classify',
        'Bonjour tout le monde, la chambre était agréable.',
        'fr-Latn',
      ),
      oversized,
    ]) {
      const { sent, settlements, result } = await exercise(request, {
        answer: moneyOutput,
        language: request.source.languageCode?.slice(0, 2),
      })
      expect(result.status).toBe('error')
      expect(sent).toHaveLength(0)
      expect(settlements).toHaveLength(0)
    }
  })
  it.each(['classify', 'write', 'repair'] as const)(
    'enforces exact %s deadline, rechecking after admission',
    async (stage) => {
      const answer = stage === 'classify' ? moneyDecision : moneyOutput
      const threshold = stage === 'classify' ? 40_000 : 23_000
      for (const delay of [0, 1]) {
        let time = START + 70_000 - threshold
        const { sent, settlements } = await exercise(stageRequest(stage), {
          answer,
          now: () => time,
          beforeAuthorize: () => {
            time += delay
          },
        })
        expect(sent).toHaveLength(delay ? 0 : 1)
        expect(settlements[0]?.disposition).toBe(delay ? 'no_dispatch' : 'success')
      }
    },
  )
  it('reports only a repairable writer fault after known settlement', async () => {
    for (const stage of ['write', 'repair'] as const) {
      const request = stageRequest(stage)
      request.source.writer!.style.length.max = 15
      const binding = request.binding.replyDraftingV3!
      request.binding.replyDraftingV3 = {
        ...binding,
        styleDigest: replyStyleDigest(request.source.writer!),
      }
      const { result } = await exercise(request, { answer: moneyOutput })
      expect(result).toEqual({
        status: 'error',
        route: 'reply-suggestion',
        code: 'output_invalid',
        retryAfterEpochMillis: null,
        ...(stage === 'write' ? { rewriteIssues: ['max_words'] } : {}),
        checkedTemplateEligible: true,
      })
      const { result: unknown } = await exercise(request, {
        answer: moneyOutput,
        known: false,
      })
      expect(unknown).toMatchObject({ status: 'error', code: 'operation_ambiguous' })
      expect(unknown).not.toHaveProperty('rewriteIssues')
      expect(unknown).not.toHaveProperty('checkedTemplateEligible')
    }
  })
  it('never delivers late results or repair codes after the owner deadline', async () => {
    let time = START
    const { result, settlements } = await exercise(stageRequest('write'), {
      answer: moneyOutput,
      now: () => time,
      beforeSettle: () => {
        time += 70_000
      },
    })
    expect(result).toMatchObject({ status: 'error', code: 'completed_without_delivery' })
    expect(settlements).toHaveLength(1)
  })
})
