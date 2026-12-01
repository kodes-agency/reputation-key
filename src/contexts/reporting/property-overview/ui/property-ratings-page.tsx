// Dashboard → Ratings: a check-in on the period's reviews, replies and the
// rating Google shows. The period and the comparison it is read against are the
// page's own (`?period=`, `?compare=`): the shared period control sits above the
// bands, because what it names is the report on screen.
import { useRef } from 'react'
import { useFocusLeavesInert } from '#/components/hooks/use-focus-leaves-inert'
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { BusyBar } from '#/components/ui/progress-bar'
import { PeriodControl } from '#/components/ui/period-control'
import type { PeriodSelection } from '#/components/ui/period-control-words'
import { RATINGS_PERIOD_PROFILE } from '#/shared/dashboard/ratings-search'
import { cn } from '#/shared/class-names/utils'
import type {
  RatingsCheckIn,
  RatingsCheckInResult,
} from '#/contexts/reporting/ratings-check-in/contracts'
import { RatingsCheckInReport } from '#/contexts/reporting/ratings-check-in/ui/ratings-check-in-report'
import {
  ratingsLoadingWords,
  ratingsThroughText,
  todaySoFarText,
} from '#/contexts/reporting/ratings-check-in/ui/ratings-status-words'

export interface PropertyRatingsPageProps {
  property: Readonly<{ id: string; name: string }>
  /** The report on screen: while the next period loads, the previous one's. */
  result: RatingsCheckInResult
  /** What the address names: what the control moves to, and what loads when it differs from the report. */
  selection: PeriodSelection
  onSelectionChange: (selection: PeriodSelection) => void
  /** The next period is being read: the report shown is the previous one's, dimmed. */
  busy?: boolean
}

function RatingsStatusLine({
  report,
  loadingWords,
}: Readonly<{ report: RatingsCheckIn | null; loadingWords: string }>) {
  return (
    <p aria-live="polite" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {loadingWords !== '' ? (
        <span>{loadingWords}</span>
      ) : report ? (
        <>
          <span>
            <b className="font-medium tabular-nums">{ratingsThroughText(report)}</b>
          </span>
          <span aria-hidden="true" className="max-sm:hidden">
            ·
          </span>
          <span className="text-muted-foreground">{todaySoFarText(report)}</span>
        </>
      ) : null}
    </p>
  )
}

function NoEarlierFigures() {
  return (
    <Alert variant="info">
      <AlertTitle wrap>No earlier figures to compare with</AlertTitle>
      <AlertDescription>
        The earlier period starts before the history RepKey holds. Pick a shorter period
        or another comparison.
      </AlertDescription>
    </Alert>
  )
}

function OutOfRange() {
  return (
    <Alert variant="info">
      <AlertTitle wrap>These dates are not available</AlertTitle>
      <AlertDescription>
        RepKey holds 18 months of reviews, and a month that has not started has none. Pick
        another period above.
      </AlertDescription>
    </Alert>
  )
}

export function PropertyRatingsPage({
  property,
  result,
  selection,
  onSelectionChange,
  busy = false,
}: PropertyRatingsPageProps) {
  const report = result.status === 'ready' ? result.report : null
  const shown: PeriodSelection = report
    ? { period: report.period.key, compare: report.period.compare }
    : selection
  const through =
    result.status === 'ready'
      ? result.report.period.throughLocalDate
      : result.throughLocalDate
  const dataStartLocalDate =
    result.status === 'ready'
      ? result.report.dataStartLocalDate
      : result.dataStartLocalDate
  const pending = busy ? selection : null
  const loadingWords = report && pending ? ratingsLoadingWords(pending, report) : ''
  // The report on screen goes inert while the next one loads; focus inside it
  // moves to the period control rather than falling to the page.
  const controlRef = useRef<HTMLDivElement>(null)
  const retainedRef = useRef<HTMLDivElement>(null)
  const focusNotes = useFocusLeavesInert(busy, retainedRef, controlRef)
  const comparisonMissing =
    report !== null &&
    report.period.compare !== 'off' &&
    report.period.comparisonKind === 'none'

  return (
    <PageShell tier="dashboard">
      <PageHeader
        title="Ratings"
        description="How you are rated, and whether you are replying."
        breadcrumbs={trailCrumbs(
          'property',
          { propertyId: property.id, propertyName: property.name },
          NAV_LABEL.ratings,
        )}
      />

      <div className="flex flex-col gap-4">
        <div ref={controlRef}>
          <PeriodControl
            period={shown.period}
            compare={shown.compare}
            throughLocalDate={through}
            dataStartLocalDate={dataStartLocalDate}
            profile={RATINGS_PERIOD_PROFILE}
            pending={pending}
            onChange={onSelectionChange}
          />
        </div>
        <RatingsStatusLine report={report} loadingWords={loadingWords} />
        {comparisonMissing ? <NoEarlierFigures /> : null}
        {report === null ? (
          <OutOfRange />
        ) : (
          <div className="flex flex-col gap-2">
            {busy ? <BusyBar label="Loading reviews" /> : null}
            <div
              ref={retainedRef}
              {...focusNotes}
              aria-busy={busy}
              inert={busy}
              className={cn(
                'transition-opacity duration-300 motion-reduce:transition-none',
                busy && 'opacity-50',
              )}
            >
              <RatingsCheckInReport report={report} />
            </div>
          </div>
        )}
      </div>
    </PageShell>
  )
}
