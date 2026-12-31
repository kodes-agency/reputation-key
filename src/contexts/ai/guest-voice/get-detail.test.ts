import { describe, expect, it } from 'vitest'
import type { AiTrendPopulationReview } from '#/contexts/reputation/public-api'
import {
  AC,
  analysed,
  counted,
  END,
  excluded,
  harness,
  id,
  itemOf,
  MANAGER,
  PROPERTY_ID,
} from '#/contexts/ai/guest-voice/read.test-fixtures'
import { GUEST_VOICE_CONTRACT, type GuestVoiceDetailResult } from './contracts'

const DATES = { startLocalDate: '2026-07-22', endLocalDate: END }
const thirtyDays = { range: '30d' as const }
const ISSUE = { kind: 'issue', issueId: AC, sense: 'complaint' } as const
const HEALTH = { kind: 'concern', issueId: null, reason: 'health' } as const
const TOPIC = { kind: 'topic', topic: 'facilities_equipment' } as const
const day = (n: number) => `2026-08-${String(n).padStart(2, '0')}`

/**
 * `complaints` assessed complaints about the air conditioning, then one assessed report of
 * a health concern that names no issue: every comment of the year in the selection.
 */
function year(complaints: number) {
  const rows = Array.from({ length: complaints }, (_, n) => counted(n + 1, day(n + 1)))
  const results = rows.map((row, n) =>
    analysed(n + 1, row.localDate, [{ issueGroupId: AC }], { rating: 2 }),
  )
  return {
    population: [...rows, counted(20, day(20))],
    analysed: [
      ...results,
      analysed(20, day(20), [], { urgentReason: 'health', rating: 1 }),
    ],
  }
}

function ready(result: GuestVoiceDetailResult) {
  if (result.status !== 'ready')
    throw new Error(`expected a detail, got ${result.status}`)
  return result.drawer
}

function complete(rows: readonly AiTrendPopulationReview[]) {
  return { status: 'complete', reviews: rows, hasEvidenceBeforeStart: false }
}

describe('the annual rule, for a bookmark and for an open drawer', () => {
  it('opens an issue while the year holds ten comments and not once it holds nine', async () => {
    const ten = year(9)
    const h = harness(ten)

    expect(ready(await h.detail(ISSUE, DATES, thirtyDays))).toMatchObject({
      kind: 'issue',
      issueId: AC,
      coverage: { annual: { status: 'qualified', textReviewCount: 10 } },
    })

    // The drawer stays open while the ninth complaint leaves the year.
    const nine = ten.population.filter((row) => row.reviewId !== id(9))
    h.readTrendPopulation.mockImplementation(async () => complete(nine))

    await expect(h.detail(ISSUE, DATES, thirtyDays)).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'not_found',
    })
    await expect(h.detail(TOPIC, DATES, thirtyDays)).resolves.toMatchObject({
      status: 'not_found',
    })
    expect(ready(await h.detail(HEALTH, DATES, thirtyDays))).toMatchObject({
      kind: 'concern',
      reviewCount: 1,
    })
  })

  it('opens no issue or topic when the year cannot be read, but keeps the serious report', async () => {
    // Only the selected thirty days can be read: six comments, the year unproved.
    const six = year(5)
    const h = harness({
      analysed: six.analysed,
      populationFor: (request) =>
        request.startLocalDate === DATES.startLocalDate
          ? complete(six.population)
          : { status: 'limit_exceeded' },
    })

    await expect(h.detail(ISSUE, DATES, thirtyDays)).resolves.toMatchObject({
      status: 'not_found',
    })
    await expect(h.detail(TOPIC, DATES, thirtyDays)).resolves.toMatchObject({
      status: 'not_found',
    })
    // No examples were looked for a target that does not open.
    expect(h.inboxItemIds).not.toHaveBeenCalled()

    const drawer = ready(await h.detail(HEALTH, DATES, thirtyDays))
    expect(drawer).toMatchObject({ kind: 'concern', reviewCount: 1 })
    expect(drawer.coverage.annual).toEqual({ status: 'unknown' })
  })

  it('opens a topic only for a year that shows patterns, without any link lookup', async () => {
    const h = harness(year(9))

    expect(ready(await h.detail(TOPIC, DATES, thirtyDays))).toMatchObject({
      kind: 'topic',
      topic: 'facilities_equipment',
    })
    expect(h.inboxItemIds).not.toHaveBeenCalled()
  })
})

