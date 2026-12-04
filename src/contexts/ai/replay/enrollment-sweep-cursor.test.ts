import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createEnrollmentSweepCursor,
  PREVIOUS_READ_WAIT_MS,
} from './enrollment-sweep-cursor.server'

const BATCH = 3

type Row = Readonly<{ id: string }>

/** Rows keyed in visiting order; `after` resumes strictly after that id. */
function fakeList(ids: ReadonlyArray<string>) {
  const calls: Array<string | null> = []
  const list = async (
    limit: number,
    after: string | null,
  ): Promise<ReadonlyArray<Row>> => {
    calls.push(after)
    const start = after === null ? 0 : ids.indexOf(after) + 1
    return ids.slice(start, start + limit).map((id) => ({ id }))
  }
  return { list, calls }
}

async function visitedOverSweeps(
  ids: ReadonlyArray<string>,
  sweeps: number,
): Promise<ReadonlyArray<ReadonlyArray<string>>> {
  const { list } = fakeList(ids)
  const cursor = createEnrollmentSweepCursor(list, BATCH)
  const visited: Array<ReadonlyArray<string>> = []
  for (let sweep = 0; sweep < sweeps; sweep += 1) {
    visited.push((await cursor.nextPage()).map((row) => row.id))
  }
  return visited
}

