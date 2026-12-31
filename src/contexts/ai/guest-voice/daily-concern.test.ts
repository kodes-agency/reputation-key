import { describe, expect, it, vi } from 'vitest'
import {
  createReadGuestVoiceDetail,
  createReadGuestVoiceMatches,
} from './get-detail.server'
import { createReadGuestVoiceV2 } from './get-guest-voice.server'
import {
  detailAgreesWithPage,
  checkGuestVoiceDetail,
  guestVoiceSchedule,
  withoutInboxSearch,
  checkGuestVoicePage,
} from './guest-voice-interactive.contracts'
import { analysed, counted, END, harness, id, input, itemOf } from './read.test-fixtures'

function reports(days: string[], closed: number[] = []) {
  const h = harness({
    population: days.map((day, i) => counted(i + 1, day)),
    analysed: days.map((day, i) => analysed(i + 1, day, [], { urgentReason: 'health' })),
  })
  const openItemIds = vi.fn(
    async (ids: readonly string[]) =>
      new Map(
        ids
          .filter((key) => !closed.some((i) => id(i) === key))
          .map((key) => [key, itemOf(key)]),
      ),
  )
  const read = () =>
    createReadGuestVoiceV2(h.deps)({ ...input, links: { ...h.links, openItemIds } })
  return { ...h, openItemIds, read }
}
async function openRequest(h: ReturnType<typeof reports>) {
  const page = await h.read()
  if (!('coverage' in page)) throw new Error('Expected the report period')
  const { startLocalDate, endLocalDate } = page.coverage.selected
  const request = {
    ...input,
    range: page.window,
    dates: { startLocalDate, endLocalDate },
    startLocalDate,
    endLocalDate,
    target: { kind: 'concern', issueId: null, reason: 'health', openOnly: true },
    links: { ...h.links, openItemIds: h.openItemIds },
  } as const
  return { page, request }
}

