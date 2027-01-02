import { AboutNumbers, type AboutLine } from '#/components/ui/about-numbers'
import { useServedNow } from '#/components/hooks/served-clock'
import { useEffect, useState, type ReactNode } from 'react'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { StatusBadge, type StatusMap } from '#/components/ui/status-badge'
import { ExplainTrigger } from '#/components/ui/explain-trigger'
import { DescriptionItem, DescriptionList } from '#/components/ui/description-list'
import { Popover, PopoverContent } from '#/components/ui/popover'
import { DASHBOARD_GLOSSARY } from '#/shared/dashboard/dashboard-glossary'
import { formatDateTime } from '#/shared/format/format-date-time'
import { formatLocalDate } from '#/shared/format/format'
import { GooglePerformanceActionsBand } from './google-performance-actions-band'
import { GooglePerformanceCompareChart } from './google-performance-compare-chart'
import { GooglePerformanceDiscoveryBand } from './google-performance-discovery-band'
import { GooglePerformanceViewsBand } from './google-performance-views-band'
import { GOOGLE_PERFORMANCE_ACTIONS } from './google-performance-actions-words'

const SOURCE_STATUS: StatusMap<
  PropertyGooglePerformanceReportV2['sourceHealth']['state']
> = {
  ready: { label: 'Current', tone: 'positive' },
  partial: { label: 'Partial coverage', tone: 'warn' },
  no_data: { label: 'No data returned', tone: 'neutral' },
  delayed: { label: 'Delayed', tone: 'warn' },
  stale: { label: 'Stale', tone: 'warn' },
}

/** A stored day for a sentence; the raw day if it cannot be read as one. */
const dayText = (localDate: string, options?: Readonly<{ year?: boolean }>): string =>
  formatLocalDate(localDate, options) ?? localDate

export function formatGoogleFreshness(retrievedAt: string, now = new Date()): string {
  const retrievedAtMs = Date.parse(retrievedAt)
  if (!Number.isFinite(retrievedAtMs)) return 'recently'

  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - retrievedAtMs) / 1_000))
  if (elapsedSeconds < 60) return 'just now'

  const elapsedMinutes = Math.floor(elapsedSeconds / 60)
  if (elapsedMinutes < 60) return `${elapsedMinutes} min ago`

  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) {
    return `${elapsedHours} ${elapsedHours === 1 ? 'hour' : 'hours'} ago`
  }

  const elapsedDays = Math.floor(elapsedHours / 24)
  return `${elapsedDays} ${elapsedDays === 1 ? 'day' : 'days'} ago`
}

function useFreshnessClock(): Date {
  const first = useServedNow()
  const [now, setNow] = useState(first)

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(interval)
  }, [])

  return now
}

export function GooglePerformanceSourceStatus({
  report,
}: Readonly<{ report: PropertyGooglePerformanceReportV2 }>) {
  const now = useFreshnessClock()
  const status = SOURCE_STATUS[report.sourceHealth.state]
  const statusLabel = status.label
  const completeThrough = report.sourceHealth.latestCompleteCoreLocalDate
  const dataThrough =
    completeThrough ??
    report.sourceHealth.latestReturnedDataLocalDate ??
    report.sourceHealth.providerCheckedThroughLocalDate
  const coverageLabel = completeThrough ? 'data through' : 'checked through'
  const freshness = formatGoogleFreshness(report.retrievedAt, now)
  const markText = `Updated ${freshness} · ${coverageLabel} ${dayText(dataThrough, { year: false })}`
  const dateTimeOptions = {
    locale: 'en-US',
    timeZone: report.period.timezone,
    timeZoneName: true,
  } as const

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {report.sourceHealth.state !== 'ready' ? <StatusBadge {...status} /> : null}
      <Popover>
        <ExplainTrigger
          touch
          className="min-w-0 text-left text-sm text-muted-foreground"
          aria-label={`Google source details. ${statusLabel}. ${markText}`}
        >
          {markText}
        </ExplainTrigger>
        <PopoverContent
          align="start"
          aria-label="Google source details"
          className="w-[min(22rem,calc(100vw-2rem))]"
        >
          <p className="font-medium">Google source details</p>
          <DescriptionList className="mt-3 gap-2">
            <DescriptionItem term="Status">{statusLabel}</DescriptionItem>
            <DescriptionItem term="Source">{report.sourceLabel}</DescriptionItem>
            <DescriptionItem term="Retrieved">
              <time dateTime={report.retrievedAt}>
                {formatDateTime(new Date(report.retrievedAt), dateTimeOptions)}
              </time>
            </DescriptionItem>
            <DescriptionItem term="Timezone">{report.period.timezone}</DescriptionItem>
            <DescriptionItem term="Period">
              {dayText(report.period.current.startLocalDate)}–
              {dayText(report.period.current.endLocalDate)}
            </DescriptionItem>
            <DescriptionItem term="Data lag">
              {report.sourceHealth.dataLagDays === null
                ? 'No complete Google day was returned.'
                : `${report.sourceHealth.dataLagDays} ${
                    report.sourceHealth.dataLagDays === 1 ? 'day' : 'days'
                  }`}
            </DescriptionItem>
            <DescriptionItem term="Report expires">
              <time dateTime={report.contentExpiresAt}>
                {formatDateTime(new Date(report.contentExpiresAt), dateTimeOptions)}
              </time>
            </DescriptionItem>
            <DescriptionItem term="Lease expires">
              <time dateTime={report.authorizationLease.expiresAt}>
                {formatDateTime(
                  new Date(report.authorizationLease.expiresAt),
                  dateTimeOptions,
                )}
              </time>
            </DescriptionItem>
          </DescriptionList>
          <p className="mt-3 text-sm text-muted-foreground">
            {DASHBOARD_GLOSSARY.updated.definition}
          </p>
        </PopoverContent>
      </Popover>
    </div>
  )
}

