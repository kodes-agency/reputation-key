import { describe, expect, it } from 'vitest'
import {
  analysed,
  consent,
  counted,
  END,
  harness,
  input,
  MANAGER,
  PROPERTY_ID,
} from '#/contexts/ai/guest-voice/read.test-fixtures'
import {
  GUEST_VOICE_REREAD,
  guestVoiceAnswer,
  readGuestVoice,
  type GuestVoiceFinish,
  type GuestVoiceReadOptions,
  type GuestVoiceReadOutcome,
  type GuestVoiceReadStop,
} from './get-read-context.server'
import type { PopulationRange } from './guest-voice-v2-population.server'

type Harness = ReturnType<typeof harness>
type Answer = GuestVoiceReadOutcome | GuestVoiceReadStop

/** The read's own answer, untouched: what the context hands its caller. */
function load(
  h: Harness,
  over: Readonly<{ range?: PopulationRange; actor?: typeof MANAGER }> = {},
  options: GuestVoiceReadOptions = {},
): Promise<Answer> {
  return readGuestVoice<Answer>(h.deps, { ...input, range: '30d', ...over }, options, {
    finish: async (outcome) => guestVoiceAnswer(outcome),
    stop: (stop) => stop,
  })
}

function loaded(answer: Answer) {
  if (answer.status !== 'loaded')
    throw new Error(`expected a loaded read, got ${answer.status}`)
  return answer
}

const SELECTED = { startLocalDate: '2026-07-22', endLocalDate: END }
const FORBIDDEN = { _tag: 'AiError', code: 'forbidden' }

/** Nothing past the grant check was read. */
function expectNothingReadAfterRefusal(h: Harness) {
  expect(h.readMerchantAuthorization).not.toHaveBeenCalled()
  expect(h.readForAi).not.toHaveBeenCalled()
  expect(h.resolveLocalDate).not.toHaveBeenCalled()
  expect(h.dataReads()).toEqual([])
  expect(h.inboxSearch).not.toHaveBeenCalled()
}

describe('admission', () => {
  it('stops at an initial refusal before any AI state or data is read', async () => {
    const h = harness({ grants: [] })

    await expect(load(h, { actor: MANAGER })).rejects.toMatchObject(FORBIDDEN)
    expectNothingReadAfterRefusal(h)
  })

  it('never reads a grant lookup that answers no set as permission', async () => {
    const h = harness({ grants: null })

    await expect(load(h, { actor: MANAGER })).rejects.toMatchObject(FORBIDDEN)
    expectNothingReadAfterRefusal(h)
  })

  it('refuses an impossible range after the grant check and before any AI state', async () => {
    const h = harness()
    const range = 'all' as unknown as PopulationRange

    await expect(load(h, { range, actor: MANAGER })).rejects.toThrow(TypeError)
    expect(h.propertyAccess).toHaveBeenCalledTimes(1)
    expect(h.readMerchantAuthorization).not.toHaveBeenCalled()
    expect(h.dataReads()).toEqual([])
  })

  it('answers disabled when AI is off, with nothing of the Property read', async () => {
    const h = harness({ consent: null })

    await expect(load(h)).resolves.toEqual({ status: 'disabled' })
    expect(h.resolveLocalDate).not.toHaveBeenCalled()
    expect(h.dataReads()).toEqual([])
  })

  it('answers disabled when the consent predates the served notice', async () => {
    const h = harness({ consent: { noticeVersion: 'merchant-ai-notice-v0' } })

    await expect(load(h)).resolves.toEqual({ status: 'disabled' })
    expect(h.dataReads()).toEqual([])
  })
})