describe('the open work in a daily brief', () => {
  it.each([
    ['2025-09-20', false, null],
    ['2026-08-06', false, null],
    ['2026-08-07', false, 'unavailable'],
    ['2026-08-13', null, 'unavailable'],
    ['2026-08-06', true, null],
    [END, true, 'checking'],
  ] as const)(
    'checks the last 14 days when a comment on %s has size eligibility %s',
    async (day, size, expected) => {
      const h = harness({
        population: [counted(1, END), counted(2, day, { size })],
        analysed: [analysed(1, END)],
      })
      const openItemIds = vi.fn(async () => new Map<string, string>())
      const page = await createReadGuestVoiceV2(h.deps)({
        ...input,
        links: { ...h.links, openItemIds },
      })
      expect(page).toMatchObject({
        coverage: { selected: { textReviewCount: 2 } },
        dailyConcern: expected,
      })
      expect(checkGuestVoicePage(page, input)).toMatchObject({ ok: true })
      expect(openItemIds).not.toHaveBeenCalled()
    },
  )
  it('still rechecks recent pending work if an old comment has an unknown classification', async () => {
    const h = harness({
      population: [counted(1, '2026-08-06', { size: null }), counted(2, END)],
    })
    const page = await h.read()
    expect(page).toMatchObject({
      status: 'coverage_only',
      coverage: { selected: { breakdown: { status: 'unknown' } } },
      dailyConcern: 'checking',
    })
    expect(checkGuestVoicePage(page, input)).toMatchObject({ ok: true })
    expect(guestVoiceSchedule(page)).toBe('poll')
  })

  it('keeps an empty fortnight quiet while an older comment remains unavailable', async () => {
    const h = harness({ population: [counted(1, '2026-08-06', { size: false })] })
    const page = await h.read()
    expect(page).toMatchObject({
      status: 'coverage_only',
      seriousConcerns: null,
      coverage: { selected: { breakdown: { unavailableTextReviewCount: 1 } } },
      dailyConcern: null,
    })
    expect(checkGuestVoicePage(page, input)).toMatchObject({ ok: true })
    expect(checkGuestVoicePage(page, { ...input, range: '365d' })).toMatchObject({
      ok: false,
    })
    expect(
      checkGuestVoicePage({ ...page, dailyConcern: 'checking' }, input),
    ).toMatchObject({ ok: false })
    expect(withoutInboxSearch(page)).not.toHaveProperty('dailyConcern')
  })
  it('only counts current open reports from today and the preceding 13 local days, keeping the full historical count', async () => {
    const h = reports(['2026-08-06', '2026-08-07', '2026-08-19', END], [3])
    const page = await h.read()
    expect(page).toMatchObject({
      seriousConcerns: { reviewCount: 4 },
      dailyConcern: { openCount: 2, lastLocalDate: END },
    })
    expect(h.openItemIds).toHaveBeenCalledTimes(1)
    expect(h.openItemIds.mock.calls[0]?.[0]).not.toContain(id(1))
    expect(withoutInboxSearch(page)).not.toHaveProperty('dailyConcern')
    expect(
      checkGuestVoicePage(page, { propertyId: input.propertyId, range: 'auto' }),
    ).toMatchObject({ ok: true })
  })
  it('opens only the two reports counted today and rechecks the handling cycles on every page', async () => {
    const closed = [3]
    const h = reports(['2026-08-06', '2026-08-07', '2026-08-19', END], closed)
    const { page, request } = await openRequest(h)
    const detail = await createReadGuestVoiceDetail(h.deps)(request)
    expect(detail).toMatchObject({
      status: 'ready',
      drawer: { reviewCount: 2, target: request.target },
    })
    if (detail.status !== 'ready' || !detail.drawer.reviewSet)
      throw new Error('Missing open report link')
    expect(checkGuestVoiceDetail(detail, request).ok).toBe(true)
    expect(detailAgreesWithPage(page, detail)).toBe(true)
    expect(withoutInboxSearch(detail)).toMatchObject({
      status: 'not_found',
      inboxSearch: 'denied',
    })
    const historical = {
      ...request,
      target: { kind: 'concern', issueId: null, reason: 'health' },
    } as const
    expect(checkGuestVoiceDetail(detail, historical).ok).toBe(false)
    expect(await createReadGuestVoiceDetail(h.deps)(historical)).toMatchObject({
      status: 'ready',
      drawer: { reviewCount: 4 },
    })
    const read = createReadGuestVoiceMatches(h.deps)
    const inbox = vi.fn(async (ids: readonly string[]) => ids)
    const query = { ...request, ...detail.drawer.reviewSet }
    expect(new Set(await read(query, inbox))).toEqual(new Set([id(2), id(4)]))
    // A closure and a reopening during the Inbox read leave the count intact.
    inbox.mockImplementationOnce(async (ids) => {
      closed[0] = 2
      return ids
    })
    expect(await read(query, inbox)).toBeNull()
    expect(await read(query, inbox)).toBeNull()
    expect(inbox).toHaveBeenCalledTimes(2)
  })
  it('withdraws a report that closes while the drawer resolves its examples', async () => {
    const closed: number[] = []
    const h = reports([END], closed)
    const { request } = await openRequest(h)
    h.inboxItemIds.mockImplementationOnce(async (ids) => {
      closed.push(1)
      return new Map(ids.map((key) => [key, itemOf(key)]))
    })
    const detail = createReadGuestVoiceDetail(h.deps)
    expect(await detail(request)).toMatchObject({ status: 'refresh_required' })
    expect(await detail(request)).toMatchObject({ status: 'not_found' })
    h.openItemIds.mockClear()
    h.inboxSearch.mockResolvedValue('denied')
    expect(await detail(request)).toMatchObject({
      status: 'not_found',
      inboxSearch: 'denied',
    })
    expect(h.openItemIds).not.toHaveBeenCalled()
  })
  it('withholds an open report on a source outage and retries the same selection', async () => {
    const h = reports([END])
    const { request } = await openRequest(h)
    const detail = await createReadGuestVoiceDetail(h.deps)(request)
    if (detail.status !== 'ready' || !detail.drawer.reviewSet)
      throw new Error('Missing open report link')
    const read = createReadGuestVoiceMatches(h.deps)
    const query = { ...request, ...detail.drawer.reviewSet }
    const page = vi.fn(async (ids: readonly string[]) => ids)
    const failure = { _tag: 'AiError', code: 'source_unavailable' }
    h.currentSourceMembers.mockResolvedValueOnce({ status: 'read_failed' })
    await expect(read(query, page)).rejects.toMatchObject(failure)
    expect(page).not.toHaveBeenCalled()
    page.mockImplementationOnce(async (ids) => {
      h.currentSourceMembers.mockResolvedValueOnce({ status: 'read_failed' })
      return ids
    })
    await expect(read(query, page)).rejects.toMatchObject(failure)
    await expect(read(query, page)).resolves.toEqual([id(1)])
  })
  it('does not extend the fourteen-day limit when opening a saved period after midnight', async () => {
    const h = reports(['2026-08-07', END])
    const { page, request } = await openRequest(h)
    expect(page).toMatchObject({ dailyConcern: { openCount: 2 } })
    h.resolveLocalDate.mockResolvedValue('2026-08-21')
    const detail = await createReadGuestVoiceDetail(h.deps)(request)
    expect(detail).toMatchObject({
      status: 'ready',
      drawer: { reviewCount: 1, lastReportedLocalDate: END },
    })
  })
  it('releases the lead once closed or fourteen days old', async () => {
    const h = reports(['2026-08-06', END], [2])
    expect(await h.read()).toMatchObject({
      seriousConcerns: { reviewCount: 2 },
      dailyConcern: null,
    })
  })
  it('keeps Inbox lookups behind the reader permission', async () => {
    const h = reports([END])
    h.inboxSearch.mockResolvedValue('denied')
    expect(await h.read()).not.toHaveProperty('dailyConcern')
    expect(h.openItemIds).not.toHaveBeenCalled()
  })
  it('never promotes stale evidence or a partial count', async () => {
    const h = reports(Array.from({ length: 101 }, () => END))
    h.currentSourceMembers.mockResolvedValue({ status: 'read_failed' })
    expect(await h.read()).toMatchObject({ status: 'ready', dailyConcern: 'unavailable' })
    expect(h.openItemIds.mock.calls.every(([ids]) => ids.length <= 100)).toBe(true)
  })
  it('uses the entire group beyond the first batch and the example limit', async () => {
    const h = reports(Array.from({ length: 101 }, () => END))
    expect(await h.read()).toMatchObject({ dailyConcern: { openCount: 101 } })
    expect(h.openItemIds.mock.calls.map(([ids]) => ids.length)).toEqual([100, 1])
  })
})
