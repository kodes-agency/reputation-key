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
 */
export type EnrollmentSweepCursor<Head extends Readonly<{ id: string }>> = Readonly<{
  /** The next page to visit; advances the resume point. */
  nextPage: () => Promise<ReadonlyArray<Head>>
}>

export function createEnrollmentSweepCursor<Head extends Readonly<{ id: string }>>(
  list: (limit: number, after: string | null) => Promise<ReadonlyArray<Head>>,
  batchSize: number,
): EnrollmentSweepCursor<Head> {
  // The only mutable state: the id the previous full page ended on.
  let resumeAfter: string | null = null

  // Tail of the call queue. It never rejects, so one failed read cannot block
  // the calls behind it.
  let previous: Promise<unknown> = Promise.resolve()

  const readNextPage = async (): Promise<ReadonlyArray<Head>> => {
    let page = await list(batchSize, resumeAfter)
    // Nothing follows the resume point (the previous page ended exactly at the
    // end, or its enrollment is gone): wrap now rather than waste a tick.
    if (page.length === 0 && resumeAfter !== null) page = await list(batchSize, null)
    const last = page.at(-1)
    resumeAfter = page.length === batchSize && last !== undefined ? last.id : null
    return page
  }

  return {
    nextPage() {
      const result = previous.then(readNextPage)
      previous = result.catch(() => undefined)
      return result
    },
  }
}
