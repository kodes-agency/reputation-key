// The y range of a count chart: it ends 5% above the highest value and its ticks
// stay on round numbers below that, so a third of the plot is never empty
// (VISUAL-SYSTEM §7). Counts start at zero.

const DOMAIN_HEADROOM = 1.05

const NICE_STEPS = [1, 2, 2.5, 5, 10] as const

/** The smallest round step (1, 2, 2.5, 5 × a power of ten) that fits `count` steps under `max`. */
export function niceStep(max: number, count: number): number {
  if (!(max > 0) || count < 1) return 1
  const raw = max / count
  const power = 10 ** Math.floor(Math.log10(raw))
  for (const factor of NICE_STEPS) if (factor * power >= raw) return factor * power
  return 10 * power
}

export type ChartDomain = Readonly<{ top: number; ticks: readonly number[] }>

export function countDomain(highest: number, tickCount: number): ChartDomain {
  const top = Math.max(highest, 1) * DOMAIN_HEADROOM
  const step = niceStep(top, tickCount)
  const ticks: number[] = []
  for (let value = 0; value <= top + 1e-9; value += step) ticks.push(value)
  return Object.freeze({ top, ticks })
}
