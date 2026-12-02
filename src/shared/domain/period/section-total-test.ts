// A band's headline tests the band's total as well as each row (VISUAL-SYSTEM
// §5; owner decision 6, 2026-12-02). Every row of "What did they do?" can be up
// 12 to 23% and each one inside its own ordinary range while the section is up
// by 115 on 847, well past 2·√(a+b) for the total. The helper gives the verdict
// the headline words and the tint read; it never hides a number.
import { countChange, type CountChange } from './period-change'

export type SectionRow = Readonly<{ current: number; comparison: number }>

/**
 * - `rows_matter`: at least one row is beyond ordinary on its own.
 * - `together`: no row is, but the rows all move the same way and the total is
 *   beyond ordinary ("A little more of everything").
 * - `total_only`: the total is beyond ordinary though the rows disagree.
 * - `ordinary`: nothing is.
 */
export type SectionVerdict = 'rows_matter' | 'together' | 'total_only' | 'ordinary'

export type SectionTotalTest = Readonly<{
  total: CountChange
  /** Which way every moving row went, or null when they disagree or none moved. */
  commonDirection: 'up' | 'down' | null
  verdict: SectionVerdict
}>

function commonDirectionOf(rows: readonly CountChange[]): 'up' | 'down' | null {
  const moving = rows.filter((row) => row.diff !== 0)
  if (moving.length < 2) return null
  const first = moving[0]
  if (first === undefined) return null
  const up = first.diff > 0
  return moving.every((row) => row.diff > 0 === up) ? (up ? 'up' : 'down') : null
}

export function sectionTotalTest(rows: readonly SectionRow[]): SectionTotalTest {
  const changes = rows.map((row) => countChange(row.current, row.comparison))
  const total = countChange(
    rows.reduce((sum, row) => sum + row.current, 0),
    rows.reduce((sum, row) => sum + row.comparison, 0),
  )
  const commonDirection = commonDirectionOf(changes)
  return Object.freeze({
    total,
    commonDirection,
    verdict: verdictFor(changes, total, commonDirection),
  })
}

function verdictFor(
  rows: readonly CountChange[],
  total: CountChange,
  commonDirection: 'up' | 'down' | null,
): SectionVerdict {
  if (rows.some((row) => !row.noise)) return 'rows_matter'
  if (total.noise) return 'ordinary'
  return commonDirection === null ? 'total_only' : 'together'
}
