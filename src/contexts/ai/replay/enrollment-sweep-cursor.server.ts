/**
 * Rotation for the enrollment sweep.
 *
 * A running enrollment stays actionable for hours, so a sweep that always read
 * the oldest page would visit the same enrollments every tick and never reach a
 * later Organization's. The cursor resumes after the last enrollment visited
 * and wraps to the oldest when a page comes back short, so every actionable
 * enrollment is visited within ceil(n / batch) ticks.
 *
 * The resume point lives in this process only, by design. A restart loses it
 * and restarts the rotation from the oldest enrollment, which is what the sweep
 * did before; several workers each rotate on their own, so they may visit the
 * same enrollments. Both are accepted: a visit is idempotent.
 *
 * Ticks can overlap in one process (queue concurrency above one, a sweep
 * running longer than its recurrence). Calls are therefore serialised: each
 * waits for the previous one to settle, so overlapping ticks take successive
 * pages and the resume point never moves backwards.
 *
 * The wait is bounded. The pool sets no query timeout, so a read that hangs
 * would otherwise block every later sweep in the process until restart. After
 * PREVIOUS_READ_WAIT_MS the chain stops waiting and the next call proceeds. A
 * read that settles after being overtaken still returns its page to its own
 * caller but does not move the resume point.
 */

/** How long a call waits on the previous read; well under the job's 300 s deadline. */
export const PREVIOUS_READ_WAIT_MS = 30_000

export type EnrollmentSweepCursor<Head extends Readonly<{ id: string }>> = Readonly<{
  /** The next page to visit; advances the resume point. */
  nextPage: () => Promise<ReadonlyArray<Head>>
  /**
   * Gives back the unvisited tail of a page the sweep stopped part-way through,
   * so the resume point sits after the last head actually visited (or where it
   * was before the page when none was). Ignored if a newer read has moved it.
   */
  giveBack: (page: ReadonlyArray<Head>, visited: number) => void
}>

export function createEnrollmentSweepCursor<Head extends Readonly<{ id: string }>>(
  list: (limit: number, after: string | null) => Promise<ReadonlyArray<Head>>,
  batchSize: number,
): EnrollmentSweepCursor<Head> {
  // The only mutable state: the id the previous full page ended on.
  let resumeAfter: string | null = null
  // Call numbers: a read commits the resume point only if it is newer than the
  // last one that did, so an overtaken read cannot move it back.
  let issued = 0
  let committed = 0

  // Tail of the call queue. It never rejects, so one failed read cannot block
  // the calls behind it.
  let previous: Promise<unknown> = Promise.resolve()

  // Per returned page: its call number and the resume point it started from.
  const origins = new WeakMap<object, { call: number; before: string | null }>()

  const readNextPage = async (call: number): Promise<ReadonlyArray<Head>> => {
    const before = resumeAfter
    let page = await list(batchSize, resumeAfter)
    // Nothing follows the resume point (the previous page ended exactly at the
    // end, or its enrollment is gone): wrap now rather than waste a tick.
    if (page.length === 0 && resumeAfter !== null) page = await list(batchSize, null)
    const last = page.at(-1)
    if (call > committed) {
      committed = call
      resumeAfter = page.length === batchSize && last !== undefined ? last.id : null
    }
    origins.set(page, { call, before })
    return page
  }

  return {
    giveBack(page, visited) {
      const origin = origins.get(page)
      if (origin === undefined || origin.call !== committed || visited >= page.length)
        return
      resumeAfter = visited > 0 ? (page[visited - 1]?.id ?? origin.before) : origin.before
    },
    nextPage() {
      issued += 1
      const call = issued
      const result = waitForPrevious(previous).then(() => readNextPage(call))
      previous = result.catch(() => undefined)
      return result
    },
  }
}

/** Resolves when `previous` settles or the wait bound passes, whichever is first. */
function waitForPrevious(previous: Promise<unknown>): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PREVIOUS_READ_WAIT_MS)
  })
  return Promise.race([previous, bound]).finally(() => clearTimeout(timer))
}