describe('the population before the analysis', () => {
  it('reads the authorised population without asking whether any analysis exists', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })

    const answer = loaded(await load(h))

    // Zero settlements: the comment is owed, never an empty period.
    expect(answer.period.coverage.selected).toMatchObject({
      ...SELECTED,
      liveReviewCount: 1,
      textReviewCount: 1,
      breakdown: {
        status: 'known',
        analysedTextReviewCount: 0,
        pendingTextReviewCount: 1,
        unavailableTextReviewCount: 0,
      },
    })
    expect(answer.source).toEqual({ sourceEpoch: 7, timezone: 'Asia/Tokyo' })
    expect(h.dataReads()).toEqual(['population', 'facts'])
  })

  it('passes each comment of the joined dates to the locked facts read once', async () => {
    const h = harness({
      population: [
        counted(1, '2026-08-18'),
        counted(2, '2026-08-01', { hasText: false }),
        counted(3, '2025-08-01'),
      ],
    })

    await load(h)

    const [scope, period, candidates] = h.readInteractiveFacts.mock.calls[0]!
    expect(scope).toEqual({
      organizationId: input.organizationId,
      propertyId: PROPERTY_ID,
      sourceEpoch: 7,
      reviewAnalysisEpoch: 4,
      propertyProfileVersion: 11,
    })
    expect(period).toEqual({ startLocalDate: '2025-07-22', endLocalDate: END })
    expect(candidates.map((candidate) => candidate.reviewId)).toEqual([
      counted(1, '').reviewId,
      counted(3, '').reviewId,
    ])
  })

  it.each([['missing_review_head' as const], ['missing_aggregate' as const]])(
    'keeps proved counts while the read is starting (%s)',
    async (head) => {
      const h = harness({ head, population: [counted(1, '2026-08-18')] })

      const answer = loaded(await load(h))

      expect(answer.facts).toBe('starting')
      expect(answer.period.coverage.selected.breakdown).toEqual({
        status: 'unknown',
        reason: 'starting',
      })
      expect(answer.period.coverage.selected.textReviewCount).toBe(1)
      expect(h.readMerchantAuthorization).toHaveBeenCalledTimes(2)
    },
  )

  it('states an empty period as known zeroes even while the analysis is starting', async () => {
    const h = harness({ head: 'missing_review_head' })

    const answer = loaded(await load(h))

    expect(answer.period.coverage.selected).toMatchObject({
      liveReviewCount: 0,
      breakdown: {
        status: 'known',
        analysedTextReviewCount: 0,
        pendingTextReviewCount: 0,
        unavailableTextReviewCount: 0,
      },
    })
  })

  it('fails on the calendar before Review is asked anything', async () => {
    const h = harness({ localDate: null })

    await expect(load(h)).resolves.toEqual({ status: 'failed', reason: 'calendar' })
    expect(h.dataReads()).toEqual([])
    expect(h.readMerchantAuthorization).toHaveBeenCalledTimes(2)
  })

  it('fails on a refused population with no facts read', async () => {
    const h = harness({ populationFor: () => ({ status: 'policy_unavailable' }) })

    await expect(load(h)).resolves.toEqual({ status: 'failed', reason: 'source' })
    expect(h.readInteractiveFacts).not.toHaveBeenCalled()
  })

  it('states no total when every permitted window overflows', async () => {
    const h = harness({ populationFor: () => ({ status: 'limit_exceeded' }) })

    await expect(load(h, { range: 'auto' })).resolves.toEqual({ status: 'unknown_total' })
    expect(h.readInteractiveFacts).not.toHaveBeenCalled()
  })

  it('asks for a refresh on moved bounds before any analysis is read', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })

    const answer = await load(h, {}, { acceptsSelection: () => false })

    expect(answer).toEqual({ status: 'refresh_required' })
    expect(h.dataReads()).toEqual(['population'])
    expect(h.readMerchantAuthorization).toHaveBeenCalledTimes(2)
  })

  it('reports a failed facts check with no tenant identifier and keeps proved counts', async () => {
    const failure = new Error('statement timeout')
    const h = harness({ factsError: failure, population: [counted(1, '2026-08-18')] })

    const answer = loaded(await load(h))

    expect(answer.facts).toBe('unreadable')
    expect(answer.period.coverage.selected.breakdown).toEqual({
      status: 'unknown',
      reason: 'check_failed',
    })
    expect(h.warn).toHaveBeenCalledWith({ err: failure }, expect.any(String))
  })

  it('fails a detail outright when the facts check fails', async () => {
    const h = harness({ factsError: new Error('statement timeout') })

    await expect(load(h, {}, { factsFailure: 'throw' })).rejects.toThrow(
      'statement timeout',
    )
    expect(h.warn).not.toHaveBeenCalled()
  })
})

