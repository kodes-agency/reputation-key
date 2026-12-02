import type {
  PortalResultsSeries,
  PortalVersionMarker,
} from '#/contexts/reporting/portal-results/contracts'
import type { PairedColumnItem } from '#/components/ui/paired-columns-model'
import { addLocalDays } from '#/shared/domain/local-days'
import { dayWords, windowWords } from '#/shared/domain/period/compare-window-words'
import { formatNumber } from '#/shared/format/format'
import { formatDayRange, weekdayName } from './portal-results-window'

/** Update names are kept below the plot, never positioned against a bar. */
export function markerLabel(marker: PortalVersionMarker): string {
  const day = formatDayRange(marker.localDate, marker.localDate)
  return marker.kind === 'rollback'
    ? `v${marker.version} made live again ${day}`
    : `v${marker.version} published ${day}`
}

/** Up to this many bars each prints its count; past it only the tallest does. */
export const COLUMNS_THAT_ALL_PRINT_THEIR_COUNT = 7

/** Where each bucket's compared days are: the compared window's own first day. */
export type TrendCompare = Readonly<{ comparedStart: string }>

const scansWord = (scans: number) =>
  `${formatNumber(scans)} ${scans === 1 ? 'scan' : 'scans'}`

type Bucket = PortalResultsSeries['buckets'][number]

/** "Aug 6 – 12": the days of the compared window that sit against this bucket. */
function comparedDays(bucket: Bucket, bucketDays: number, comparedStart: string): string {
  const start = addLocalDays(comparedStart, bucket.index * bucketDays)
  if (bucket.days === 1) return dayWords(start)
  return windowWords({
    startLocalDate: start,
    endLocalDate: addLocalDays(start, bucket.days - 1),
  })
}

/** The pair's one line: its own figure, then what it is set against, named by dates. */
function pairLine(
  head: string,
  bucket: Bucket,
  bucketDays: number,
  compare: TrendCompare | null,
): string {
  if (compare === null) return head
  const days = comparedDays(bucket, bucketDays, compare.comparedStart)
  return bucket.priorScans === null
    ? `${head} · not counted in ${days}`
    : `${head} · against ${formatNumber(bucket.priorScans)} in ${days}`
}

/**
 * What the hatch band stands for: the first compared days no one counted.
 * Null when every bucket has a compared count.
 */
function notCountedWords(
  series: PortalResultsSeries,
  compare: TrendCompare,
): string | null {
  const lastUncounted = series.buckets
    .filter((bucket) => bucket.priorScans === null)
    .at(-1)
  if (lastUncounted === undefined) return null
  const end = addLocalDays(
    compare.comparedStart,
    lastUncounted.index * series.bucketDays + lastUncounted.days - 1,
  )
  return `Not counted in ${windowWords({ startLocalDate: compare.comparedStart, endLocalDate: end })}`
}

export function trendModel(
  series: PortalResultsSeries,
  markers: readonly PortalVersionMarker[],
  compare: TrendCompare | null = null,
) {
  const largest = Math.max(0, ...series.buckets.map((bucket) => bucket.scans ?? 0))
  if (largest === 0 || series.buckets.some((bucket) => bucket.scans === null)) return null
  const tallest = series.buckets.findIndex((bucket) => bucket.scans === largest)
  const items = series.buckets.map((bucket, index): PairedColumnItem => {
    const scans = bucket.scans ?? 0
    const updated = markers.some((marker) => marker.bucket === bucket.index)
    const weekday = weekdayName(bucket.startLocalDate)
    const date = formatDayRange(bucket.startLocalDate, bucket.endLocalDate)
    const daily = series.bucketDays === 1
    const head = `${daily ? `${weekday} ` : ''}${date} · ${scansWord(scans)}${updated ? ' · page updated' : ''}`
    return {
      key: String(bucket.index),
      label: daily
        ? weekday
        : formatDayRange(bucket.startLocalDate, bucket.startLocalDate),
      sublabel: daily ? String(Number(bucket.startLocalDate.slice(-2))) : null,
      shown: scans,
      compared: bucket.priorScans,
      figure:
        scans > 0 &&
        (series.buckets.length <= COLUMNS_THAT_ALL_PRINT_THEIR_COUNT || index === tallest)
          ? formatNumber(scans)
          : null,
      stillCounting: !daily && bucket.days < 7 && scans > 0,
      line: pairLine(head, bucket, series.bucketDays, compare),
      mark: updated,
    }
  })
  const dates = [...new Set(markers.map((marker) => marker.localDate))].sort()
  const updates =
    dates.length === 0
      ? null
      : `Page updated ${dates
          .slice(0, 3)
          .map((date) => formatDayRange(date, date))
          .join(', ')}${dates.length > 3 ? ` and ${dates.length - 3} more` : ''}`
  const last = series.buckets.at(-1)
  const shortLast = series.bucketDays === 7 && last !== undefined && last.days < 7
  return {
    items,
    updates,
    partialCaption:
      shortLast && (last.scans ?? 0) > 0
        ? `The hatched column covers ${last.days} ${last.days === 1 ? 'day' : 'days'}.`
        : null,
    notCountedWords: compare === null ? null : notCountedWords(series, compare),
  }
}
