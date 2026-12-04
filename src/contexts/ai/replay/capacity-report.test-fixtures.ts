// What the capacity load test prints and measures with, apart from its scenarios.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Where each scenario's numbers are also written, beside the console table (git ignores it). */
const RESULTS_DIRECTORY = join(process.cwd(), 'test-results', 'load')

/** The p-th quantile (0-1) of the values, by nearest rank. NaN when there are none. */
export function quantile(values: readonly number[], share: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((left, right) => left - right)
  const rank = Math.ceil(share * sorted.length) - 1
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] as number
}

export type ResultRow = Readonly<{
  measure: string
  value: string | number
  target?: string
  verdict?: 'pass' | 'fail' | 'info'
}>

const round = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(1)

/** One compact table per scenario, in the console where the person running the test reads it. */
export function printResults(
  scenario: string,
  rows: readonly ResultRow[],
  scale: number,
): void {
  const text = (value: string | number) =>
    typeof value === 'number' ? round(value) : value
  const width = Math.max(...rows.map((row) => row.measure.length))
  const valueWidth = Math.max(...rows.map((row) => text(row.value).length))
  const lines = rows.map((row) =>
    [
      row.measure.padEnd(width),
      text(row.value).padStart(valueWidth),
      (row.target ?? '').padEnd(24),
      (row.verdict ?? '').toUpperCase(),
    ]
      .join('  ')
      .trimEnd(),
  )
  const title = `capacity load: ${scenario} (LOAD_SCALE=${scale})`
  console.log(['', title, '-'.repeat(title.length), ...lines, ''].join('\n'))
  // The directory and file names are this test's own constants, never input.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  mkdirSync(RESULTS_DIRECTORY, { recursive: true })
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  writeFileSync(
    join(RESULTS_DIRECTORY, `${scenario.replace(/[^a-z0-9]+/gi, '-')}.json`),
    JSON.stringify({ scenario, scale, at: new Date().toISOString(), rows }, null, 2),
  )
}

/** `pass` or `fail` for a target, so a row says which it is without a second look. */
export function verdict(passed: boolean): 'pass' | 'fail' {
  return passed ? 'pass' : 'fail'
}
