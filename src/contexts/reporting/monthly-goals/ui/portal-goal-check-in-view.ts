// The read owns check-in eligibility and numbers. Nothing changes until a manager
// chooses; no counted activity means no suggested number.

import type { PortalGoalMeasure } from '#/contexts/reporting/monthly-goals/contracts'
import type {
  PortalGoalCheckIn,
  PortalGoalLastMonth,
} from '#/contexts/reporting/monthly-goals/contracts'
import { formatNumber } from '#/shared/format/format'
import { lastMonthWords } from './portal-goal-running-view'
import { dayWords, monthName, portalGoalCount, portalGoalUnit } from './portal-goal-words'

/**
 * The strip's headline, the month before. While it is read: what it
 * has so far, and the day its final figure is due (until that day has gone); with
 * no figure to say yet, the card's own line. Once it has closed, met
 * or not met, as the card says it, without a check: the strip has its own
 * icon. None where the month before has nothing to say.
 */
function checkInHeadline(lastMonth: PortalGoalLastMonth | null): string | null {
  if (lastMonth === null) return null
  const { key, value, target, outcome, finalOn } = lastMonth
  if (outcome !== 'updating' || value === null) {
    return lastMonthWords(lastMonth)?.text ?? null
  }
  const soFar = `${monthName(key)}: ${formatNumber(value)} of ${formatNumber(target)} so far.`
  return finalOn === null ? soFar : `${soFar} Final figure on ${dayWords(finalOn)}.`
}

/** "45" for private ratings, "55 scans" for scans: as the ready card's Use says it. */
const buttonNumber = (measure: PortalGoalMeasure, n: number): string =>
  measure === 'portal_rating_count' ? formatNumber(n) : portalGoalCount(measure, n)

/** Said after two months in a row were missed, beside the way to the code. */
export const MISSED_TWICE = {
  text: 'Missed two months in a row. Is the code where customers can see it?',
  link: 'Print the code',
} as const

export type PortalGoalCheckInWords = Readonly<{
  /** The strip's name, "For December". */
  label: string
  /** The month before in one line; none where there is nothing to say of it. */
  headline: string | null
  /**
   * With an offer: the goal, the number recommended and what it stands on
   * (the way to "How we worked this out" follows it); without one: why not.
   */
  sub: string
  /** "Use 45", the number it sends and its toast; none with nothing to offer. */
  use: Readonly<{ label: string; targetValue: number; toast: string }> | null
  /** "Keep 40", and its toast. */
  keep: Readonly<{ label: string; toast: string }>
  /** The way to another number, through the change sheet. */
  other: string
  /** The line under the buttons. */
  note: string
}>

/** The check-in that asks (an offer, or nothing to offer), worded; `lastMonth` is the month before. */
export function checkInWords(
  checkIn: Extract<PortalGoalCheckIn, { kind: 'offer' | 'nothing' }>,
  lastMonth: PortalGoalLastMonth | null,
): PortalGoalCheckInWords {
  const month = monthName(checkIn.month)
  const { measure, target } = checkIn
  const kept = formatNumber(target)
  const use =
    checkIn.kind === 'offer'
      ? {
          label: `Use ${buttonNumber(measure, checkIn.offer.choices.aBitMore)}`,
          targetValue: checkIn.offer.choices.aBitMore,
          toast: `${month} goal: ${portalGoalCount(measure, checkIn.offer.choices.aBitMore)}`,
        }
      : null
  const sub =
    checkIn.kind === 'offer'
      ? `Your goal is ${buttonNumber(measure, target)} a month. ${buttonNumber(measure, checkIn.offer.choices.aBitMore)} is recommended for ${month}, a bit above your usual of about ${formatNumber(checkIn.offer.usualAbout)}.`
      : `No recommendation this month: no ${portalGoalUnit(measure, 2)} in the last ${checkIn.weeks} weeks.`
  return {
    label: `For ${month}`,
    headline: checkInHeadline(lastMonth),
    sub,
    use,
    keep: {
      label: `Keep ${buttonNumber(measure, target)}`,
      toast: `${month} stays at ${kept}`,
    },
    other: 'Other number',
    note: `Nothing changes unless you choose. ${month} counts against ${kept} until then.`,
  }
}

/** The recommended number is the month's already. */
export function sameNumberWords(
  checkIn: Extract<PortalGoalCheckIn, { kind: 'same' }>,
): Readonly<{ text: string; change: string }> {
  return {
    text: `${monthName(checkIn.month)} stays at ${formatNumber(checkIn.target)}. It is still the recommended number.`,
    change: 'Change',
  }
}