describe('enrollment sweep cursor', () => {
  it('starts at the oldest enrollment and resumes after the last one visited', async () => {
    const visited = await visitedOverSweeps(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 2)
    expect(visited).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
    ])
  })

  it('resumes after the last visited head when the tail of a page is given back', async () => {
    const { list } = fakeList(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    const cursor = createEnrollmentSweepCursor(list, BATCH)

    const first = await cursor.nextPage()
    cursor.giveBack(first, 1)
    expect((await cursor.nextPage()).map((row) => row.id)).toEqual(['b', 'c', 'd'])
  })

  it('resumes from where the page started when none of it was visited', async () => {
    const { list } = fakeList(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    const cursor = createEnrollmentSweepCursor(list, BATCH)

    await cursor.nextPage()
    const second = await cursor.nextPage()
    cursor.giveBack(second, 0)
    expect((await cursor.nextPage()).map((row) => row.id)).toEqual(['d', 'e', 'f'])
  })

  it('wraps to the start after a short page', async () => {
    const visited = await visitedOverSweeps(['a', 'b', 'c', 'd', 'e'], 3)
    expect(visited).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e'],
      ['a', 'b', 'c'],
    ])
  })

  it('wraps in the same sweep when the cursor sits at the end of an exact multiple', async () => {
    const visited = await visitedOverSweeps(['a', 'b', 'c', 'd', 'e', 'f'], 3)
    expect(visited).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
      ['a', 'b', 'c'],
    ])
  })

  it('visits every enrollment within ceil(n / batch) sweeps', async () => {
    const ids = Array.from(
      { length: 11 },
      (_, index) => `e${String(index).padStart(2, '0')}`,
    )
    const visited = await visitedOverSweeps(ids, Math.ceil(ids.length / BATCH))
    expect(new Set(visited.flat())).toEqual(new Set(ids))
  })

  it('restarts from the oldest when the resume point no longer exists', async () => {
    const { list } = fakeList(['a', 'b', 'c', 'd'])
    // The store answers an unknown resume point with an empty page.
    const cursor = createEnrollmentSweepCursor(
      async (limit, after) => (after === null ? list(limit, null) : []),
      BATCH,
    )
    await cursor.nextPage()
    expect((await cursor.nextPage()).map((row) => row.id)).toEqual(['a', 'b', 'c'])
  })

  it('returns an empty page when nothing is actionable', async () => {
    const { list } = fakeList([])
    const cursor = createEnrollmentSweepCursor(list, BATCH)
    expect(await cursor.nextPage()).toEqual([])
    expect(await cursor.nextPage()).toEqual([])
  })

  it('keeps the resume point when the list throws', async () => {
    let fail = false
    const { list } = fakeList(['a', 'b', 'c', 'd'])
    const cursor = createEnrollmentSweepCursor(async (limit, after) => {
      if (fail) throw new Error('database unavailable')
      return list(limit, after)
    }, BATCH)
    await cursor.nextPage()
    fail = true
    await expect(cursor.nextPage()).rejects.toThrow('database unavailable')
    fail = false
    expect((await cursor.nextPage()).map((row) => row.id)).toEqual(['d'])
  })

  it('gives overlapping calls successive pages and never moves the resume point back', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    const releases: Array<() => void> = []
    const { list } = fakeList(ids)
    // Every read waits to be released, so both calls are in flight together.
    const cursor = createEnrollmentSweepCursor(async (limit, after) => {
      await new Promise<void>((resolve) => releases.push(resolve))
      return list(limit, after)
    }, BATCH)

    const first = cursor.nextPage()
    const second = cursor.nextPage()
    // Release reads as they are issued, newest first, to provoke reordering.
    for (let spin = 0; spin < 20; spin += 1) {
      await Promise.resolve()
      releases
        .splice(0)
        .reverse()
        .forEach((release) => release())
    }
    expect((await first).map((row) => row.id)).toEqual(['a', 'b', 'c'])
    expect((await second).map((row) => row.id)).toEqual(['d', 'e', 'f'])

    const third = cursor.nextPage()
    for (let spin = 0; spin < 20; spin += 1) {
      await Promise.resolve()
      releases.splice(0).forEach((release) => release())
    }
    expect((await third).map((row) => row.id)).toEqual(['g'])
  })

  it('lets the next call run after an overlapping call failed', async () => {
    let reads = 0
    const { list } = fakeList(['a', 'b', 'c', 'd'])
    const cursor = createEnrollmentSweepCursor(async (limit, after) => {
      reads += 1
      if (reads === 1) throw new Error('database unavailable')
      return list(limit, after)
    }, BATCH)
    const failed = cursor.nextPage()
    const queued = cursor.nextPage()
    await expect(failed).rejects.toThrow('database unavailable')
    expect((await queued).map((row) => row.id)).toEqual(['a', 'b', 'c'])
  })

  describe('a read that never settles', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('stops blocking later calls after the wait bound', async () => {
      vi.useFakeTimers()
      const { list } = fakeList(['a', 'b', 'c', 'd'])
      let reads = 0
      const cursor = createEnrollmentSweepCursor(async (limit, after) => {
        reads += 1
        if (reads === 1) return new Promise<ReadonlyArray<Row>>(() => undefined)
        return list(limit, after)
      }, BATCH)
      void cursor.nextPage()
      const next = cursor.nextPage()
      await vi.advanceTimersByTimeAsync(PREVIOUS_READ_WAIT_MS - 1)
      expect(reads).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect((await next).map((row) => row.id)).toEqual(['a', 'b', 'c'])
    })

    it('does not move the resume point when the stale read settles late', async () => {
      vi.useFakeTimers()
      const { list } = fakeList(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
      let release: (() => void) | undefined
      let reads = 0
      const cursor = createEnrollmentSweepCursor(async (limit, after) => {
        reads += 1
        if (reads === 1) {
          await new Promise<void>((resolve) => {
            release = resolve
          })
        }
        return list(limit, after)
      }, BATCH)
      const stale = cursor.nextPage()
      const next = cursor.nextPage()
      await vi.advanceTimersByTimeAsync(PREVIOUS_READ_WAIT_MS)
      expect((await next).map((row) => row.id)).toEqual(['a', 'b', 'c'])
      release?.()
      expect((await stale).map((row) => row.id)).toEqual(['a', 'b', 'c'])
      const after = cursor.nextPage()
      await vi.advanceTimersByTimeAsync(0)
      expect((await after).map((row) => row.id)).toEqual(['d', 'e', 'f'])
    })
  })
})
