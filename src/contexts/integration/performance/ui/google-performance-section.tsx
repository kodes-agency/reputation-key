import { useMemo, useRef } from 'react'
import { RefreshCw } from 'lucide-react'
import type {
  PropertyGooglePerformanceReportV2,
  PropertyGooglePerformanceResultV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import { useServedNow } from '#/components/hooks/served-clock'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { BusyBar } from '#/components/ui/progress-bar'
import { RegionError } from '#/components/ui/region-error'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'
import { cn } from '#/shared/class-names/utils'
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import { isPeriodMonth } from '#/shared/domain/period/period-vocabulary'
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
import {
  searchWordsCompareMonthFor,
  searchWordsMonthFor,
} from './google-search-words-view'
import type { GoogleSearchWordsServerFns } from './use-google-search-words'
import { GooglePerformanceSkeleton } from './google-performance-states'
import { useFocusLeavesInert } from '#/components/hooks/use-focus-leaves-inert'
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
              variant="ghost"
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

type Performance = ReturnType<typeof useGooglePerformance>
type Choose = (selection: GooglePerformanceSelection) => void
/** What the search words band needs beside the report it sits under. */
type SearchWordsProps = Readonly<{
  propertyId: string
  propertyName: string
  /** The address as imported; its end names the Property's area. */
  address: string | null
  businessFamily: BusinessFamily | null
  serverFns: GoogleSearchWordsServerFns
}>

/** The period control beside the source status and the refresh button. */
function GooglePerformanceToolbar({
  performance,
  shown,
  confirmedThroughLocalDate,
  controlRef,
  onChoose,
}: Readonly<{
  performance: Performance
  shown: GooglePerformanceSelection
  confirmedThroughLocalDate: string
  controlRef: React.RefObject<HTMLDivElement | null>
  onChoose: Choose
}>) {
  const { report, pending } = performance
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div ref={controlRef} className="min-w-0 flex-1 basis-80">
        <GooglePerformancePeriodControl
          period={shown.period}
          compare={shown.compare}
          confirmedThroughLocalDate={confirmedThroughLocalDate}
          pending={pending}
          onChange={onChoose}
        />
      </div>
      <div
        className={cn(
          'flex min-h-11 min-w-0 items-center gap-2',
          report ? 'justify-start' : 'justify-end',
        )}
      >
        {report ? (
          <div className="min-w-0 flex-1">
            <GooglePerformanceSourceStatus report={report} />
          </div>
        ) : null}
        <GooglePerformanceRefresh
          isFetching={performance.isFetching && !performance.pending}
          retryAfterSeconds={performance.retryAfterSeconds}
          onRefresh={() => void performance.refresh()}
        />
      </div>
    </div>
  )
}

/** Always in the page, so a screen reader hears the words when they appear. */
function GooglePerformanceLoadingLine({
  words,
  slow,
  onStopWaiting,
}: Readonly<{ words: string; slow: boolean; onStopWaiting: () => void }>) {
  return (
    <p
      aria-live="polite"
      className={cn('flex flex-wrap items-center gap-x-3 text-sm', !words && 'sr-only')}
    >
      <span>{words}</span>
      {slow ? (
        <>
          <span className="text-muted-foreground">
            Google is taking longer than usual. The report below is still the one you had.
          </span>
          <Button variant="link" size="sm" onClick={onStopWaiting}>
            Stop waiting
          </Button>
        </>
      ) : null}
    </p>
  )
}

/** A refusal with no report to fall back on: say it, or offer another go. */
function GooglePerformanceFailure({
  performance,
  errorResult,
}: Readonly<{
  performance: Performance
  errorResult: NonNullable<Performance['errorResult']>
}>) {
  if (!errorResult.retryable) {
    return (
      <Alert variant="info">
        <AlertTitle wrap>This period can’t be shown</AlertTitle>
        <AlertDescription>
          {googlePerformanceErrorWords(errorResult.errorCode)} Pick another period above.
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <RegionError
      message="The Google report couldn’t be loaded."
      description={googlePerformanceErrorWords(errorResult.errorCode)}
      onRetry={() => void performance.refresh()}
      retrying={performance.isFetching}
    />
  )
}

/** The report on screen; while the next pick loads it stays, dimmed and inert. */
function GooglePerformanceRetained({
  performance,
  report,
  shown,
  dimmed,
  retainedRef,
  focusNotes,
  searchWords,
  onChoose,
}: Readonly<{
  performance: Performance
  report: PropertyGooglePerformanceReportV2
  shown: GooglePerformanceSelection
  dimmed: boolean
  retainedRef: React.RefObject<HTMLDivElement | null>
  focusNotes: ReturnType<typeof useFocusLeavesInert>
  searchWords?: SearchWordsProps
  onChoose: Choose
}>) {
  const { errorResult } = performance
  return (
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
        onChoose={onChoose}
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
              {...(searchWords
                ? {
                    searchWords: (
                      <GooglePerformanceSearchWordsBand
                        {...searchWords}
                        periodKey={report.period.key}
                        confirmedThrough={report.period.confirmedThroughLocalDate}
                        onSwitchPeriod={(month) => {
                          if (!isPeriodMonth(month)) return
                          onChoose(
                            googlePerformanceSelectionAfter(shown, { period: month }),
                          )
                        }}
                        comparing={report.comparison.status !== 'off'}
                        month={searchWordsMonthFor(
                          report.period.key,
                          report.period.confirmedThroughLocalDate,
                        )}
                        compareMonth={searchWordsCompareMonthFor(
                          report.period.key,
                          report.period.compareMonth,
                          report.period.confirmedThroughLocalDate,
                        )}
                      />
                    ),
                  }
                : {})}
              onCompareLastYear={() =>
                onChoose(googlePerformanceSelectionAfter(shown, { compare: 'last_year' }))
              }
            />
          )}
        </div>
      </div>
    </>
  )
}

