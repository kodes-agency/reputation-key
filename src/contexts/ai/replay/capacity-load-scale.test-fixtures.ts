// The one knob of the capacity load test (`capacity.load.test.ts`): LOAD_SCALE
// shrinks every row count and duration of a scenario by the same factor, so the
// whole test can be smoked in a minute or two. 1, the default, is the full
// target: the sizes the accepted capacity targets are stated for.

/** Above this a typo (`LOAD_SCALE=50`) would seed millions of rows by accident. */
const LARGEST_LOAD_SCALE = 10

/**
 * The scale named by `LOAD_SCALE`: a number above 0 and at most 10, 1 when it
 * is absent or empty. Anything else is refused rather than read as 1, so a
 * mistyped smoke run cannot quietly start a full-size one.
 */
export function readLoadScale(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env.LOAD_SCALE?.trim()
  if (raw === undefined || raw === '') return 1
  const scale = Number(raw)
  if (!Number.isFinite(scale) || scale <= 0 || scale > LARGEST_LOAD_SCALE) {
    throw new Error(
      `LOAD_SCALE must be a number above 0 and at most ${LARGEST_LOAD_SCALE}, got "${raw}"`,
    )
  }
  return scale
}

/** `count` at `scale`, rounded, never below `minimum` so a smoke run still has something to do. */
export function scaledCount(count: number, scale: number, minimum = 1): number {
  return Math.max(minimum, Math.round(count * scale))
}
