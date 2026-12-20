import { afterEach, describe, expect, it, vi } from 'vitest'
import * as evidence from '#/contexts/ai/application/read-models/guest-voice-v2-evidence'
import {
  AC,
  analysed,
  consent,
  counted,
  END,
  excluded,
  harness,
  id,
  itemOf,
  MANAGER,
} from '#/contexts/ai/guest-voice/read.test-fixtures'
import { GUEST_VOICE_CONTRACT, type GuestVoicePageRead } from './contracts'

afterEach(() => vi.restoreAllMocks())

/** The 30 days a '30d' read selects. */
const SELECTED = { startLocalDate: '2026-07-22', endLocalDate: END }
const thirtyDays = { range: '30d' as const }

function recentRows(page: GuestVoicePageRead) {
  if (!('latestReviews' in page))
    throw new Error(`expected recent rows, got ${page.status}`)
  return page
}

/** Ten assessed complaints about the air conditioning: a year that proves patterns. */
function busyYear() {
  const days = Array.from(
    { length: 10 },
    (_, n) => `2026-08-${String(n + 1).padStart(2, '0')}`,
  )
  return {
    population: days.map((day, n) => counted(n + 1, day)),
    analysed: days.map((day, n) => analysed(n + 1, day, [{ issueGroupId: AC }])),
  }
}

describe('every response is marked and leaves nothing of a read it may not show', () => {
  it('refuses a reader without the grant before the Inbox side is touched', async () => {
    const h = harness({ grants: [] })

    await expect(h.read({ actor: MANAGER })).rejects.toMatchObject({ code: 'forbidden' })
    expect(h.inboxSearch).not.toHaveBeenCalled()
    expect(h.dataReads()).toEqual([])
  })

  it.each([
    [{ consent: null }, { status: 'disabled' }],
    [{ localDate: null }, { status: 'failed', reason: 'calendar' }],
    [
      { populationFor: () => ({ status: 'policy_unavailable' }) },
      { status: 'failed', reason: 'source' },
    ],
    [
      { populationFor: () => ({ status: 'limit_exceeded' }) },
      { status: 'unknown_total' },
    ],
  ])('answers %j as a marked variant without counts', async (options, expected) => {
    const h = harness(options)

    await expect(h.read()).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      ...expected,
    })
    expect(h.inboxSearch).not.toHaveBeenCalled()
  })

  it('answers scope_changed when the authority will not hold still', async () => {
    const h = harness({ population: [counted(1, '2026-08-18')] })
    h.readMerchantAuthorization
      .mockResolvedValueOnce(consent())
      .mockResolvedValueOnce(consent({ authorizedSourceEpoch: 8 }))
      .mockResolvedValueOnce(consent({ authorizedSourceEpoch: 9 }))

    await expect(h.read(thirtyDays)).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'failed',
      reason: 'scope_changed',
    })
  })
})

