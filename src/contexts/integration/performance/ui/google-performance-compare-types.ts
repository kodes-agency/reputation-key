// The shapes the compare chart's two models (each day, and added up) share:
// the readout rows, the change in words, and what a report holds for one metric.
import type {
  GooglePerformanceChangeV2,
  GooglePerformanceDailyV2,
  GooglePerformanceMetricV2,
  GooglePerformancePeriodV2,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'

export type PointKind = 'ok' | 'partial' | 'short' | 'missing'

export type ChartPoint = Readonly<{
  index: number
  kind: PointKind
  /** Day offsets of the current window this point holds. */
  positions: readonly number[]
  length: number
  daysIn: number
  /** Total of the days that are in, even when the point is not whole. */
  total: number | null
  /** What the line draws: the total of a whole point, else null. */
  drawn: number | null
  comparisonTotal: number | null
  comparisonDrawn: number | null
  when: string
  comparisonWhen: string | null
  change: GooglePerformanceChangeV2 | null
}>

export type ChangeWords = Readonly<{
  direction: 'up' | 'down' | 'flat'
  /** Noise-level moves keep their number in neutral ink, with no arrow. */
  noise: boolean
  count: string
  percent: string | null
  sr: string
  /** What `MetricDelta` draws from, and the name it gives a zero compared figure. */
  source: GooglePerformanceChangeV2
  comparedName: string
}>

export type ReadoutRow = Readonly<{
  key: string
  swatch: 'current' | 'comparison' | 'none'
  label: string
  value: string
  /** Small words after the value: "31 days", "same 26 days". */
  note: string | null
  dim: boolean
  change: ChangeWords | null
}>

export type AxisTick = Readonly<{
  x: number
  label: string
  align: 'start' | 'center' | 'end'
}>

export type Gap = Readonly<{
  start: number
  width: number
  label: string | null
  labelSide: 'start' | 'end'
}>

export type TableRowModel = Readonly<{
  key: string
  day: string
  current: string
  comparisonDay: string
  comparison: string
  /** "+12", "−3", "0", or "–" when a side has no figure. */
  change: string
}>

export type TableModel = Readonly<{
  /** Column names: the shown window and the compared one, by their dates. */
  currentHead: string
  comparisonHead: string
  rows: readonly TableRowModel[]
}>

export type Source = Readonly<{
  period: GooglePerformancePeriodV2
  metric: GooglePerformanceMetricV2
  daily: GooglePerformanceDailyV2
  comparisonReady: boolean
  comparisonStatus: PropertyGooglePerformanceReportV2['comparison']['status']
  /** The Compare switch is off: nothing about a comparison is drawn or said. */
  comparisonOff: boolean
  /** The compared window by name ("November", "the 28 days before"). */
  comparedName: string
}>
