import { MetricDelta } from '#/components/ui/metric-delta'
import type { StarMix } from '#/shared/domain/period/period-change'
import {
  STAFF_AVERAGE_NEEDS,
  staffAverageChange,
  staffCompareLabel,
  staffCompareLine,
  staffComparedName,
  staffCountChange,
  type StaffCompareDays,
  type StaffComparePeriod,
} from './staff-comparison'

/**
 * A counted figure's change: "+3 · +25% vs last week", grey inside chance. `what`
 * names the figure where two stand in one band ("+2 · +20% ratings vs last month").
 * Where the days differ by more than 10% the per-day rate is printed under it.
 */
export function StaffCountDelta({
  current,
  before,
  period,
  days,
  what,
  className,
}: Readonly<{
  current: number
  before: number
  period: StaffComparePeriod
  days: StaffCompareDays
  what?: string
  className?: string
}>) {
  const change = staffCountChange(current, before, days)
  const label = staffCompareLabel(period, days)
  const noun = what ?? 'scans'
  const delta = (
    <MetricDelta
      value={change.diff}
      unit="count"
      percent={change.percent}
      noise={change.noise}
      noneIn={staffComparedName(period, days)}
      {...(what && change.percent === null ? { noun: what } : {})}
      comparisonLabel={what ? `${what} ${label}` : label}
      {...(className ? { className } : {})}
    />
  )
  if (change.perDay === null) return delta
  return (
    <span className="flex flex-col">
      {delta}
      <span className="text-sm text-muted-foreground">
        {noun} a day: {change.perDay.shown} against {change.perDay.compared}
      </span>
    </span>
  )
}

/** The average's change in stars, or the counts only below 5 ratings in a period. */
export function StaffAverageDelta({
  mix,
  before,
  period,
  days,
  what,
  className,
  withNote = false,
}: Readonly<{
  mix: StarMix
  before: StarMix
  period: StaffComparePeriod
  days: StaffCompareDays
  /** Names the figure where two stand in one band: "+0.4★ average vs last month". */
  what?: string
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
      unit="stars"
      value={result.change.diff}
      noise={result.change.noise}
      comparisonLabel={`${what ? `${what} ` : ''}${staffCompareLabel(period, days)}`}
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
