// How long the fake provider takes to answer in the capacity load test. Beta
// measured an analysis at p50 4.8 s and p90 9.3 s end to end (2026-10-30); the
// provider's own share is a median of 2.8 s with a heavy tail, which is a
// lognormal. sigma 0.68 puts its p90 at about 6.7 s (2.8 s * e^(1.2816 * 0.68)).
// A seeded generator makes two runs draw the same sequence.

export const PROVIDER_LATENCY_MEDIAN_MILLIS = 2_800
export const PROVIDER_LATENCY_SIGMA = 0.68

/** mulberry32: a small, fast, seeded generator of uniform numbers in [0, 1). */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** One standard normal draw (Box-Muller) from two uniforms. */
function standardNormal(random: () => number): number {
  // 1 - u keeps the logarithm's argument above 0.
  const radius = Math.sqrt(-2 * Math.log(1 - random()))
  return radius * Math.cos(2 * Math.PI * random())
}

/** A sampler of lognormal latencies in whole milliseconds, from its own seeded stream. */
export function createLatencySampler(
  options: Readonly<{ seed: number; medianMillis?: number; sigma?: number }>,
): () => number {
  const random = createSeededRandom(options.seed)
  const median = options.medianMillis ?? PROVIDER_LATENCY_MEDIAN_MILLIS
  const sigma = options.sigma ?? PROVIDER_LATENCY_SIGMA
  return () => Math.max(1, Math.round(median * Math.exp(sigma * standardNormal(random))))
}
