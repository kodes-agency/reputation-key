import { useMemo, useRef } from 'react'
import { RefreshCw } from 'lucide-react'
import type {
  PropertyGooglePerformanceReportV2,
  PropertyGooglePerformanceResultV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import type {
  GooglePerformanceCompare,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import { useServedNow } from '#/components/hooks/served-clock'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { BusyBar } from '#/components/ui/progress-bar'
import { RegionError } from '#/components/ui/region-error'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'
import { cn } from '#/shared/class-names/utils'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { confirmedLocalYesterday } from '../contracts'
import {
  GooglePerformanceComparisonNote,
  GooglePerformanceReadNote,
} from './google-performance-notices'
import { GooglePerformancePeriodControl } from './google-performance-period-control'
import {
  googlePerformanceSelectionAfter,
  type GooglePerformanceSelection,
} from './google-performance-period-words'
import {
  GooglePerformanceReport,
  GooglePerformanceSourceStatus,
} from './google-performance-report'
import { GooglePerformanceSearchWordsBand } from './google-performance-search-words-band'
import { searchWordsMonthFor } from './google-search-words-view'
import type { GoogleSearchWordsServerFns } from './use-google-search-words'
import { GooglePerformanceSkeleton } from './google-performance-states'
import { useFocusLeavesInert } from './use-focus-leaves-inert'
import {
  googlePerformanceErrorWords,
  googlePerformanceLoadingWords,
  googlePerformanceShownDates,
} from './google-performance-status-words'
import {
  useGooglePerformance,
  type GooglePerformanceServerFns,
} from './use-google-performance'
import { IconButton } from '#/components/ui/icon-button'
import { TouchInlineLink } from '#/components/ui/inline-touch-link'

type UnavailablePerformanceResult = Extract<
  PropertyGooglePerformanceResultV2,
  { status: 'unavailable' }
>

const UNAVAILABLE_DESCRIPTIONS: Readonly<
  Record<UnavailablePerformanceResult['reason'], string>
> = {
  timezone_required:
    'Confirm the property timezone before requesting local-day performance.',
  reauthentication_required: 'Reconnect Google to restore access to this report.',
  disconnected: 'Connect this property to Google Business Profile to view performance.',
  policy_disabled: 'This report is currently disabled or unavailable.',
  integration_unavailable: 'This report is currently disabled or unavailable.',
}

function GooglePerformanceUnavailable({
  unavailable,
}: Readonly<{ unavailable: UnavailablePerformanceResult }>) {
  const { can } = usePermissions()
  const requiresPropertyImport = unavailable.action === 'set_timezone'
  const canOpenAction =
    unavailable.action !== null &&
    can(requiresPropertyImport ? 'property.import_gbp_v2' : 'integration.manage')

  return (
    <Alert variant="info">
      <AlertTitle wrap>Performance is not available for this property</AlertTitle>
      <AlertDescription spaced>
        <span>{UNAVAILABLE_DESCRIPTIONS[unavailable.reason]}</span>
        {canOpenAction ? (
          <TouchInlineLink
            to={
              requiresPropertyImport
                ? '/properties/import-google'
                : '/settings/integrations'
            }
            className="text-xs"
          >
            {requiresPropertyImport ? 'Review property import' : 'Open integrations'}
          </TouchInlineLink>
        ) : (
          <span>Ask an account admin to review this property&apos;s Google setup.</span>
        )}
      </AlertDescription>
    </Alert>
  )
}

function GooglePerformanceRefresh({
  isFetching,
  retryAfterSeconds,
  onRefresh,
}: Readonly<{
  isFetching: boolean
  retryAfterSeconds: number
  onRefresh: () => void
}>) {
  const retryDisabled = retryAfterSeconds > 0 || isFetching
  const stateLabel = isFetching
    ? 'Refreshing'
    : retryAfterSeconds > 0
      ? `Try again in ${retryAfterSeconds}s`
      : null
  const accessibleLabel = stateLabel ?? 'Refresh from Google'

  return (
    <div className="flex shrink-0 items-center gap-2">
      {stateLabel ? (
        <span aria-live="polite" className="text-sm text-muted-foreground">
          {stateLabel}
        </span>
      ) : null}
      <Tooltip>
        {/* The span takes the pointer a disabled button does not, so the hint
            still shows while a refresh is running. */}
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <IconButton
              variant="outline"
              label={accessibleLabel}
              tooltip={false}
              disabled={retryDisabled}
              onClick={onRefresh}
            >
              <RefreshCw aria-hidden="true" />
            </IconButton>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">Refresh from Google</TooltipContent>
      </Tooltip>
    </div>
  )
}

/** The latest day Google is confirmed for, before any report has said so. */
function usePlannedThroughDate(timezone: string): string {
  const now = useServedNow()
  return useMemo(() => {
    try {
      return confirmedLocalYesterday(now, timezone)
    } catch {
      return confirmedLocalYesterday(now, 'UTC')
    }
  }, [now, timezone])
}

function GooglePerformanceEmpty({
  report,
}: Readonly<{ report: PropertyGooglePerformanceReportV2 }>) {
  return (
    <Alert variant="info">
      <AlertTitle wrap>
        Google sent nothing for {googlePerformanceShownDates(report)}
      </AlertTitle>
      <AlertDescription>
        Google has no profile views or actions for these dates. Try a different period.
      </AlertDescription>
    </Alert>
  )
}

/**
 * The page owns the heading. This section owns the period control, the leased
 * report, what is said while the next period loads, and the refresh cooldown.
 * While a pick loads, the report already on screen stays, dimmed and inert, and
 * the status line says which dates it still shows.
 */
// fallow-ignore-next-line complexity
export function GooglePerformanceSection({
  propertyId,
  timezone,
  period,
  compare,
  serverFns,
  searchWordsFns,
  propertyName,
  onSelectionChange,
}: Readonly<{
  propertyId: string
  propertyName: string
  timezone: string
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompare
  serverFns: GooglePerformanceServerFns
  /** Absent where search words are not offered. */
  searchWordsFns?: GoogleSearchWordsServerFns
  onSelectionChange: (selection: GooglePerformanceSelection) => void
}>) {
  const performance = useGooglePerformance({ propertyId, period, compare, serverFns })
  const plannedThrough = usePlannedThroughDate(timezone)
  const { report, pending, errorResult, unavailable } = performance
  const loadingWords =
    report && pending ? googlePerformanceLoadingWords(pending, report) : ''
  const shown: GooglePerformanceSelection = report
    ? { period: report.period.key, compare: report.period.compare }
    : { period, compare }
  const dimmed = pending !== null
  const choose = (selection: GooglePerformanceSelection) => onSelectionChange(selection)
  // The retained report goes inert while the next one loads; focus inside it
  // moves to the period control rather than falling to the page.
  const controlRef = useRef<HTMLDivElement>(null)
  const retainedRef = useRef<HTMLDivElement>(null)
  const focusNotes = useFocusLeavesInert(dimmed, retainedRef, controlRef)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div ref={controlRef} className="min-w-0 flex-1 basis-80">
          <GooglePerformancePeriodControl
            period={shown.period}
            compare={shown.compare}
            confirmedThroughLocalDate={
              report?.period.confirmedThroughLocalDate ?? plannedThrough
            }
            pending={pending}
            onChange={choose}
          />
        </div>
        <div
          className={cn(
            'flex min-h-11 flex-wrap items-center gap-2',
            report ? 'justify-start' : 'justify-end',
          )}
        >
          {report ? <GooglePerformanceSourceStatus report={report} /> : null}
          <GooglePerformanceRefresh
            isFetching={performance.isFetching && !performance.pending}
            retryAfterSeconds={performance.retryAfterSeconds}
            onRefresh={() => void performance.refresh()}
          />
        </div>
      </div>

      {/* Always in the page, so a screen reader hears the words when they appear. */}
      <p
        aria-live="polite"
        className={cn(
          'flex flex-wrap items-center gap-x-3 text-sm',
          !loadingWords && 'sr-only',
        )}
      >
        <span>{loadingWords}</span>
        {performance.slow ? (
          <>
            <span className="text-muted-foreground">
              Google is taking longer than usual. The report below is still the one you
              had.
            </span>
            <Button variant="link" size="sm" onClick={() => choose(shown)}>
              Stop waiting
            </Button>
          </>
        ) : null}
      </p>

      {performance.authorizationLost ? (
        <Alert variant="destructive">
          <AlertTitle wrap>
            {performance.contentExpired ? 'Report expired' : 'Authorization changed'}
          </AlertTitle>
          <AlertDescription>
            This live report was cleared. Refresh to request a newly authorized report.
          </AlertDescription>
        </Alert>
      ) : unavailable ? (
        <GooglePerformanceUnavailable unavailable={unavailable} />
      ) : performance.isPending ? (
        <GooglePerformanceSkeleton />
      ) : errorResult && !report && !errorResult.retryable ? (
        <Alert variant="info">
          <AlertTitle wrap>This period can’t be shown</AlertTitle>
          <AlertDescription>
            {googlePerformanceErrorWords(errorResult.errorCode)} Pick another period
            above.
          </AlertDescription>
        </Alert>
      ) : errorResult && !report ? (
        <RegionError
          message="The Google report couldn’t be loaded."
          description={googlePerformanceErrorWords(errorResult.errorCode)}
          onRetry={() => void performance.refresh()}
          retrying={performance.isFetching}
        />
      ) : report ? (
        <>
          {errorResult ? (
            <GooglePerformanceReadNote
              code={errorResult.errorCode}
              retryAfterSeconds={performance.retryAfterSeconds}
              retainedDates={googlePerformanceShownDates(report)}
            />
          ) : null}
          <GooglePerformanceComparisonNote
            report={report}
            isRetrying={performance.isFetching}
            onChoose={choose}
            onRetry={() => void performance.refresh()}
          />
          <div className="flex flex-col gap-2">
            {dimmed ? <BusyBar label="Loading from Google" /> : null}
            <div
              ref={retainedRef}
              {...focusNotes}
              aria-busy={dimmed}
              inert={dimmed}
              className={cn(
                'transition-opacity duration-300 motion-reduce:transition-none',
                dimmed && 'opacity-50',
              )}
            >
              {report.sourceHealth.state === 'no_data' ? (
                <GooglePerformanceEmpty report={report} />
              ) : (
                <GooglePerformanceReport
                  report={report}
                  {...(searchWordsFns
                    ? {
                        searchWords: (
                          <GooglePerformanceSearchWordsBand
                            propertyId={propertyId}
                            propertyName={propertyName}
                            periodKey={report.period.key}
                            month={searchWordsMonthFor(
                              report.period.key,
                              report.period.confirmedThroughLocalDate,
                            )}
                            serverFns={searchWordsFns}
                          />
                        ),
                      }
                    : {})}
                  onCompareLastYear={() =>
                    choose(
                      googlePerformanceSelectionAfter(shown, { compare: 'last_year' }),
                    )
                  }
                />
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
