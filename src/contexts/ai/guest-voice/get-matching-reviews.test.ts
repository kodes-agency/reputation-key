import { describe, expect, it, vi } from 'vitest'
import {
  AC,
  END,
  GROUP,
  analysed,
  counted,
  harness,
  id,
  input,
} from './read.test-fixtures'
import {
  createReadGuestVoiceDetail,
  createReadGuestVoiceMatches,
} from './get-detail.server'
import { checkGuestVoiceDetail } from './guest-voice-interactive.contracts'
import { reviewSetRevision } from './guest-voice-interactive-schema.contracts'
import type { GuestVoiceDetailTarget } from './contracts'

const dates = { startLocalDate: '2026-07-22', endLocalDate: END }
const issue = { kind: 'issue', issueId: AC, sense: 'complaint' } as const
const scope = { ...input, range: '30d' as const }
function sample(n: number, skip = 0) {
  const members = Array.from({ length: Math.max(n + 1, 10) }, (_, i) => i + 1)
  return harness({
    population: members.map((i) => counted(i, END)),
    analysed: members.map((i) =>
      analysed(i, END, i > skip && i <= n + skip ? [{}, {}] : [], {
        urgentReason: i <= 2 ? 'health' : i === 3 ? 'safety' : null,
      }),
    ),
    groups: [GROUP],
  })
}
async function request(
  h: ReturnType<typeof sample>,
  target: GuestVoiceDetailTarget = issue,
) {
  const result = await h.detail(target, dates, scope)
  if (result.status !== 'ready' || !result.drawer.reviewSet)
    throw new Error('Missing matching review link')
  h.inboxItemIds.mockClear()
  h.currentSourceMembers.mockClear()
  return {
    ...scope,
    ...dates,
    target,
    links: h.links,
    revision: result.drawer.reviewSet.revision,
  }
}
const readIds = async (ids: readonly string[]) => ids

