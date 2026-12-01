import { MetricDelta } from '#/components/ui/metric-delta'
import type { StarMix } from '#/shared/domain/period/period-change'
import {
  STAFF_AVERAGE_NEEDS,
  staffAverageChange,
  staffCompareLabel,
  staffCompareLine,
  staffCountChange,
  type StaffCompareDays,
  type StaffComparePeriod,
} from './staff-comparison'

/** A counted figure's change: "+3 · +25% vs last week", grey inside chance. */
export function StaffCountDelta({
  current,
  before,
  period,
  days,
  className,
}: Readonly<{
  current: number
  before: number
  period: StaffComparePeriod
  days: StaffCompareDays
  className?: string
}>) {
  const change = staffCountChange(current, before)
  return (
    <MetricDelta
      value={change.diff}
      unit="count"
      percent={change.percent}
      noise={change.noise}
      comparisonLabel={staffCompareLabel(period, days)}
      {...(className ? { className } : {})}
    />
  )
}

/** The average's change in stars, or the counts only below 5 ratings in a period. */
export function StaffAverageDelta({
  mix,
  before,
  period,
  days,
  className,
  withNote = false,
}: Readonly<{
  mix: StarMix
  before: StarMix
  period: StaffComparePeriod
  days: StaffCompareDays
  className?: string
  /** Say why no average shows; the caller that says it elsewhere leaves it out. */
  withNote?: boolean
}>) {
  const result = staffAverageChange(mix, before, period, days)
  if (result.status === 'counts_only') {
    return (
      <span className={className}>
        {withNote ? `${result.text}. ${STAFF_AVERAGE_NEEDS}` : result.text}
      </span>
    )
  }
  return (
    <MetricDelta
      value={result.change.diff}
      noise={result.change.noise}
      comparisonLabel={staffCompareLabel(period, days)}
      {...(className ? { className } : {})}
    />
  )
}

/** What the figures are set against: "This week so far, Sun–Tue, against Sun–Tue last week". */
export function StaffCompareLine({
  period,
  days,
}: Readonly<{ period: StaffComparePeriod; days: StaffCompareDays }>) {
  return <p className="text-sm text-muted-foreground">{staffCompareLine(period, days)}</p>
}
