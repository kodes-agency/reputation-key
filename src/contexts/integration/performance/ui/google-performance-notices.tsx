// The notes the Google page puts above its report when something about the
// comparison, or the read itself, needs saying. Each names its dates, says what
// the reader still has, and offers a way out in one tap.
import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { RetryButton } from '#/components/ui/region-error'
import type {
  GooglePerformanceErrorCodeV2,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { googlePerformanceCompareDefault } from '#/shared/dashboard/google-performance-search'
import {
  googlePerformanceCompareLabel,
  type GooglePerformanceSelection,
} from './google-performance-period-words'
import { googlePerformanceDidNotLoad } from './google-performance-baseline-words'
import {
  googlePerformanceEarlierDates,
  googlePerformanceErrorWords,
} from './google-performance-status-words'

function Note({
  variant,
  children,
  actions,
}: Readonly<{
  variant: 'info' | 'warning'
  children: ReactNode
  actions?: ReactNode
}>) {
  return (
    <Alert variant={variant}>
      <AlertDescription spaced>
        <span>{children}</span>
        {actions ? <span className="flex flex-wrap gap-2">{actions}</span> : null}
      </AlertDescription>
    </Alert>
  )
}

/**
 * The only no-comparison states: Google sent no figures for the earlier dates,
 * or the read of last year failed. Both are shown with a way back to a
 * comparison that works; neither is estimated.
 */
export function GooglePerformanceComparisonNote({
  report,
  isRetrying,
  onChoose,
  onRetry,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  isRetrying: boolean
  onChoose: (selection: GooglePerformanceSelection) => void
  onRetry: () => void
}>) {
  const { status, kind } = report.comparison
  if (status === 'ready' || status === 'off') return null
  const period = report.period.key
  const fallback = googlePerformanceCompareDefault(period)
  const toFallback = kind === 'last_year' || kind === 'month' || kind === 'none'
  const fallbackAction = toFallback ? (
    <Button
      variant="outline"
      size="sm"
      onClick={() => onChoose({ period, compare: fallback })}
    >
      {googlePerformanceCompareLabel(period, fallback)}
    </Button>
  ) : null

  if (status === 'failed') {
    return (
      <Note
        variant="warning"
        actions={
          <>
            <RetryButton onRetry={onRetry} retrying={isRetrying} />
            {fallbackAction}
          </>
        }
      >
        <b>{googlePerformanceDidNotLoad(report)}.</b> Google answered for this period but
        not for the comparison, so it is shown alone.
      </Note>
    )
  }
  return (
    <Note variant="info" actions={fallbackAction}>
      <b>Google has no figures for {googlePerformanceEarlierDates(report)}</b>, so there
      is nothing to compare with.
    </Note>
  )
}

/** A refusal for the period just chosen, while the report the reader had stays. */
export function GooglePerformanceReadNote({
  code,
  retryAfterSeconds,
  retainedDates,
}: Readonly<{
  code: GooglePerformanceErrorCodeV2
  retryAfterSeconds: number
  /** The dates of the report still on screen, when one is. */
  retainedDates: string | null
}>) {
  const wait = retryAfterSeconds > 0 ? ` Try again in ${retryAfterSeconds} s.` : ''
  const keep = retainedDates
    ? ` The figures below are still the ones for ${retainedDates}.`
    : ''
  return (
    <Alert variant="warning">
      <AlertDescription>
        <span role="status">
          {googlePerformanceErrorWords(code)}
          {wait}
          {keep}
        </span>
      </AlertDescription>
    </Alert>
  )
}
