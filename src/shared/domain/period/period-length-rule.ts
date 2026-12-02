// What a comparison of two periods of different lengths may say (VISUAL-SYSTEM
// §8; owner decision 4, 2026-12-02). Totals are always compared, and both
// lengths are printed. When one period is more than 10% longer than the other,
// the per-day rate joins the totals on every page. The arrow, the colour and the
// tint appear only when the total and the per-day change both pass the noise
// test and agree in direction; the headline then leads with the per-day change,
// because part of the total's move is only missing days.
import { isNoiseLevelChange } from './period-change'

/** One period longer than the other by more than this share of the shorter one is "far". */
const LENGTH_FAR_SHARE = 0.1

export type LengthSide = Readonly<{ total: number; days: number }>

/** What the headline says, so every page words the length the same way. */
export type LengthWording =
  /** Same lengths (or within 10%): the total's change, as before. */
  | 'total_change'
  | 'much_like'
  /** Far apart and both tests agree: lead with the per-day change. */
  | 'per_day_change'
  /** Far apart and only the total passes: "Much like March, day for day". */
  | 'much_like_day_for_day'

export type LengthRule = Readonly<{
  lengthsDiffer: boolean
  /** More than 10% apart: the per-day line is printed. */
  far: boolean
  shownPerDay: number
  comparedPerDay: number
  /** Percent change of the per-day rate; null when the compared rate is zero. */
  perDayPercent: number | null
  totalMatters: boolean
  /** Null when the lengths are not far apart (the test is not run). */
  perDayMatters: boolean | null
  /** The arrow, the colour and the tint: both tests pass and agree. */
  matters: boolean
  wording: LengthWording
}>

function assertSide(side: LengthSide, name: string): void {
  if (!Number.isFinite(side.total) || side.total < 0) {
    throw new RangeError(`${name} total must be a number of 0 or more, got ${side.total}`)
  }
  if (!Number.isInteger(side.days) || side.days < 1) {
    throw new RangeError(
      `${name} days must be a whole number of 1 or more, got ${side.days}`,
    )
  }
}

/** Whether two lengths are more than 10% apart, measured against the shorter. */
export function lengthsAreFar(shownDays: number, comparedDays: number): boolean {
  const shorter = Math.min(shownDays, comparedDays)
  return shorter > 0 && Math.abs(shownDays - comparedDays) / shorter > LENGTH_FAR_SHARE
}

export function lengthRule(shown: LengthSide, compared: LengthSide): LengthRule {
  assertSide(shown, 'shown')
  assertSide(compared, 'compared')
  const far = lengthsAreFar(shown.days, compared.days)
  const shownPerDay = shown.total / shown.days
  const comparedPerDay = compared.total / compared.days
  const totalMatters = !isNoiseLevelChange(shown.total, compared.total)
  let perDayMatters: boolean | null = null
  if (far) {
    // Both rates scaled to the shorter length, so the counts are the size the noise test expects.
    const days = Math.min(shown.days, compared.days)
    const scaled = isNoiseLevelChange(shownPerDay * days, comparedPerDay * days)
    perDayMatters = !scaled
  }
  const sameWay =
    Math.sign(shown.total - compared.total) === Math.sign(shownPerDay - comparedPerDay)
  const matters = far ? totalMatters && perDayMatters === true && sameWay : totalMatters
  return Object.freeze({
    lengthsDiffer: shown.days !== compared.days,
    far,
    shownPerDay,
    comparedPerDay,
    perDayPercent: comparedPerDay === 0 ? null : (shownPerDay / comparedPerDay - 1) * 100,
    totalMatters,
    perDayMatters,
    matters,
    wording: wordingFor(far, matters),
  })
}

function wordingFor(far: boolean, matters: boolean): LengthWording {
  if (far) return matters ? 'per_day_change' : 'much_like_day_for_day'
  return matters ? 'total_change' : 'much_like'
}
