import { describe, expect, it, vi } from 'vitest'
import {
  NO_EXAMPLES,
  type ExampleCandidate,
  type ExamplePlan,
} from '../application/read-models/guest-voice-v2-evidence'
import {
  GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT,
  resolveExamples,
  type ExampleReaders,
  type ExampleSourceCheck,
  type ExpectedSource,
} from './guest-voice-v2-resolve.server'

const SOURCE = { sourceEpoch: 7, timezone: 'Europe/Sofia' }

const reviewIdOf = (n: number) => `review-${String(n).padStart(3, '0')}`

/** The member as the read counted it; `displayRank` defaults to its plan position. */
function candidate(n: number, over: Partial<ExampleCandidate> = {}): ExampleCandidate {
  return {
    reviewId: reviewIdOf(n),
    sourceRevision: 1,
    analysisSequence: n,
    localDate: `2026-10-${String((n % 28) + 1).padStart(2, '0')}`,
    rating: 2,
    displayRank: n,
    ...over,
  }
}

const planOf = (...candidates: readonly ExampleCandidate[]): ExamplePlan => ({
  candidates,
})

function expected(entry: ExampleCandidate): ExpectedSource {
  return {
    reviewId: entry.reviewId,
    sourceRevision: entry.sourceRevision,
    analysisSequence: entry.analysisSequence,
    localDate: entry.localDate,
    rating: entry.rating,
  }
}

/**
 * The Inbox and Review as one reader sees them: the items it may open, and each review's
 * current source. Review confirms a member only when every expected field still holds.
 */
type World = {
  items: Map<string, string>
  sources: Map<string, ExpectedSource>
  check?: Exclude<ExampleSourceCheck['status'], 'checked'>
}

function worldOf(
  candidates: readonly ExampleCandidate[],
  over: Partial<World> = {},
): World {
  return {
    items: new Map(candidates.map((entry) => [entry.reviewId, `item-${entry.reviewId}`])),
    sources: new Map(candidates.map((entry) => [entry.reviewId, expected(entry)])),
    ...over,
  }
}

function readersOf(world: World, afterInbox: () => void = () => {}) {
  const inboxItemIds = vi.fn(async (reviewIds: readonly string[]) => {
    const answer = new Map(
      [...world.items].filter(([reviewId]) => reviewIds.includes(reviewId)),
    )
    afterInbox()
    return answer
  })
  const currentSourceMembers = vi.fn(
    async (
      request: Parameters<ExampleReaders['currentSourceMembers']>[0],
    ): Promise<ExampleSourceCheck> => {
      if (world.check !== undefined) return { status: world.check }
      const members = request.candidates.filter((entry) => {
        const current = world.sources.get(entry.reviewId)
        return current !== undefined && JSON.stringify(current) === JSON.stringify(entry)
      })
      return { status: 'checked', members: new Set(members.map((m) => m.reviewId)) }
    },
  )
  return { inboxItemIds, currentSourceMembers }
}

const itemsOf = (examples: readonly Readonly<{ inboxItemId: string }>[]) =>
  examples.map((example) => example.inboxItemId)