describe('the ordered period rules', () => {
  it('states a period with no reviews as known zeroes, with nothing to link', async () => {
    const h = harness()

    const page = recentRows(await h.read(thirtyDays))

    expect(page).toMatchObject({
      contract: GUEST_VOICE_CONTRACT,
      status: 'coverage_only',
      window: '30d',
      inboxSearch: 'permitted',
      seriousConcerns: null,
      allReviewCount: 0,
      latestReviewCount: 0,
      latestReviews: [],
    })
    expect(page.coverage.selected).toEqual({
      ...SELECTED,
      liveReviewCount: 0,
      textReviewCount: 0,
      starOnlyCount: 0,
      breakdown: {
        status: 'known',
        analysedTextReviewCount: 0,
        pendingTextReviewCount: 0,
        unavailableTextReviewCount: 0,
      },
    })
    expect(page.coverage.annual).toEqual({ status: 'below_ten', textReviewCount: 0 })
    expect(h.inboxItemIds).not.toHaveBeenCalled()
  })

  it('counts ratings without a comment and links them on a small Property', async () => {
    const h = harness({
      population: [
        counted(1, '2026-08-10', { hasText: false }),
        counted(2, '2026-08-12', { hasText: false, rating: 3 }),
      ],
    })

    const page = recentRows(await h.read(thirtyDays))

    expect(page.status).toBe('coverage_only')
    expect(page.coverage.selected).toMatchObject({
      liveReviewCount: 2,
      textReviewCount: 0,
      starOnlyCount: 2,
    })
    expect(page.allReviewCount).toBe(2)
    expect(page.latestReviews).toEqual([
      { inboxItemId: itemOf(id(2)), reviewedAt: '2026-08-12', rating: 3, text: null },
      { inboxItemId: itemOf(id(1)), reviewedAt: '2026-08-10', rating: 5, text: null },
    ])
    expect(h.inboxSearch).toHaveBeenCalledTimes(2)
  })

  it('shows proved counts and recent rows while the read is still starting', async () => {
    const h = harness({
      head: 'missing_review_head',
      population: [
        counted(1, '2026-08-10'),
        counted(2, '2026-08-11', { hasText: false }),
      ],
    })

    const page = recentRows(await h.read(thirtyDays))

    expect(page.status).toBe('preparing')
    expect(page.coverage.selected).toMatchObject({
      liveReviewCount: 2,
      textReviewCount: 1,
      breakdown: { status: 'unknown', reason: 'starting' },
    })
    expect(page.latestReviews.map((row) => row.inboxItemId)).toEqual([
      itemOf(id(2)),
      itemOf(id(1)),
    ])
  })

  it('reads one assessed comment without mentions as a small Property with no reports', async () => {
    const h = harness({
      population: [counted(1, '2026-08-10')],
      analysed: [analysed(1, '2026-08-10')],
    })

    const page = recentRows(await h.read(thirtyDays))

    expect(page).toMatchObject({
      status: 'not_enough_reviews',
      seriousConcerns: { items: [], additionalItems: [], groupCount: 0, reviewCount: 0 },
      latestReviewCount: 1,
    })
    expect(page.coverage.selected.breakdown).toMatchObject({ analysedTextReviewCount: 1 })
  })

  it('keeps every serious report of a small Property, a reason without an issue included', async () => {
    const h = harness({
      population: [counted(1, '2026-08-10'), counted(2, '2026-08-11')],
      analysed: [
        analysed(1, '2026-08-10', [], { urgentReason: 'health' }),
        analysed(2, '2026-08-11', [{ issueGroupId: AC }], { urgentReason: 'safety' }),
      ],
    })

    const page = await h.read(thirtyDays)

    if (page.status !== 'not_enough_reviews') throw new Error(page.status)
    expect(page.seriousConcerns).toMatchObject({ groupCount: 2, reviewCount: 2 })
    expect(page.seriousConcerns.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          issueId: null,
          urgentReason: 'health',
          title: 'Reported health concern',
          reviewCount: 1,
          lastReportedLocalDate: '2026-08-10',
        }),
        expect.objectContaining({ issueId: AC, urgentReason: 'safety', reviewCount: 1 }),
      ]),
    )
  })

  it('separates twelve final exclusions from an empty period and links none', async () => {
    const days = Array.from(
      { length: 12 },
      (_, n) => `2026-08-${String(n + 1).padStart(2, '0')}`,
    )
    const h = harness({
      population: days.map((day, n) => counted(n + 1, day)),
      excluded: days.map((day, n) => excluded(n + 1, day)),
    })

    const page = recentRows(await h.read(thirtyDays))

    expect(page).toMatchObject({ status: 'coverage_only', seriousConcerns: null })
    expect(page.coverage.selected.breakdown).toEqual({
      status: 'known',
      analysedTextReviewCount: 0,
      pendingTextReviewCount: 0,
      unavailableTextReviewCount: 12,
    })
    // Twelve comments prove the year: this is not a small Property, so nothing is linked.
    expect(page.coverage.annual).toEqual({ status: 'qualified', textReviewCount: 12 })
    expect(page.latestReviews).toEqual([])
    expect(h.inboxItemIds).not.toHaveBeenCalled()
  })

  it('links nothing when the year cannot prove the Property small', async () => {
    const rows = [counted(1, '2026-08-10'), counted(2, '2026-08-11')]
    const h = harness({
      analysed: [analysed(1, '2026-08-10'), analysed(2, '2026-08-11')],
      populationFor: (request) =>
        request.startLocalDate === SELECTED.startLocalDate
          ? { status: 'complete', reviews: rows, hasEvidenceBeforeStart: false }
          : { status: 'limit_exceeded' },
    })

    const page = recentRows(await h.read(thirtyDays))

    expect(page.status).toBe('not_enough_reviews')
    expect(page.coverage.annual).toEqual({ status: 'unknown' })
    expect(page.coverage.comparison).toEqual({ status: 'not_covered' })
    expect(page.latestReviews).toEqual([])
    expect(h.inboxItemIds).not.toHaveBeenCalled()
  })

  it('keeps proved reports beside a breakdown it cannot know', async () => {
    const h = harness({
      population: [counted(1, '2026-08-10'), counted(2, '2026-08-11', { size: null })],
      analysed: [analysed(1, '2026-08-10', [], { urgentReason: 'health' })],
    })

    const page = await h.read(thirtyDays)

    if (page.status !== 'coverage_only') throw new Error(page.status)
    expect(page.coverage.selected.breakdown).toEqual({
      status: 'unknown',
      reason: 'size_unknown',
    })
    expect(page.seriousConcerns).toMatchObject({ groupCount: 1, coverage: 'partial' })
  })

  it('draws the full page with no example candidates and no lookups', async () => {
    const planners = [
      vi.spyOn(evidence, 'planIssueExamples'),
      vi.spyOn(evidence, 'planConcernExamples'),
      vi.spyOn(evidence, 'planRecentExamples'),
      vi.spyOn(evidence, 'pickEvidenceCandidates'),
      vi.spyOn(evidence, 'pickUrgentEvidenceCandidates'),
    ]
    const h = harness(busyYear())

    const page = await h.read(thirtyDays)

    if (page.status !== 'ready') throw new Error(page.status)
    expect(page.coverage.annual).toEqual({ status: 'qualified', textReviewCount: 10 })
    expect(page.fixFirst.map((card) => card.issueId)).toEqual([AC])
    expect(page).not.toHaveProperty('latestReviews')
    for (const planner of planners) expect(planner).not.toHaveBeenCalled()
    expect(h.inboxItemIds).not.toHaveBeenCalled()
    expect(h.currentSourceMembers).not.toHaveBeenCalled()
    expect(h.inboxSearch).toHaveBeenCalledTimes(1)
  })
})

