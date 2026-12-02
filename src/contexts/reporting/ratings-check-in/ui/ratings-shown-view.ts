// "What do people see on Google?": the rating and review count Google shows, as
// RepKey recorded them, drawn as a step line (never interpolated: Google showed
// one number until it showed another). Records exist only from the day RepKey
// began reading Google's numbers, so a window can start before them, and a
// comparison can have nothing earlier to read. Pure.
import type { RatingsCheckIn, RatingsShownPoint } from '../contracts'
import {
  dayText,
  reviewsText,
  shownChangeView,
  starsText,
  windowText,
  yearOf,
  type ChangeView,
} from './ratings-words'

export type ShownBandView = Readonly<{
  answer: string
  hint: string
  /** The change since the comparison's last day, while comparing and recorded. */
  change: ChangeView | null
  /**
   * The compared level, named by its dates: "4.3★ at the end of Oct 7 – Nov 3". It is
   * the grey dashed level's label and the end of the change's one sentence.
   */
  comparedLevel: string | null
  /** Under the chart: what is missing, or where the records begin. */
  note: string
  /** The steps to draw; fewer than two draw a sentence, not a line. */
  steps: readonly RatingsShownPoint[]
  recorded: boolean
}>

const ROUNDING =
  'Google rounds to one decimal and counts every review ever written, so it moves slowly.'

const known = (
  point: RatingsShownPoint,
): point is RatingsShownPoint & { rating: number } => point.rating !== null

/** The last step that has a rating, and the one before it. */
function lastTwo(steps: readonly RatingsShownPoint[]) {
  const rated = steps.filter(known)
  return { last: rated.at(-1), before: rated.at(-2) }
}

function comparisonNote(report: RatingsCheckIn): string {
  const { comparison } = report.shown
  if (comparison.status === 'unavailable') return 'No earlier figures to compare with.'
  if (comparison.status === 'no_earlier_records') {
    return report.shown.recordedSince === null
      ? 'Nothing was recorded earlier to compare with yet.'
      : `Recorded since ${dayText(report.shown.recordedSince)}: nothing earlier to compare with yet.`
  }
  return ''
}

function comparisonRead(report: RatingsCheckIn, now: number) {
  const { comparison } = report.shown
  if (comparison.status !== 'ready' || comparison.point.rating === null) return null
  const window = report.period.comparison
  const dates =
    window === null
      ? 'the compared period'
      : windowText(window, yearOf(report.period.throughLocalDate))
  return {
    view: shownChangeView(comparison.point.rating, now),
    level: `${starsText(comparison.point.rating)} at the end of ${dates}`,
  }
}

export function shownBandView(report: RatingsCheckIn): ShownBandView {
  const { steps, recordedSince } = report.shown
  const { last, before } = lastTwo(steps)
  if (last === undefined) {
    return {
      answer: 'Not recorded for these dates',
      hint: 'RepKey records the rating Google shows from the day it began reading Google’s numbers for this property.',
      change: null,
      comparedLevel: null,
      note: comparisonNote(report),
      steps: [],
      recorded: false,
    }
  }
  const moved =
    before === undefined
      ? ''
      : `, ${last.rating > before.rating ? 'up' : 'down'} from ${starsText(before.rating)} on ${dayText(last.atLocalDate)}`
  const earlier = comparisonRead(report, last.rating)
  return {
    answer: `${starsText(last.rating)}${moved}`,
    hint: [`From ${reviewsText(last.reviewCount)} on Google.`, ROUNDING]
      .filter((part) => part !== '')
      .join(' '),
    change: earlier?.view ?? null,
    comparedLevel: earlier?.level ?? null,
    note: [
      recordedSince === null ? '' : `Recorded from ${dayText(recordedSince)}.`,
      comparisonNote(report),
    ]
      .filter((part) => part !== '')
      .join(' '),
    steps,
    recorded: true,
  }
}
