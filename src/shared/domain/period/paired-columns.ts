// Paired columns and paired rows (VISUAL-SYSTEM §3, §7, §10). The shown period
// comes first, the compared period second, and both values are printed: a phone
// has no hover. These are the numbers a drawing needs, not the drawing.

export type PairInput = Readonly<{
  /** The shown period's count, or null when it is not in yet. */
  shown: number | null
  /** The compared count, or null when that side was not counted (counting began part-way). */
  compared: number | null
  /** The shown column is still counting: it draws hatched. */
  stillCounting?: boolean
}>

export type PairedColumn = Readonly<{
  shown: number | null
  compared: number | null
  /** 0 to 1 of the plot height; null for a side with no figure. */
  shownHeight: number | null
  comparedHeight: number | null
  /** The compared side was not counted: a hatched slot, not a zero. */
  notCounted: boolean
  soFar: boolean
}>

/** Plot headroom above the tallest column. */
const COLUMN_HEADROOM = 1.08

/** Up to this many pairs there is room to print both values above their columns. */
const MAX_PAIRS_WITH_VALUES_ABOVE = 8

/** Each bar needs this many px, and each pair this many. */
const MIN_BAR_PX = 6
const MIN_PAIR_PX = 16

export type PairedColumns = Readonly<{
  columns: readonly PairedColumn[]
  /** The count the plot's full height stands for: tallest value plus headroom. */
  scaleMax: number
  /** Where both values are printed. */
  valuesAt: 'above' | 'under_axis'
  /** First and last pair that both sides counted, or null when none did (nothing to match). */
  matched: Readonly<{ from: number; to: number }> | null
}>

export function pairColumns(pairs: readonly PairInput[]): PairedColumns {
  const highest = Math.max(
    1,
    ...pairs.flatMap((pair) => [pair.shown ?? 0, pair.compared ?? 0]),
  )
  const scaleMax = highest * COLUMN_HEADROOM
  const height = (value: number | null): number | null =>
    value === null ? null : value / scaleMax
  const columns = pairs.map((pair) =>
    Object.freeze({
      shown: pair.shown,
      compared: pair.compared,
      shownHeight: height(pair.shown),
      comparedHeight: height(pair.compared),
      notCounted: pair.compared === null,
      soFar: pair.stillCounting === true,
    }),
  )
  const counted = columns.flatMap((column, index) => (column.notCounted ? [] : [index]))
  const from = counted[0]
  const to = counted[counted.length - 1]
  return Object.freeze({
    columns,
    scaleMax,
    valuesAt: pairs.length <= MAX_PAIRS_WITH_VALUES_ABOVE ? 'above' : 'under_axis',
    matched: from === undefined || to === undefined ? null : Object.freeze({ from, to }),
  })
}

/** "108 · 86": the shown value first, then the compared one when there is one. */
export function underAxisValues(shown: number | null, compared: number | null): string {
  const text = (value: number): string => value.toLocaleString('en-US')
  const first = shown === null ? '–' : text(shown)
  return compared === null ? first : `${first} · ${text(compared)}`
}

/** Whether `pairs` pairs of columns fit `widthPx`: 6 px a bar, 16 px a pair. */
export function pairsFit(pairs: number, widthPx: number): boolean {
  return (
    pairs > 0 && widthPx / pairs >= MIN_PAIR_PX && widthPx / (pairs * 2) >= MIN_BAR_PX
  )
}

export type PairedRow = Readonly<{ shown: number; compared: number | null }>

export type PairedRowBars = Readonly<{
  /** 0 to 1 of the row's track, on one scale shared by every row of the card. */
  shownShare: number
  comparedShare: number | null
}>

/** Paired rows share one zero-based scale. */
export function pairRows(rows: readonly PairedRow[]): readonly PairedRowBars[] {
  const highest = Math.max(1, ...rows.flatMap((row) => [row.shown, row.compared ?? 0]))
  return rows.map((row) =>
    Object.freeze({
      shownShare: row.shown / highest,
      comparedShare: row.compared === null ? null : row.compared / highest,
    }),
  )
}

/** Values at the ends of rows need about this many px; narrower, they move to the text line. */
const ROW_END_VALUE_PX = 44

export function rowValuesAtEnd(trackPx: number): boolean {
  return trackPx >= ROW_END_VALUE_PX * 2
}