describe('recent rows follow the reader and the source', () => {
  const small = () => ({
    population: [
      counted(1, '2026-08-10'),
      counted(2, '2026-08-12'),
      counted(3, '2026-08-12'),
      counted(4, '2026-07-30', { hasText: false }),
      counted(5, '2026-07-01'), // before the selection
    ],
    analysed: [analysed(1, '2026-08-10')],
  })

  it('takes the latest local day, then the higher ID, three at most', async () => {
    const planner = vi.spyOn(evidence, 'planRecentExamples')
    const h = harness(small())

    const page = recentRows(await h.read(thirtyDays))

    expect(planner).toHaveBeenCalledTimes(1)

    expect(page.latestReviews.map((row) => row.inboxItemId)).toEqual([
      itemOf(id(3)),
      itemOf(id(2)),
      itemOf(id(1)),
    ])
    expect(page).toMatchObject({ allReviewCount: 4, latestReviewCount: 3 })
    expect(h.inboxItemIds).toHaveBeenCalledWith([id(3), id(2), id(1), id(4)])
  })

  it('keeps the counts and drops every link for a reader who may not search', async () => {
    const h = harness({ ...small(), inboxSearch: 'denied' })

    const page = recentRows(await h.read(thirtyDays))

    expect(page).toMatchObject({
      inboxSearch: 'denied',
      allReviewCount: 4,
      latestReviewCount: 0,
      latestReviews: [],
    })
    expect(h.inboxItemIds).not.toHaveBeenCalled()
    expect(h.inboxSearch).toHaveBeenCalledTimes(1)
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(1)
  })

  it('drops links found for a reader refused while they were looked up', async () => {
    const h = harness(small())
    h.inboxSearch.mockResolvedValueOnce('permitted').mockResolvedValueOnce('denied')

    const page = recentRows(await h.read(thirtyDays))

    expect(h.inboxItemIds).toHaveBeenCalledTimes(1)
    expect(page).toMatchObject({
      inboxSearch: 'denied',
      allReviewCount: 4,
      latestReviewCount: 0,
      latestReviews: [],
    })
  })

  it('reads the membership once more when a row the Inbox opens is no longer the source', async () => {
    const h = harness(small())
    h.currentSourceMembers.mockResolvedValueOnce({
      status: 'checked',
      members: new Set([id(2), id(1)]),
    })

    const page = recentRows(await h.read(thirtyDays))

    // The fresh read's rows, every one confirmed; nothing of the first read is spliced in.
    expect(page.latestReviews.map((row) => row.inboxItemId)).toEqual([
      itemOf(id(3)),
      itemOf(id(2)),
      itemOf(id(1)),
    ])
    expect(page).toMatchObject({ allReviewCount: 4, latestReviewCount: 3 })
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
    expect(h.readInteractiveFacts).toHaveBeenCalledTimes(2)
    expect(h.currentSourceMembers).toHaveBeenCalledTimes(2)
  })

  it('answers scope_changed, with no figure, when the membership moves again', async () => {
    const h = harness(small())
    const moved = { status: 'checked' as const, members: new Set<string>() }
    h.currentSourceMembers.mockResolvedValueOnce(moved).mockResolvedValueOnce(moved)

    await expect(h.read(thirtyDays)).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'failed',
      reason: 'scope_changed',
    })
    // One fresh read per chain: never a third.
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
    expect(h.currentSourceMembers).toHaveBeenCalledTimes(2)
  })

  it('shares the one fresh read with an authority that moved', async () => {
    const h = harness(small())
    // The authority moves once and then holds: only the moved membership is left to refuse.
    h.readMerchantAuthorization
      .mockResolvedValueOnce(consent())
      .mockResolvedValue(consent({ authorizedSourceEpoch: 8 }))
    h.currentSourceMembers
      .mockResolvedValueOnce({
        status: 'checked',
        members: new Set([id(3), id(2), id(1)]),
      })
      .mockResolvedValueOnce({ status: 'checked', members: new Set() })

    await expect(h.read(thirtyDays)).resolves.toEqual({
      contract: GUEST_VOICE_CONTRACT,
      status: 'failed',
      reason: 'scope_changed',
    })
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(2)
  })

  it('reads nothing again for items the reader may not open', async () => {
    const h = harness(small())
    h.inboxItemIds.mockResolvedValueOnce(new Map([[id(3), itemOf(id(3))]]))

    const page = recentRows(await h.read(thirtyDays))

    expect(page).toMatchObject({
      inboxSearch: 'permitted',
      allReviewCount: 4,
      latestReviewCount: 1,
    })
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(1)
  })

  it('reads nothing again when Review cannot confirm the sources, and releases no row', async () => {
    const h = harness(small())
    h.currentSourceMembers.mockResolvedValueOnce({ status: 'read_failed' })

    const page = recentRows(await h.read(thirtyDays))

    expect(page).toMatchObject({
      allReviewCount: 4,
      latestReviewCount: 0,
      latestReviews: [],
    })
    expect(h.readTrendPopulation).toHaveBeenCalledTimes(1)
  })

  it('withholds a refused reader nothing it may see but answers nothing it may not', async () => {
    const h = harness(small())
    h.propertyAccess.mockResolvedValueOnce(['22222222-2222-4222-8222-222222222222'])
    h.propertyAccess.mockResolvedValueOnce([])

    await expect(h.read({ ...thirtyDays, actor: MANAGER })).rejects.toMatchObject({
      code: 'forbidden',
    })
    // The links were looked up before the final gate, but nothing left with them.
    expect(h.inboxItemIds).toHaveBeenCalledTimes(1)
  })
})
