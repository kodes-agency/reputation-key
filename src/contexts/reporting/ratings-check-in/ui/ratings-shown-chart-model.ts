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
  /** Every tenth inside the range: the grid and the ticks (tenths, never Recharts' own). */
  ticks: readonly number[]
  /** The ticks that carry a label: all of them while few, else the lowest and the highest. */
  labelledTicks: readonly number[]
  /** The compared window's last rating, drawn as a grey dashed level; null when none. */
  reference: number | null
}>

/** Up to this many ticks all carry a label; more, and only the ends do. */
const MAX_LABELLED_TICKS = 6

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

const TENTH = 10

/** Every tenth from the range's low end to its high end, as exact decimals. */
export function tenthTicks(domain: readonly [number, number]): readonly number[] {
  const first = Math.round(domain[0] * TENTH)
  const last = Math.round(domain[1] * TENTH)
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) / TENTH)
}

/** Null when fewer than two numbers were recorded: a line needs a step to show. */
export function shownChartModel(report: RatingsCheckIn): ShownChartModel | null {
  const steps = report.shown.steps.filter(rated)
  if (steps.length < 2) return null
  const windowFirst = epochDay(report.period.current.startLocalDate)
  const lastDay = epochDay(report.period.current.endLocalDate)
  const points = steps.map((step) => ({
    day: Math.max(windowFirst, epochDay(step.atLocalDate)),
    rating: step.rating,
    reviewCount: step.reviewCount,
    label: dayText(step.atLocalDate),
    held: false,
  }))
  const reference =
    report.shown.comparison.status === 'ready'
      ? report.shown.comparison.point.rating
      : null
  const yDomain = yDomainOf([
    ...points.map((point) => point.rating),
    ...(reference === null ? [] : [reference]),
  ])
  const ticks = tenthTicks(yDomain)
  // The line starts at the first record: before RepKey read Google's numbers there is
  // nothing to draw, and an empty stretch at the left would read as a flat line.
  const firstDay = points[0]?.day ?? windowFirst
  const last = points.at(-1)
  const held =
    last !== undefined && last.day < lastDay
      ? [{ ...last, day: lastDay, held: true }]
      : []
  return {
    points: [...points, ...held],
    firstDay,
    lastDay,
    yDomain,
    ticks,
    labelledTicks:
      ticks.length <= MAX_LABELLED_TICKS
        ? ticks
        : [ticks[0], ticks[ticks.length - 1]].flatMap((tick) =>
            tick === undefined ? [] : [tick],
          ),
    reference,
  }
}