describe('resolveExamples', () => {
  it('asks nothing for an empty plan', async () => {
    const readers = readersOf(worldOf([]))

    const resolved = await resolveExamples(planOf(), SOURCE, readers)

    expect(resolved).toEqual(NO_EXAMPLES)
    expect(readers.inboxItemIds).not.toHaveBeenCalled()
    expect(readers.currentSourceMembers).not.toHaveBeenCalled()
  })

  it('asks once about each member, keeping its first place in the plan', async () => {
    const [a, b, c] = [candidate(1), candidate(2), candidate(3)] as const
    const readers = readersOf(worldOf([a, b, c]))

    const resolved = await resolveExamples(planOf(b, a, b, c, a), SOURCE, readers)

    expect(readers.inboxItemIds).toHaveBeenCalledOnce()
    expect(readers.inboxItemIds).toHaveBeenCalledWith([b, a, c].map((e) => e.reviewId))
    expect(readers.currentSourceMembers).toHaveBeenCalledOnce()
    expect(readers.currentSourceMembers).toHaveBeenCalledWith({
      ...SOURCE,
      candidates: [b, a, c].map(expected),
    })
    expect(resolved).toMatchObject({ checkedCount: 3, deniedCount: 0, movedCount: 0 })
  })

  it('confirms the sources of openable members only, and skips Review when none opens', async () => {
    const members = [candidate(1), candidate(2)]
    const readers = readersOf(worldOf(members, { items: new Map() }))

    const resolved = await resolveExamples(planOf(...members), SOURCE, readers)

    expect(readers.currentSourceMembers).not.toHaveBeenCalled()
    expect(resolved).toEqual({
      examples: [],
      sourceCheck: 'not_needed',
      checkedCount: 2,
      deniedCount: 2,
      movedCount: 0,
      uncheckedCount: 0,
    })
  })

  it('ignores Inbox pairs nobody asked for', async () => {
    const asked = candidate(1)
    const readers = readersOf(worldOf([asked]))
    readers.inboxItemIds.mockResolvedValueOnce(
      new Map([
        [asked.reviewId, 'item-asked'],
        [reviewIdOf(99), 'item-unexpected'],
      ]),
    )

    const resolved = await resolveExamples(planOf(asked), SOURCE, readers)

    expect(readers.currentSourceMembers).toHaveBeenCalledWith({
      ...SOURCE,
      candidates: [expected(asked)],
    })
    expect(itemsOf(resolved.examples)).toEqual(['item-asked'])
  })

  it('tells a denied item from a moved source, and keeps every count', async () => {
    const [denied, moved, kept] = [candidate(1), candidate(2), candidate(3)] as const
    const world = worldOf([denied, moved, kept])
    world.items.delete(denied.reviewId)
    world.sources.set(moved.reviewId, { ...expected(moved), sourceRevision: 2 })

    const resolved = await resolveExamples(
      planOf(denied, moved, kept),
      SOURCE,
      readersOf(world),
    )

    expect(resolved).toEqual({
      examples: [
        { inboxItemId: `item-${kept.reviewId}`, localDate: kept.localDate, rating: 2 },
      ],
      sourceCheck: 'checked',
      checkedCount: 3,
      deniedCount: 1,
      movedCount: 1,
      uncheckedCount: 0,
    })
  })

  it('drops the link, day and stars together when the source moves between the lookups', async () => {
    const moving = candidate(1, { rating: 1, localDate: '2026-10-30' })
    const staying = candidate(2, { rating: 4, localDate: '2026-10-02' })
    const world = worldOf([moving, staying])
    // The Inbox still answers with the item; the review is edited before Review is asked.
    const readers = readersOf(world, () => {
      world.sources.set(moving.reviewId, {
        ...expected(moving),
        sourceRevision: 2,
        rating: 5,
        localDate: '2026-10-31',
      })
    })

    const resolved = await resolveExamples(planOf(moving, staying), SOURCE, readers)

    expect(resolved.examples).toEqual([
      { inboxItemId: `item-${staying.reviewId}`, localDate: '2026-10-02', rating: 4 },
    ])
    expect(resolved).toMatchObject({ deniedCount: 0, movedCount: 1 })
    const shown = JSON.stringify(resolved.examples)
    for (const trace of [
      moving.reviewId,
      '2026-10-30',
      '2026-10-31',
      '"rating":1',
      '"rating":5',
    ]) {
      expect(shown).not.toContain(trace)
    }
  })

  it('releases nothing when Review cannot confirm the sources', async () => {
    for (const check of ['read_failed', 'invalid_request'] as const) {
      const members = [candidate(1), candidate(2)]

      const resolved = await resolveExamples(
        planOf(...members),
        SOURCE,
        readersOf(worldOf(members, { check })),
      )

      expect(resolved).toMatchObject({
        examples: [],
        sourceCheck: 'failed',
        checkedCount: 2,
        deniedCount: 0,
        movedCount: 0,
      })
    }
  })

  it('keeps the first three confirmed members of the plan, shown in display order', async () => {
    // Reserved members first (display ranks 2, 4, 1), then the fill in display order.
    const reserved = [
      candidate(1, { displayRank: 2 }),
      candidate(2, { displayRank: 4 }),
      candidate(3, { displayRank: 1 }),
    ]
    const fill = [candidate(4, { displayRank: 0 }), candidate(5, { displayRank: 3 })]
    const members = [...reserved, ...fill]

    const full = await resolveExamples(
      planOf(...members),
      SOURCE,
      readersOf(worldOf(members)),
    )
    const world = worldOf(members)
    world.items.delete(reviewIdOf(2))
    const vacancy = await resolveExamples(planOf(...members), SOURCE, readersOf(world))

    expect(itemsOf(full.examples)).toEqual([3, 1, 2].map((n) => `item-${reviewIdOf(n)}`))
    expect(itemsOf(vacancy.examples)).toEqual(
      [4, 3, 1].map((n) => `item-${reviewIdOf(n)}`),
    )
  })

  it('never gives two members the same Inbox item', async () => {
    const members = [candidate(1), candidate(2)]
    const world = worldOf(members)
    world.items.set(reviewIdOf(2), `item-${reviewIdOf(1)}`)

    const resolved = await resolveExamples(planOf(...members), SOURCE, readersOf(world))

    expect(itemsOf(resolved.examples)).toEqual([`item-${reviewIdOf(1)}`])
    expect(resolved.deniedCount).toBe(1)
  })

  it('asks about exactly 100 members in one call each', async () => {
    const members = Array.from({ length: 100 }, (_, i) => candidate(i + 1))
    const readers = readersOf(worldOf(members))

    const resolved = await resolveExamples(planOf(...members), SOURCE, readers)

    expect(GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT).toBe(100)
    expect(readers.inboxItemIds.mock.calls[0]?.[0]).toHaveLength(100)
    expect(readers.currentSourceMembers.mock.calls[0]?.[0].candidates).toHaveLength(100)
    expect(resolved).toMatchObject({ checkedCount: 100, uncheckedCount: 0 })
    expect(resolved.examples).toHaveLength(3)
  })

  it('leaves the 101st member unasked, and assumes nothing about it', async () => {
    const members = Array.from({ length: 101 }, (_, i) => candidate(i + 1))
    // Only the member past the limit could have been opened.
    const world = worldOf(members, { items: new Map([[reviewIdOf(101), 'item-tail']]) })
    const readers = readersOf(world)

    const resolved = await resolveExamples(planOf(...members), SOURCE, readers)

    expect(readers.inboxItemIds).toHaveBeenCalledOnce()
    expect(readers.inboxItemIds.mock.calls[0]?.[0]).not.toContain(reviewIdOf(101))
    expect(readers.currentSourceMembers).not.toHaveBeenCalled()
    expect(resolved).toEqual({
      examples: [],
      sourceCheck: 'not_needed',
      checkedCount: 100,
      deniedCount: 100,
      movedCount: 0,
      uncheckedCount: 1,
    })
  })

  it('reads no review words: the readers are asked for items and sources alone', async () => {
    const members = [candidate(1), candidate(2)]
    const touched = new Set<PropertyKey>()
    const readers = new Proxy(readersOf(worldOf(members)), {
      get(target, property, receiver) {
        touched.add(property)
        return Reflect.get(target, property, receiver)
      },
    })

    const resolved = await resolveExamples(planOf(...members), SOURCE, readers)

    expect([...touched].sort()).toEqual(['currentSourceMembers', 'inboxItemIds'])
    for (const example of resolved.examples) {
      expect(Object.keys(example).sort()).toEqual(['inboxItemId', 'localDate', 'rating'])
    }
  })

  it('lets an Inbox or Review failure reach the caller', async () => {
    const members = [candidate(1)]
    const inboxDown = readersOf(worldOf(members))
    inboxDown.inboxItemIds.mockRejectedValueOnce(new Error('inbox down'))
    const reviewDown = readersOf(worldOf(members))
    reviewDown.currentSourceMembers.mockRejectedValueOnce(new Error('review down'))

    await expect(resolveExamples(planOf(...members), SOURCE, inboxDown)).rejects.toThrow(
      'inbox down',
    )
    await expect(resolveExamples(planOf(...members), SOURCE, reviewDown)).rejects.toThrow(
      'review down',
    )
  })
})