describe('the final gate', () => {
  it('refuses a reader whose grant went while the read ran, releasing nothing', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.propertyAccess.mockResolvedValueOnce([PROPERTY_ID]).mockResolvedValueOnce([])

    await expect(load(h, { actor: MANAGER })).rejects.toMatchObject(FORBIDDEN)
    expect(h.readInteractiveFacts).toHaveBeenCalledTimes(1)
  })

  it('refuses at the gate even when the period has no comments', async () => {
    const h = harness()
    h.propertyAccess.mockResolvedValueOnce([PROPERTY_ID]).mockResolvedValueOnce([])

    await expect(load(h, { actor: MANAGER })).rejects.toMatchObject(FORBIDDEN)
  })

  it('answers disabled for a grant disabled at the same epochs while the read ran', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.readMerchantAuthorization
      .mockResolvedValueOnce(consent())
      .mockResolvedValueOnce(consent({ state: 'disabled' }))

    await expect(load(h)).resolves.toEqual({ status: 'disabled' })
    expect(h.readInteractiveFacts).toHaveBeenCalledTimes(1)
  })

  it('reads once more from the start under an authority that moved', async () => {
    const moved = consent({ capabilityEpochs: { review_analysis: { epoch: 5 } } })
    const h = harness({
      population: [counted(1, '2026-08-18')],
      analysed: [analysed(1, '2026-08-18')],
    })
    h.readMerchantAuthorization
      .mockResolvedValueOnce(consent())
      .mockResolvedValueOnce(moved)
      .mockResolvedValueOnce(moved)

    const answer = loaded(await load(h))

    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
    expect(h.readInteractiveFacts.mock.calls.map(([scope]) => scope)).toMatchObject([
      { reviewAnalysisEpoch: 4 },
      { reviewAnalysisEpoch: 5 },
    ])
    expect(answer.period.coverage.selected.breakdown).toMatchObject({
      analysedTextReviewCount: 1,
    })
  })

  it('gives up with scope_changed when the authority moves again', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.readMerchantAuthorization
      .mockResolvedValueOnce(consent())
      .mockResolvedValueOnce(consent({ authorizedSourceEpoch: 8 }))
      .mockResolvedValueOnce(consent({ authorizedSourceEpoch: 9 }))

    await expect(load(h)).resolves.toEqual({ status: 'failed', reason: 'scope_changed' })
    expect(h.readInteractiveFacts).toHaveBeenCalledTimes(2)
  })

  it('counts nothing from a lock that refused, even under an unchanged gate', async () => {
    const h = harness({ head: 'denied', population: [counted(1, '2026-08-18')] })
    let finished = 0

    const answer = await readGuestVoice<Answer>(
      h.deps,
      { ...input, range: '30d' },
      {},
      {
        finish: async (outcome) => {
          finished += 1
          return guestVoiceAnswer(outcome)
        },
        stop: (stop) => stop,
      },
    )

    expect(answer).toEqual({ status: 'failed', reason: 'scope_changed' })
    expect(finished).toBe(0)
    expect(h.readInteractiveFacts).toHaveBeenCalledTimes(2)
  })

  it('asks the gate after the caller has looked up its links', async () => {
    const order: string[] = []
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.readMerchantAuthorization.mockImplementation(async () => {
      order.push('gate')
      return consent()
    })

    await readGuestVoice(
      h.deps,
      { ...input, range: '30d' },
      {},
      {
        finish: async () => {
          order.push('links')
          return guestVoiceAnswer('answer')
        },
        stop: () => 'stopped',
      },
    )

    expect(order).toEqual(['gate', 'links', 'gate'])
  })
})

describe('a membership the caller found moved', () => {
  /** A caller whose links find the population moved on the listed attempts. */
  function rereading(h: Harness, movedOn: readonly number[]) {
    const outcomes: Answer[] = []
    const answer = readGuestVoice<Answer>(
      h.deps,
      { ...input, range: '30d' },
      {},
      {
        finish: async (outcome): Promise<GuestVoiceFinish<Answer>> => {
          outcomes.push(outcome)
          return movedOn.includes(outcomes.length)
            ? GUEST_VOICE_REREAD
            : guestVoiceAnswer(outcome)
        },
        stop: (stop) => stop,
      },
    )
    return { answer, outcomes }
  }

  it('reads the membership once more and answers the fresh read', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.readTrendPopulation.mockResolvedValueOnce({
      status: 'complete',
      reviews: [counted(1, '2026-08-18'), counted(2, '2026-08-19')],
      hasEvidenceBeforeStart: false,
    })

    const { answer, outcomes } = rereading(h, [1])

    expect(loaded(await answer).population.reviews).toEqual([counted(1, '2026-08-18')])
    expect(outcomes).toHaveLength(2)
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
    // Admission, then the final gate after each attempt.
    expect(h.readMerchantAuthorization).toHaveBeenCalledTimes(3)
  })

  it('answers scope_changed when it moves again, and never reads a third time', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })

    const { answer } = rereading(h, [1, 2])

    await expect(answer).resolves.toEqual({ status: 'failed', reason: 'scope_changed' })
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
  })

  it('shares the two attempts with an authority that moved', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.readMerchantAuthorization
      .mockResolvedValueOnce(consent())
      .mockResolvedValueOnce(consent({ authorizedSourceEpoch: 8 }))
      .mockResolvedValue(consent({ authorizedSourceEpoch: 8 }))

    const { answer } = rereading(h, [2])

    await expect(answer).resolves.toEqual({ status: 'failed', reason: 'scope_changed' })
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
  })

  it('refuses, rather than reads again, a reader who lost the grant meanwhile', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.propertyAccess.mockResolvedValueOnce([PROPERTY_ID]).mockResolvedValueOnce([])

    const answer = readGuestVoice<Answer>(
      h.deps,
      { ...input, range: '30d', actor: MANAGER },
      {},
      { finish: async () => GUEST_VOICE_REREAD, stop: (stop) => stop },
    )

    await expect(answer).rejects.toMatchObject(FORBIDDEN)
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(1)
  })
})