const ABOUT_LINES: readonly AboutLine[] = [
  {
    term: 'Profile views',
    text: 'count how often your profile was seen on Google Search and Maps. One person counts at most once a day on each, so views are not people.',
  },
  {
    term: 'Calls',
    text: 'are taps on Call; Google cannot tell whether a call was answered. Actions are never divided by views: there is no conversion rate.',
  },
  {
    term: 'The change',
    text: 'is always shown, as a count and a percentage: “−3 · −50%”. If the period it is compared with had none, it reads “+5 · none in November”; no difference reads “No change”.',
  },
  {
    term: 'Red and green',
    text: 'mark only moves bigger than ordinary ups and downs. Smaller moves keep their numbers in gray and never lead a headline.',
  },
  {
    term: 'Late days',
    text: 'Google reports days 1 to 5 days late. Days not in yet are hatched gaps, never zeros. When days are missing on either side, both sides count only the days both have, and the page says how many. A day in the last 5 with no views at all counts as not in yet.',
  },
  {
    term: 'A month against a month',
    text: 'compares totals, even when one has more days (“31 days against 30”), and is drawn added up: both climb from 0 and a strip under them says who is ahead. When one is more than 10% longer the per-day rate is printed too. A month still in progress is compared with the same days of the month before.',
  },
  {
    term: 'Live figures.',
    text: 'They come from Google Business Profile each time you open this page, stay for at most 15 minutes and are never saved.',
  },
  {
    term: 'Search words',
    text: 'come once a month, for one whole month, whatever period you pick. Google lists a search only when it was made enough times, and gives “fewer than N” instead of a count for the rest; those are never added into a total. A figure is people for one phrase, so someone who typed two phrases is counted in both. When you compare, bars and changes use only the phrases counted in both months. Whether a search uses your name is our guess from its words.',
  },
]

/**
 * Four questions, each a band: is the profile seen more, what did people do,
 * how did they find you, what did they search for. The chart is the same one under the views band and
 * under each action row that opens.
 */
export function GooglePerformanceReport({
  report,
  onCompareLastYear,
  searchWords,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  onCompareLastYear?: () => void
  /** The fourth band, read on its own lease; absent where search words are not offered. */
  searchWords?: ReactNode
}>) {
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <GooglePerformanceViewsBand
        report={report}
        {...(onCompareLastYear ? { onCompareLastYear } : {})}
        chart={
          <GooglePerformanceCompareChart
            report={report}
            metricKey="views"
            title="Profile views"
            noun="profile views"
          />
        }
      />
      <GooglePerformanceActionsBand
        report={report}
        renderDays={(key) => {
          const action = GOOGLE_PERFORMANCE_ACTIONS.find((entry) => entry.key === key)
          return action ? (
            <GooglePerformanceCompareChart
              report={report}
              metricKey={key}
              title={action.name}
              noun={action.noun}
            />
          ) : null
        }}
      />
      <GooglePerformanceDiscoveryBand report={report} />
      {searchWords}
      <AboutNumbers lines={ABOUT_LINES} />
    </div>
  )
}