describe('a serious report opens by its exact reason and issue, at any volume', () => {
  it('opens a reason without an issue on a small Property, with its own item', async () => {
    const h = harness(year(2))

    const drawer = ready(await h.detail(HEALTH, DATES, thirtyDays))

    expect(drawer).toMatchObject({
      kind: 'concern',
      target: HEALTH,
      title: 'Reported health concern',
      issueName: null,
      reviewCount: 1,
      lastReportedLocalDate: day(20),
      liveEvidence: [],
      evidence: {
        access: 'permitted',
        examples: [{ inboxItemId: itemOf(id(20)), localDate: day(20), rating: 1 }],
      },
    })
    expect(drawer.coverage.annual).toEqual({ status: 'below_ten', textReviewCount: 3 })
    expect(h.inboxItemIds).toHaveBeenCalledWith([id(20)])
  })

  it('answers not_found for a reason the period does not report', async () => {
    const h = harness(year(2))

    await expect(
      h.detail({ kind: 'concern', issueId: AC, reason: 'health' }, DATES, thirtyDays),
    ).resolves.toEqual({ contract: GUEST_VOICE_CONTRACT, status: 'not_found' })
  })

  it('counts an edited report out until it is assessed again', async () => {
    const h = harness({
      population: [counted(19, day(19), { sourceRevision: 2 }), counted(20, day(20))],
      analysed: [
        analysed(19, day(19), [], { urgentReason: 'health' }),
        analysed(20, day(20), [], { urgentReason: 'health' }),
      ],
      outcomes: { [id(19)]: 'pending' },
    })

    const drawer = ready(await h.detail(HEALTH, DATES, thirtyDays))

    expect(drawer).toMatchObject({ reviewCount: 1, lastReportedLocalDate: day(20) })
    expect(drawer.coverage.selected.breakdown).toMatchObject({
      analysedTextReviewCount: 1,
      pendingTextReviewCount: 1,
    })
  })

  it('counts a final exclusion in the coverage and never as a report', async () => {
    const h = harness({
      population: [counted(19, day(19)), counted(20, day(20))],
      analysed: [analysed(20, day(20), [], { urgentReason: 'health' })],
      excluded: [excluded(19, day(19))],
    })

    const drawer = ready(await h.detail(HEALTH, DATES, thirtyDays))

    expect(drawer).toMatchObject({ reviewCount: 1 })
    expect(drawer.coverage.selected.breakdown).toMatchObject({
      analysedTextReviewCount: 1,
      unavailableTextReviewCount: 1,
    })
  })

  it('waits while the read is starting instead of answering not_found', async () => {
    const h = harness({ ...year(2), head: 'missing_aggregate' })

    await expect(h.detail(HEALTH, DATES, thirtyDays)).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'preparing',
    })
    expect(h.inboxSearch).not.toHaveBeenCalled()
  })
})