describe('Reviews Inbox for a Customer voice finding', () => {
  it('keeps the original reports as other health reports arrive, age out or return to analysis', async () => {
    const closed = new Set<string>([id(1)])
    const group = (numbers: number[], today = END) => {
      const day = (i: number) => (i === 1 || i === 4 ? '2026-08-07' : END)
      const h = harness({
        localDate: today,
        population: numbers.map((i) => counted(i, day(i))),
        analysed: numbers.map((i) =>
          analysed(i, day(i), i === 2 ? [{}] : [], {
            urgentReason: 'health',
          }),
        ),
        groups: [GROUP],
      })
      const req = {
        ...scope,
        ...dates,
        dates,
        target: { kind: 'concern', issueId: null, reason: 'health', openOnly: true },
        links: {
          ...h.links,
          openItemIds: (ids: readonly string[]) =>
            h.inboxItemIds(ids.filter((key) => !closed.has(key))),
        },
      } as const
      return { req, deps: h.deps }
    }
    const members = [3, 4, 5, 6, 7, 8, 9]
    const initial = group([1, ...members])
    const detail = await createReadGuestVoiceDetail(initial.deps)(initial.req)
    if (detail.status !== 'ready' || !detail.drawer.reviewSet)
      throw new Error('Missing open report link')
    const selection = detail.drawer.reviewSet
    const read = ({ req, deps }: typeof initial) =>
      createReadGuestVoiceMatches(deps)({ ...req, ...selection }, readIds)
    expect(new Set(await read(group([1, 2, ...members])))).toEqual(
      new Set(members.map(id)),
    )
    closed.add(id(3))
    expect(new Set(await read(group([1, ...members], '2026-08-21')))).toEqual(
      new Set(members.map(id)),
    )
    const tomorrow = group(members, '2026-08-21')
    expect(
      await createReadGuestVoiceMatches(tomorrow.deps)(
        { ...tomorrow.req, ...selection },
        async (_ids, _versions, open) => open,
      ),
    ).toBe(members.length - 1)
    expect(new Set(await read(group(members)))).toEqual(new Set(members.map(id)))
    expect(await read(group([...members, 10]))).toBeNull()
    expect(await read(group(members.slice(1)))).toBeNull()
  })

  it.each([4, 101, 158])(
    'keeps the original open subset of %i reports through partial and final closure',
    async (size) => {
      const numbers = Array.from({ length: size }, (_, i) => i + 1)
      const h = harness({
        population: numbers.map((i) => counted(i, END)),
        analysed: numbers.map((i) => analysed(i, END, [], { urgentReason: 'health' })),
      })
      const closed = new Set<string>([id(2)])
      const req = {
        ...scope,
        ...dates,
        dates,
        target: { kind: 'concern', issueId: null, reason: 'health', openOnly: true },
        links: {
          ...h.links,
          openItemIds: (ids: readonly string[]) =>
            h.inboxItemIds(ids.filter((key) => !closed.has(key))),
        },
      } as const
      const values = new Map<string, string>()
      const reportSelections = {
        status: 'ready',
        get: async (key: string) => values.get(key) ?? null,
        setex: vi.fn(async (key: string, _ttl: number, value: string) =>
          values.set(key, value),
        ),
      }
      const deps = { ...h.deps, reportSelections }
      const detail = await createReadGuestVoiceDetail(deps)(req)
      if (detail.status !== 'ready' || !detail.drawer.reviewSet)
        throw new Error('Missing open report link')
      expect(checkGuestVoiceDetail(detail, req).ok).toBe(true)
      expect(detail.drawer).toMatchObject({ reviewCount: size - 1 })
      const query = { ...req, ...detail.drawer.reviewSet }
      const read = createReadGuestVoiceMatches(deps)
      const expected = new Set(numbers.filter((i) => i !== 2).map(id))
      const legacy = { ...query, revision: query.revision.slice(0, 64) }
      expect(new Set(await read(legacy, readIds))).toEqual(expected)
      expect(query.revision.length).toBeLessThanOrEqual(1732)
      if (size === 158) {
        expect(reportSelections.setex.mock.calls[0]?.[1]).toBeLessThanOrEqual(86_400)
        expect(query.revision).toBe(legacy.revision + '~saved')
        reportSelections.status = 'offline'
        expect(new Set(await read(query, readIds))).toEqual(expected)
        expect(await createReadGuestVoiceDetail(deps)(req)).toMatchObject({
          drawer: { reviewSet: { revision: legacy.revision } },
        })
        reportSelections.status = 'ready'
      }
      const reportCount = async (
        _ids: readonly string[],
        _versions: ReadonlyMap<string, number>,
        open?: number,
      ) => open
      closed.add(id(1))
      expect(reviewSetRevision.safeParse(legacy.revision + '.DQ').success).toBe(false)
      expect(new Set(await read(query, readIds))).toEqual(expected)
      expect(await read(query, reportCount)).toBe(size - 2)
      for (const key of expected) closed.add(key)
      expect(new Set(await read(query, readIds))).toEqual(expected)
      expect(await read(query, reportCount)).toBe(0)
      if (size === 158) {
        values.clear()
        expect(await read(query, readIds)).toBeNull()
      }
      h.currentSourceMembers.mockResolvedValue({ status: 'checked', members: new Set() })
      expect(await read(query, readIds)).toBeNull()
    },
  )

  it('refuses a new revision of the same review even with unchanged issue, date, stars and count', async () => {
    const req = await request(sample(4))
    const numbers = Array.from({ length: 10 }, (_, i) => i + 1)
    const h = harness({
      population: numbers.map((i) =>
        counted(i, END, { sourceRevision: i === 1 ? 2 : 1 }),
      ),
      analysed: numbers.map((i) =>
        analysed(i, END, i <= 4 ? [{}, {}] : [], { sourceRevision: i === 1 ? 2 : 1 }),
      ),
      groups: [GROUP],
    })
    const page = vi.fn(readIds)
    expect(await createReadGuestVoiceMatches(h.deps)(req, page)).toBeNull()
    expect(page).not.toHaveBeenCalled()
  })
  it('reads an Overview finding on its original local dates after midnight through the drawer and Inbox', async () => {
    const days = [dates.startLocalDate, ...Array.from({ length: 10 }, () => END)]
    const h = harness({
      localDate: '2026-08-21',
      population: days.map((day, i) => counted(i + 1, day)),
      analysed: days.map((day, i) => analysed(i + 1, day, i < 4 ? [{}] : [])),
      groups: [GROUP],
    })
    const pin = { ...scope, dates }
    expect(await h.read(pin)).toMatchObject({ coverage: { selected: dates } })
    const detail = await h.detail(issue, dates, pin)
    if (detail.status !== 'ready' || !detail.drawer.reviewSet)
      throw new Error('Missing matching review link')
    expect(detail.drawer.reviewSet).toMatchObject({ pinned: true })
    const req = {
      ...pin,
      ...dates,
      target: issue,
      links: h.links,
      revision: detail.drawer.reviewSet.revision,
    }
    expect(new Set(await createReadGuestVoiceMatches(h.deps)(req, readIds))).toEqual(
      new Set([1, 2, 3, 4].map(id)),
    )
    expect(await h.detail(issue, dates, scope)).toMatchObject({
      status: 'refresh_required',
    })
    expect(
      await h.read({ ...scope, dates: { ...dates, startLocalDate: END } }),
    ).toMatchObject({ status: 'failed' })
    expect(
      await h.read({
        ...scope,
        dates: { startLocalDate: '2026-07-24', endLocalDate: '2026-08-22' },
      }),
    ).toMatchObject({ status: 'failed' })
  })
  it.each([4, 101])(
    'checks all %i members in bounded batches, independent of the three examples',
    async (n) => {
      const h = sample(n)
      const result = await createReadGuestVoiceMatches(h.deps)(await request(h), readIds)
      expect(new Set(result)).toEqual(
        new Set(Array.from({ length: n }, (_, i) => id(i + 1))),
      )
      expect(h.inboxItemIds.mock.calls.map(([ids]) => ids.length)).toEqual(
        n === 4 ? [4] : [100, 1],
      )
      expect(
        h.currentSourceMembers.mock.calls.map(([req]) => req.candidates.length),
      ).toEqual(n === 4 ? [4, 4] : [100, 1, 100, 1])
    },
  )
  it('uses the exact serious reason rather than the priority or the broader issue', async () => {
    const h = sample(4)
    const req = await request(h, { kind: 'concern', issueId: AC, reason: 'health' })
    expect(await createReadGuestVoiceMatches(h.deps)(req, readIds)).toEqual([
      id(1),
      id(2),
    ])
  })
  it('deduplicates a topic across mentions and excludes unrelated reviews', async () => {
    const h = sample(4)
    const req = await request(h, { kind: 'topic', topic: 'facilities_equipment' })
    expect(new Set(await createReadGuestVoiceMatches(h.deps)(req, readIds))).toEqual(
      new Set([id(1), id(2), id(3), id(4)]),
    )
  })
  it('refreshes once and withholds everything when a completed check finds a mismatch', async () => {
    const h = sample(4)
    const req = await request(h)
    h.currentSourceMembers.mockResolvedValue({
      status: 'checked',
      members: new Set([id(1)]),
    })
    const page = vi.fn(readIds)
    expect(await createReadGuestVoiceMatches(h.deps)(req, page)).toBeNull()
    expect(h.currentSourceMembers).toHaveBeenCalledTimes(2)
    expect(page).not.toHaveBeenCalled()
  })
  it.each(['before', 'after'] as const)(
    'withholds the page on an unavailable source %s reading the Inbox and accepts a retry',
    async (when) => {
      const h = sample(4)
      const req = await request(h)
      const read = createReadGuestVoiceMatches(h.deps)
      const outage = () =>
        h.currentSourceMembers.mockResolvedValueOnce({ status: 'read_failed' })
      if (when === 'before') outage()
      const page = vi.fn(async (ids: readonly string[]) => {
        outage()
        return ids
      })
      await expect(read(req, page)).rejects.toMatchObject({
        _tag: 'AiError',
        code: 'source_unavailable',
      })
      expect(page).toHaveBeenCalledTimes(when === 'before' ? 0 : 1)
      await expect(read(req, readIds)).resolves.toHaveLength(4)
    },
  )
  it('discards a page if a review changes while Inbox reads its live text', async () => {
    const h = sample(101)
    const req = await request(h)
    const page = vi.fn(async () => {
      h.currentSourceMembers.mockImplementation(async ({ candidates }) => ({
        status: 'checked' as const,
        members: new Set(
          candidates.map((c) => c.reviewId).filter((value) => value !== id(101)),
        ),
      }))
      return 'new text under the same review ID'
    })
    expect(await createReadGuestVoiceMatches(h.deps)(req, page)).toBeNull()
    expect(page).toHaveBeenCalledTimes(1)
  })
  it('refuses yesterday’s link after local midnight even if the same reviews still count', async () => {
    const h = sample(4)
    const req = await request(h)
    const page = vi.fn(readIds)
    h.resolveLocalDate.mockResolvedValue('2026-08-21')
    expect(await createReadGuestVoiceMatches(h.deps)(req, page)).toBeNull()
    expect(page).not.toHaveBeenCalled()
    expect(h.inboxItemIds).not.toHaveBeenCalled()
    expect(h.currentSourceMembers).not.toHaveBeenCalled()
  })
  it('refuses replacements even if the new set has the same size', async () => {
    const req = await request(sample(4))
    const page = vi.fn(readIds)
    expect(await createReadGuestVoiceMatches(sample(4, 1).deps)(req, page)).toBeNull()
    expect(page).not.toHaveBeenCalled()
  })
  it('checks again when paging and refuses the entire page if one item is no longer available', async () => {
    const h = sample(101)
    const req = await request(h)
    const page = vi.fn(readIds)
    const read = createReadGuestVoiceMatches(h.deps)
    expect(await read(req, page)).toHaveLength(101)
    h.inboxItemIds.mockImplementation(
      async (ids) =>
        new Map(
          ids.filter((review) => review !== id(101)).map((review) => [review, review]),
        ),
    )
    expect(await read(req, page)).toBeNull()
    expect(page).toHaveBeenCalledTimes(1)
  })
  it('withholds the result if the group changes or its reader loses access', async () => {
    const h = sample(4)
    const req = await request(h)
    const page = vi.fn(readIds)
    expect(await createReadGuestVoiceMatches(sample(5).deps)(req, page)).toBeNull()
    h.inboxSearch.mockResolvedValueOnce('permitted').mockResolvedValue('denied')
    await expect(createReadGuestVoiceMatches(h.deps)(req, page)).rejects.toMatchObject({
      _tag: 'AiError',
      code: 'forbidden',
    })
    expect(page).not.toHaveBeenCalled()
  })
})
