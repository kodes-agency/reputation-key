import type { DashboardData } from '#/contexts/reporting/public-api'
import { addLocalDays, daysBetween } from '#/shared/domain/local-days'
import { groupByBucket, hasEnoughEvidence } from '#/shared/dashboard/chart-buckets'

// Align on property calendar days, including partial days at the two ends of
// each rolling window. A DST change must never shift the comparison by a day.
export function reviewPace({
  reviewVolume,
  volumeComparison,
  kpis,
}: Pick<DashboardData, 'reviewVolume' | 'volumeComparison' | 'kpis'>) {
  if (
    !volumeComparison ||
    !hasEnoughEvidence(groupByBucket(reviewVolume, 'day', (r) => r.date))
  )
    return null
  const { start, priorStart, end, prior } = volumeComparison
  const length = daysBetween(start, end) + 1
  if (length < 1 || length > 31) return null
  const counts = new Map(reviewVolume.map((row) => [row.date, row.count]))
  const comparison = new Map(prior.map((row) => [row.date, row.count]))
  let current = 0
  let previous = 0
  const points = Array.from({ length }, (_, index) => {
    const date = addLocalDays(start, index)
    const priorDate = addLocalDays(priorStart, index)
    current += counts.get(date) ?? 0
    previous += comparison.get(priorDate) ?? 0
    return { date, priorDate, current, previous }
  })
  // Independent reads can straddle a sync. Keep the tiles, never draw
  // an incomplete series or a zero line in place of missing observations.
  if (current !== kpis.reviews.value || previous !== kpis.reviews.priorValue) return null
  return points
}