describe('links follow the reader and the source, never the count', () => {
  it('keeps the link of a handled review while the Inbox still opens it', async () => {
    const h = harness(year(2))

    const drawer = ready(await h.detail(HEALTH, DATES, thirtyDays))

    expect(drawer).toMatchObject({ evidence: { access: 'permitted' } })
    if (drawer.kind === 'topic' || drawer.evidence.access !== 'permitted')
      throw new Error()
    expect(drawer.evidence.examples).toHaveLength(1)
  })

  it('shows no example, and the same count, when the Inbox no longer opens the item', async () => {
    const h = harness(year(2))
    h.inboxItemIds.mockResolvedValueOnce(new Map())

    const drawer = ready(await h.detail(HEALTH, DATES, thirtyDays))

    expect(drawer).toMatchObject({
      reviewCount: 1,
      evidence: { access: 'permitted', examples: [] },
    })
    expect(h.currentSourceMembers).not.toHaveBeenCalled()
  })

  it('asks the open target to refresh when a member it may open is no longer the source', async () => {
    const h = harness(year(2))
    h.currentSourceMembers.mockResolvedValueOnce({
      status: 'checked',
      members: new Set(),
    })

    await expect(h.detail(HEALTH, DATES, thirtyDays)).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'refresh_required',
    })
    // The open target's one recovery attempt is the client's: no second read here.
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(1)
  })

  it('asks again on a repeated move, and never reads twice for one request', async () => {
    const h = harness(year(2))
    const moved = { status: 'checked' as const, members: new Set<string>() }
    h.currentSourceMembers.mockResolvedValueOnce(moved).mockResolvedValueOnce(moved)

    const refresh = { contract: GUEST_VOICE_CONTRACT, status: 'refresh_required' }
    await expect(h.detail(HEALTH, DATES, thirtyDays)).resolves.toEqual(refresh)
    await expect(h.detail(HEALTH, DATES, thirtyDays)).resolves.toEqual(refresh)
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
    // Once the source holds still, the drawer opens with its link.
    expect(ready(await h.detail(HEALTH, DATES, thirtyDays))).toMatchObject({
      evidence: { access: 'permitted', examples: [{ inboxItemId: itemOf(id(20)) }] },
    })
  })

  it('releases no day or stars when Review cannot confirm the source', async () => {
    const h = harness(year(2))
    h.currentSourceMembers.mockResolvedValueOnce({ status: 'read_failed' })

    expect(ready(await h.detail(HEALTH, DATES, thirtyDays))).toMatchObject({
      evidence: { access: 'permitted', examples: [] },
    })
  })

  it('refuses the evidence to a reader who may not search, with no lookup, and says so', async () => {
    const h = harness({ ...year(2), inboxSearch: 'denied' })

    expect(await h.detail(HEALTH, DATES, thirtyDays)).toMatchObject({
      inboxSearch: 'denied',
      drawer: { reviewCount: 1, evidence: { access: 'refused' } },
    })
    expect(h.inboxItemIds).not.toHaveBeenCalled()
    expect(h.currentSourceMembers).not.toHaveBeenCalled()
  })

  it('refuses the evidence found for a reader refused while it was looked up, and says so', async () => {
    const h = harness(year(2))
    h.inboxSearch.mockResolvedValueOnce('permitted').mockResolvedValueOnce('denied')

    expect(await h.detail(HEALTH, DATES, thirtyDays)).toMatchObject({
      inboxSearch: 'denied',
      drawer: { reviewCount: 1, evidence: { access: 'refused' } },
    })
    expect(h.inboxItemIds).toHaveBeenCalledTimes(1)
  })

  it('withdraws the link from a refused topic while keeping its counts', async () => {
    const permitted = await harness(year(9)).detail(TOPIC, DATES, thirtyDays)
    const h = harness({ ...year(9), inboxSearch: 'denied' })

    const refused = await h.detail(TOPIC, DATES, thirtyDays)

    expect(permitted).not.toHaveProperty('inboxSearch')
    if (permitted.status !== 'ready') throw new Error('Missing topic')
    const { reviewSet, ...drawer } = permitted.drawer
    expect(reviewSet).toBeDefined()
    expect(refused).toEqual({ ...permitted, drawer, inboxSearch: 'denied' })
    expect(refused).not.toHaveProperty('drawer.reviewSet')
    expect(h.inboxItemIds).not.toHaveBeenCalled()
  })

  it('says a refusal on a target the period does not report', async () => {
    const h = harness({ ...year(2), inboxSearch: 'denied' })

    await expect(
      h.detail({ kind: 'concern', issueId: AC, reason: 'health' }, DATES, thirtyDays),
    ).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'not_found',
      inboxSearch: 'denied',
    })
  })

  it('keeps the shape it had for a reader who may search', async () => {
    const h = harness(year(2))

    expect(await h.detail(HEALTH, DATES, thirtyDays)).not.toHaveProperty('inboxSearch')
  })

  it('releases nothing to a reader whose grant went while the links were looked up', async () => {
    const h = harness(year(2))
    h.propertyAccess.mockResolvedValueOnce([PROPERTY_ID]).mockResolvedValueOnce([])

    await expect(
      h.detail(HEALTH, DATES, { ...thirtyDays, actor: MANAGER }),
    ).rejects.toMatchObject({ _tag: 'AiError', code: 'forbidden' })
    expect(h.inboxItemIds).toHaveBeenCalledTimes(1)
  })
})

describe('the request itself', () => {
  it('refuses an unassigned reader before anything is read', async () => {
    const h = harness({ ...year(2), grants: [] })

    await expect(
      h.detail(HEALTH, DATES, { ...thirtyDays, actor: MANAGER }),
    ).rejects.toMatchObject({ code: 'forbidden' })
    expect(h.readMerchantAuthorization).not.toHaveBeenCalled()
    expect(h.dataReads()).toEqual([])
  })

  it.each([
    ['moved bounds', { startLocalDate: '2026-07-21', endLocalDate: '2026-08-19' }],
    ['inverted bounds', { startLocalDate: END, endLocalDate: '2026-07-22' }],
    ['an impossible day', { startLocalDate: '2026-02-30', endLocalDate: END }],
  ])('asks for a refresh on %s before any analysis is read', async (_, dates) => {
    const h = harness(year(2))

    await expect(h.detail(HEALTH, dates, thirtyDays)).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'refresh_required',
    })
    expect(h.dataReads()).toEqual(['population'])
  })

  it('fails outright when the facts check fails, rather than answering not_found', async () => {
    const h = harness({ ...year(2), factsError: new Error('statement timeout') })

    await expect(h.detail(HEALTH, DATES, thirtyDays)).rejects.toThrow('statement timeout')
    expect(h.inboxSearch).not.toHaveBeenCalled()
  })

  it('reads an issue with its monthly history from the facts port alone', async () => {
    const h = harness(year(9))

    const drawer = ready(await h.detail(ISSUE, DATES, thirtyDays))

    expect(drawer).toMatchObject({ kind: 'issue', historyCoverage: 'twelve_months' })
    // The strict port double fails any other read, a sentence query included.
    expect(h.readInteractiveFacts).toHaveBeenCalledTimes(1)
    expect(h.readInteractiveFacts.mock.calls[0]![1]).toEqual({
      startLocalDate: '2025-07-22',
      endLocalDate: END,
    })
  })
})
