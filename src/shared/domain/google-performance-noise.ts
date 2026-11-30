// The Google page's noise rule (ADR 0050 §10), shared by the server, which
// applies it to the daily figures, and the browser, which applies it to search
// words: a change smaller than 2·√(a+b) is chance and never leads a headline.

/** How many square roots of the two totals a change must reach to be news. */
export const NOISE_SIGMAS = 2

export function isNoiseLevelChange(current: number, comparison: number): boolean {
  const diff = current - comparison
  return diff === 0 || Math.abs(diff) < NOISE_SIGMAS * Math.sqrt(current + comparison)
}
