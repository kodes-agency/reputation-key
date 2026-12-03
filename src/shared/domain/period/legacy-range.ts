// Old `?range=` values (Ratings 30d/90d/180d/all, Portal Results 7d/30d/60d/90d/
// all) and the choice of the one period control they stand for (owner decision
// 2, 2026-12-01). Each maps to the preset with the nearest number of days; a tie
// goes to the longer one, and "all" to the longest, since a link that asked for
// everything should still show as much as the control can.
//
// remove-by: 2027-03-01 — by then every shared link and every remembered choice
// from before the shared control has been opened or has aged out. Delete this
// file with `ratingsLegacyRedirect` (`#/shared/dashboard/ratings-search`) and
// `storedOverviewRange` (Portal Results window words) in one change; nothing
// else reads it.
import {
  PERIOD_PRESET_DAYS,
  PERIOD_PRESETS,
  type PeriodPreset,
} from './period-vocabulary'

const LEGACY_DAYS = /^(\d{1,4})d$/u

const LONGEST: PeriodPreset = PERIOD_PRESETS.reduce((longest, preset) =>
  PERIOD_PRESET_DAYS[preset] > PERIOD_PRESET_DAYS[longest] ? preset : longest,
)

function nearestPreset(days: number): PeriodPreset {
  return PERIOD_PRESETS.reduce((best, preset) => {
    const gap = Math.abs(PERIOD_PRESET_DAYS[preset] - days)
    const bestGap = Math.abs(PERIOD_PRESET_DAYS[best] - days)
    return gap < bestGap ||
      (gap === bestGap && PERIOD_PRESET_DAYS[preset] > PERIOD_PRESET_DAYS[best])
      ? preset
      : best
  })
}

/** The preset an old `?range=` value stands for, or null when it is none of them. */
export function legacyRangeToPeriod(range: unknown): PeriodPreset | null {
  if (range === 'all') return LONGEST
  if (typeof range !== 'string') return null
  const match = LEGACY_DAYS.exec(range)
  const days = match?.[1] === undefined ? 0 : Number(match[1])
  return days > 0 ? nearestPreset(days) : null
}