function GooglePerformanceLost({
  contentExpired,
}: Readonly<{ contentExpired: boolean }>) {
  return (
    <Alert variant="destructive">
      <AlertTitle wrap>
        {contentExpired ? 'Report expired' : 'Authorization changed'}
      </AlertTitle>
      <AlertDescription>
        This live report was cleared. Refresh to request a newly authorized report.
      </AlertDescription>
    </Alert>
  )
}

/** What stands under the toolbar: the loss, the unavailable note, a skeleton, the report or why not. */
function GooglePerformanceBody({
  performance,
  ...retained
}: Readonly<{
  performance: Performance
  shown: GooglePerformanceSelection
  dimmed: boolean
  retainedRef: React.RefObject<HTMLDivElement | null>
  focusNotes: ReturnType<typeof useFocusLeavesInert>
  searchWords?: SearchWordsProps
  onChoose: Choose
}>) {
  const { report, errorResult, unavailable } = performance
  if (performance.authorizationLost) {
    return <GooglePerformanceLost contentExpired={performance.contentExpired} />
  }
  if (unavailable) return <GooglePerformanceUnavailable unavailable={unavailable} />
  if (performance.isPending) return <GooglePerformanceSkeleton />
  if (report) {
    return (
      <GooglePerformanceRetained
        performance={performance}
        report={report}
        {...retained}
      />
    )
  }
  if (errorResult) {
    return (
      <GooglePerformanceFailure performance={performance} errorResult={errorResult} />
    )
  }
  return null
}

/**
 * The page owns the heading. This section owns the period control, the leased
 * report, what is said while the next period loads, and the refresh cooldown.
 * While a pick loads, the report already on screen stays, dimmed and inert, and
 * the status line says which dates it still shows.
 */
export function GooglePerformanceSection({
  propertyId,
  timezone,
  period,
  compare,
  serverFns,
  searchWordsFns,
  propertyName,
  address = null,
  businessFamily = null,
  onSelectionChange,
}: Readonly<{
  propertyId: string
  propertyName: string
  /** The Property's address as imported, for the "Your area" group of search words. */
  address?: string | null
  /** The broad kind of business, for the search words' word lists. */
  businessFamily?: BusinessFamily | null
  timezone: string
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompareChoice
  serverFns: GooglePerformanceServerFns
  /** Absent where search words are not offered. */
  searchWordsFns?: GoogleSearchWordsServerFns
  onSelectionChange: (selection: GooglePerformanceSelection) => void
}>) {
  const performance = useGooglePerformance({ propertyId, period, compare, serverFns })
  const plannedThrough = usePlannedThroughDate(timezone)
  const { report, pending } = performance
  const loadingWords =
    report && pending ? googlePerformanceLoadingWords(pending, report) : ''
  const shown: GooglePerformanceSelection = report
    ? { period: report.period.key, compare: report.period.compare }
    : { period, compare }
  const dimmed = pending !== null
  const choose: Choose = (selection) => onSelectionChange(selection)
  // The retained report goes inert while the next one loads; focus inside it
  // moves to the period control rather than falling to the page.
  const controlRef = useRef<HTMLDivElement>(null)
  const retainedRef = useRef<HTMLDivElement>(null)
  const focusNotes = useFocusLeavesInert(dimmed, retainedRef, controlRef)

  return (
    <div className="flex flex-col gap-4">
      <GooglePerformanceToolbar
        performance={performance}
        shown={shown}
        confirmedThroughLocalDate={
          report?.period.confirmedThroughLocalDate ?? plannedThrough
        }
        controlRef={controlRef}
        onChoose={choose}
      />
      <GooglePerformanceLoadingLine
        words={loadingWords}
        slow={performance.slow}
        onStopWaiting={() => choose(shown)}
      />
      <GooglePerformanceBody
        performance={performance}
        shown={shown}
        dimmed={dimmed}
        retainedRef={retainedRef}
        focusNotes={focusNotes}
        {...(searchWordsFns
          ? {
              searchWords: {
                propertyId,
                propertyName,
                address,
                businessFamily,
                serverFns: searchWordsFns,
              },
            }
          : {})}
        onChoose={choose}
      />
    </div>
  )
}
