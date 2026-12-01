// The step line of the rating Google showed: where each recorded number begins,
// held until the next one, from the day the window opens (or the day records
// begin) to its last day. Pure, so the chart only draws what this says.
import type { RatingsCheckIn, RatingsShownPoint } from '../contracts'
import { dayText } from './ratings-words'

const MS_PER_DAY = 86_400_000

const epochDay = (localDate: string): number => {
  const [year = 0, month = 1, day = 1] = localDate.split('-').map(Number)
  return Date.UTC(year, month - 1, day) / MS_PER_DAY
}

export type ShownChartPoint = Readonly<{
  /** Days since 1970-01-01 of the Property-local date. */
  day: number
  rating: number
  reviewCount: number
  /** "Nov 12": what the tooltip and the table call the point. */
  label: string
  /** The last number held to the window's end: no dot, no tooltip of its own. */
  held: boolean
}>

export type ShownChartModel = Readonly<{
  points: readonly ShownChartPoint[]
  firstDay: number
  lastDay: number
  /** The y range, padded so one tenth of a star is visible. */
  yDomain: readonly [number, number]
}>

const rated = (
  point: RatingsShownPoint,
): point is RatingsShownPoint & { rating: number } => point.rating !== null

/** The padded range of the ratings: at least 0.4 of a star tall, inside 1 to 5. */
function yDomainOf(ratings: readonly number[]): readonly [number, number] {
  const low = Math.min(...ratings)
  const high = Math.max(...ratings)
  const pad = Math.max(0.2, (0.4 - (high - low)) / 2)
  // Hundredths first: 4.6 × 10 is 46.00000000000001, which would round up a tenth.
  const hundredths = (value: number): number => Math.round(value * 100)
  return [
    Math.max(1, Math.floor(hundredths(low - pad) / 10) / 10),
    Math.min(5, Math.ceil(hundredths(high + pad) / 10) / 10),
  ]
}

/** Null when fewer than two numbers were recorded: a line needs a step to show. */
export function shownChartModel(report: RatingsCheckIn): ShownChartModel | null {
  const steps = report.shown.steps.filter(rated)
  if (steps.length < 2) return null
  const firstDay = epochDay(report.period.current.startLocalDate)
  const lastDay = epochDay(report.period.current.endLocalDate)
  const points = steps.map((step) => ({
    day: Math.max(firstDay, epochDay(step.atLocalDate)),
    rating: step.rating,
    reviewCount: step.reviewCount,
    label: dayText(step.atLocalDate),
    held: false,
  }))
  const last = points.at(-1)
  const held =
    last !== undefined && last.day < lastDay
      ? [{ ...last, day: lastDay, held: true }]
      : []
  return {
    points: [...points, ...held],
    firstDay,
    lastDay,
    yDomain: yDomainOf(points.map((point) => point.rating)),
  }
}
