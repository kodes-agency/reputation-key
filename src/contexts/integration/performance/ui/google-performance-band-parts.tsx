// What the bands on a Property's Google page share: a change drawn through the app's one
// change renderer, and the chart inks.
import { MetricDelta } from '#/components/ui/metric-delta'
import { cn } from '#/shared/class-names/utils'
import type { GooglePerformanceChangeV2 } from '#/shared/google-contracts/google-performance-report-contract'

/**
 * Swatch ink: the one place the bands name a chart token. The shown period is
 * `--chart-1`, the compared one the grey `--chart-compared-fill` (always outlined,
 * `COMPARED_BAR`), and a category keeps its own hue. `--chart-5` is Computer and
 * "Other" only; it is never the compared ink.
 */
export const BAND_INK = {
  now: 'bg-chart-1',
  maps: 'bg-chart-1',
  search: 'bg-chart-2',
  phone: 'bg-chart-4',
  computer: 'bg-chart-5',
  groupName: 'bg-chart-1',
  groupArea: 'bg-chart-2',
  groupWant: 'bg-chart-4',
  groupKind: 'bg-chart-3',
  groupOther: 'bg-chart-5',
} as const

/** A compared bar: grey fill and the 1 px outline that keeps it a 3:1 mark. */
export const COMPARED_BAR = 'border border-chart-compared bg-chart-compared-fill'

/**
 * A change as its count, then its percent ("+3 · +50%", "+5 · none in November").
 * Always shown, at any size. Only a move past ordinary ups and downs wears the
 * green or red ink and an arrow; a smaller one keeps its number in grey.
 * `comparedName` names the compared window for a figure that was zero there.
 */
export function GooglePerformanceChange({
  change,
  comparedName,
  className,
}: Readonly<{
  change: GooglePerformanceChangeV2
  comparedName?: string
  className?: string
}>) {
  const moved = change.diff !== 0 && !change.noise
  const direction = change.diff === 0 ? 'flat' : change.diff > 0 ? 'up' : 'down'
  return (
    <span
      data-slot="google-performance-change"
      data-direction={moved ? direction : 'flat'}
      className={cn('inline-flex text-sm', className)}
    >
      <MetricDelta
        value={change.diff}
        unit="count"
        percent={change.percent}
        {...(comparedName === undefined ? {} : { noneIn: comparedName })}
        noise={change.noise}
        comparisonLabel=""
        className="font-medium"
      />
    </span>
  )
}
