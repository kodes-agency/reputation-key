import { Metric, MetricStrip, MetricValue } from '#/components/ui/metric-strip'
import type { PortalKPIs } from '#/contexts/reporting/public-api'
import type { StarMix } from '#/shared/domain/period/period-change'
import { StaffAverageDelta, StaffCountDelta } from '../staff-comparison-view'
import type { StaffCompareDays, StaffComparePeriod } from '../staff-comparison'

export type Against = Readonly<{ period: StaffComparePeriod; days: StaffCompareDays }>

/** A count's change, or nothing where the earlier period has no figure. */
function countDetail(
  kpi: Readonly<{ value: number | null; priorValue: number | null }>,
  { period, days }: Against,
) {
  if (kpi.value === null || kpi.priorValue === null) return null
  return (
    <StaffCountDelta
      current={kpi.value}
      before={kpi.priorValue}
      period={period}
      days={days}
    />
  )
}

/** The average's change in stars; the counts only below 5 ratings in a period. */
function averageDetail(
  kpi: Readonly<{ ratingMix?: StarMix | null; priorRatingMix?: StarMix | null }>,
  { period, days }: Against,
) {
  if (!kpi.ratingMix || !kpi.priorRatingMix) return null
  return (
    <StaffAverageDelta
      mix={kpi.ratingMix}
      before={kpi.priorRatingMix}
      period={period}
      days={days}
    />
  )
}

/** What a person's portal brought in, each count with its change when the Compare switch is on. */
export function StaffPersonMetrics({
  kpis,
  against,
  lastScan,
}: Readonly<{
  kpis: PortalKPIs | null
  against: Against | null
  lastScan: string | null
}>) {
  const countOf = (kpi: PortalKPIs['scans'] | undefined) =>
    kpi && against ? countDetail(kpi, against) : null
  return (
    <MetricStrip aria-label="Results" variant="boxed">
      <Metric label="Scans">
        <MetricValue value={kpis?.scans.value ?? null} detail={countOf(kpis?.scans)} />
      </Metric>
      <Metric label="Ratings">
        <MetricValue
          value={kpis?.ratings.value ?? null}
          detail={countOf(kpis?.ratings)}
        />
      </Metric>
      <Metric label="Average">
        <MetricValue
          value={kpis?.avgRating.value ?? null}
          detail={kpis && against ? averageDetail(kpis.avgRating, against) : null}
        />
      </Metric>
      <Metric label="Private notes">
        <MetricValue
          value={kpis?.feedback.value ?? null}
          detail={countOf(kpis?.feedback)}
        />
      </Metric>
      <Metric label="Opened Google">
        <MetricValue
          value={kpis?.googleOpens.value ?? null}
          detail={countOf(kpis?.googleOpens)}
        />
      </Metric>
      <Metric label="Last scan">
        <MetricValue value={lastScan} />
      </Metric>
    </MetricStrip>
  )
}
