// Paired columns, ready to draw (VISUAL-SYSTEM §3, §7, §10): the picked period's
// column on the left, the compared period's on its right, both values printed.
// The numbers come from `pairColumns`; this adds what a drawing needs on top:
// where the values go, which pairs sit inside the matched days, and the hatch for
// a side that was not counted.
import { formatNumber } from '#/shared/format/format'
import {
  pairColumns,
  underAxisValues,
  type PairedColumn,
} from '#/shared/domain/period/paired-columns'

export type PairedColumnItem = Readonly<{
  key: string
  /** Under the axis: the shown period's own date, "Aug 6". */
  label: string
  /** A second line under the label, "(1 day)" for a part-week; null for none. */
  sublabel?: string | null
  /** Null draws no column: a figure that is not ready is never a zero. */
  shown: number | null
  /** Null while comparing marks a side that was not counted: a hatched slot, not a zero. */
  compared: number | null
  /** Still counting: the shown column draws hatched. */
  stillCounting?: boolean
  /** The shown column's printed figure when no compared period is drawn; null prints none. */
  figure?: string | null
  /** Said when this pair is chosen. */
  line: string
  /** A dot under the column (a page update). */
  mark?: boolean
  /** The label is bold: the one busiest column, marked by its name and not by a second ink. */
  strong?: boolean
}>

export type PairedColumnView = Readonly<{
  item: PairedColumnItem
  column: PairedColumn
  /** 0 to 100, the plot height each column fills. */
  shownPercent: number
  comparedPercent: number | null
  /** The shown value above its column, when figures are above. */
  shownFigure: string | null
  comparedFigure: string | null
  /** The pair's one line under the axis, "108 · 86", when figures are under the axis. */
  underAxis: string | null
  /** Inside the matched days (only meaningful when some pairs were not counted). */
  inMatched: boolean
}>

export type PairedColumnsView = Readonly<{
  views: readonly PairedColumnView[]
  /** Some pairs have a compared side that was not counted. */
  hasUncounted: boolean
  valuesAt: 'above' | 'under_axis' | 'none'
}>

/** Above the columns only while two numbers fit one pair: few pairs, or short numbers. */
const MOST_PAIRS_WITH_LONG_FIGURES = 5
const LONGEST_FIGURE_WITH_MANY_PAIRS = 2

const figureOf = (value: number | null): string | null =>
  value === null ? null : formatNumber(value)

export function pairedColumnsView(
  items: readonly PairedColumnItem[],
  showCompared: boolean,
): PairedColumnsView {
  const paired = pairColumns(
    items.map((item) => ({
      shown: item.shown,
      compared: showCompared ? item.compared : 0,
      stillCounting: item.stillCounting === true,
    })),
  )
  const longest = Math.max(
    0,
    ...items
      .flatMap((item) => [item.shown, item.compared])
      .map((value) => String(value ?? 0).length),
  )
  const fitsAbove =
    paired.valuesAt === 'above' &&
    (items.length <= MOST_PAIRS_WITH_LONG_FIGURES ||
      longest <= LONGEST_FIGURE_WITH_MANY_PAIRS)
  const valuesAt = showCompared ? (fitsAbove ? 'above' : 'under_axis') : 'none'
  const matched = paired.matched
  const hasUncounted = showCompared && paired.columns.some((column) => column.notCounted)
  const aboveFigure = (value: number | null, own: string | null | undefined) => {
    if (!showCompared) return own ?? null
    return valuesAt === 'above' ? figureOf(value) : null
  }
  const views = paired.columns.map((column, index): PairedColumnView => {
    const item = items[index]
    if (item === undefined) throw new Error('A paired column has no item')
    return {
      item,
      column,
      shownPercent: (column.shownHeight ?? 0) * 100,
      comparedPercent:
        showCompared && column.comparedHeight !== null
          ? column.comparedHeight * 100
          : null,
      shownFigure: aboveFigure(item.shown, item.figure),
      comparedFigure: valuesAt === 'above' ? figureOf(item.compared) : null,
      underAxis:
        valuesAt === 'under_axis' ? underAxisValues(item.shown, item.compared) : null,
      inMatched: matched !== null && index >= matched.from && index <= matched.to,
    }
  })
  return { views, hasUncounted, valuesAt }
}
