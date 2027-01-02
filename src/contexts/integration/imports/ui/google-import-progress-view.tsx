import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronDown, RefreshCcw } from 'lucide-react'
import type {
  ImportProgressDto,
  ImportProgressItemDto,
} from '#/contexts/integration/public-api'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { StatusBadge } from '#/components/ui/status-badge'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { Metric, MetricStrip, MetricValue } from '#/components/ui/metric-strip'
import { useHydrated } from '#/components/hooks/use-hydrated'
import { GoogleImportProgressItems } from './google-import-progress-items'
import {
  importItemNeedsAttention,
  importProgressPercent,
  importProgressSummary,
  importStanding,
  importedPropertiesForAi,
  isImportParentTerminal,
  parentStatusMessage,
  type ImportProgressSummary,
} from './google-import-progress-model'
import { PARENT_STATUS } from './google-import-parent-status'
import { formatClock, plural } from '#/shared/format/format'

type Props = Readonly<{
  progress: ImportProgressDto
  /**
   * The wizard's "Set up properties" step, drawn once the import settles. It says
   * whether a question is open, because then the page's own buttons step back.
   */
  setupStep: (onAskingChange: (isAsking: boolean) => void) => ReactNode
  isPollingError: boolean
  isRefreshing: boolean
  isCancelling: boolean
  retryingItemId: string | null
  onRefresh: () => void
  onRetry: (item: ImportProgressItemDto) => void
  onCancel: () => void
}>

export function GoogleImportProgressView({
  progress,
  setupStep,
  isPollingError,
  isRefreshing,
  isCancelling,
  retryingItemId,
  onRefresh,
  onRetry,
  onCancel,
}: Props) {
  const terminal = isImportParentTerminal(progress.status)
  const summary = importProgressSummary(progress)
  const settingUp = terminal && importedPropertiesForAi(progress).length > 0
  const [isAsking, setIsAsking] = useState(false)
  const rows = (items: readonly ImportProgressItemDto[]) => (
    <GoogleImportProgressItems
      items={items}
      retryingItemId={retryingItemId}
      onRetry={onRetry}
    />
  )
  const attention = progress.items.filter(importItemNeedsAttention)

  return (
    <div className="space-y-6">
      <ImportHeader
        progress={progress}
        summary={summary}
        isRefreshing={isRefreshing}
        isCancelling={isCancelling}
        onRefresh={onRefresh}
        onCancel={onCancel}
      />

      {!terminal ? (
        <>
          <ImportProgressMeter progress={progress} />

          {isPollingError ? (
            <Alert variant="destructive">
              <AlertTitle>Live updates paused</AlertTitle>
              <AlertDescription>
                The import may still be running. Use Refresh status to continue.
              </AlertDescription>
            </Alert>
          ) : null}

          <MetricStrip aria-label="Import progress" variant="tiles">
            <Metric label="Imported or linked">
              <MetricValue value={summary.completed} />
            </Metric>
            <Metric label="Already linked">
              <MetricValue value={summary.alreadyLinked} />
            </Metric>
            <Metric label="Need attention">
              <MetricValue value={summary.issues} />
            </Metric>
            <Metric label="Remaining">
              <MetricValue value={summary.remaining} />
            </Metric>
          </MetricStrip>
        </>
      ) : null}

      {settingUp ? (
        <>
          {/* Only what needs attention comes before the setup questions. The rest
              of a large import is fine, and would push them off the screen. */}
          {attention.length > 0 ? rows(attention) : null}
          {setupStep(setIsAsking)}
          <Collapsible className="space-y-3 border-t pt-5">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" className="group -ml-3">
                Import details
                <ChevronDown
                  aria-hidden="true"
                  className="transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              {rows(progress.items.filter((item) => !importItemNeedsAttention(item)))}
            </CollapsibleContent>
          </Collapsible>
        </>
      ) : (
        rows(progress.items)
      )}

      {terminal ? (
        <div className="flex flex-col gap-3 border-t pt-5 sm:flex-row">
          {/* While setup asks a question, its Next is the one filled button. */}
          <Button asChild variant={isAsking ? 'outline' : 'default'}>
            <Link to="/properties">View properties</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/properties/import-google">Start another import</Link>
          </Button>
        </div>
      ) : null}
    </div>
  )
}

type HeaderProps = Pick<
  Props,
  'progress' | 'isRefreshing' | 'isCancelling' | 'onRefresh' | 'onCancel'
> &
  Readonly<{ summary: ImportProgressSummary }>

/** How the import stands, and while it runs what can be done about it. */
function ImportHeader({
  progress,
  summary,
  isRefreshing,
  isCancelling,
  onRefresh,
  onCancel,
}: HeaderProps) {
  const terminal = isImportParentTerminal(progress.status)
  const standing = importStanding(progress)
  const message = parentStatusMessage(standing)
  const heading = useRef<HTMLHeadingElement>(null)
  // The buttons of a running import go when it ends. Focus that was on one of
  // them goes to the heading, which then says how it ended; any other stays.
  const isOnAction = useRef(false)
  useEffect(() => {
    if (!terminal) return
    if (isOnAction.current && focusIsLost()) heading.current?.focus()
    isOnAction.current = false
  }, [terminal])

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2
            ref={heading}
            tabIndex={-1}
            className="text-xl font-semibold tracking-tight outline-none"
          >
            {message}
          </h2>
          <StatusBadge status={standing} map={PARENT_STATUS} />
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {terminal
            ? finishedSummary(summary)
            : `${progress.processedCount} of ${progress.totalCount} properties processed`}
        </p>
        {/* There from the start, so that the end of the import is announced. */}
        <p className="sr-only" aria-live="polite">
          {terminal ? `${message}. ${finishedSummary(summary)}` : null}
        </p>
      </div>
      {!terminal ? (
        <div
          className="flex flex-wrap gap-2"
          onFocus={() => {
            isOnAction.current = true
          }}
          onBlur={() => {
            isOnAction.current = false
          }}
        >
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            pending={isCancelling}
            pendingLabel="Canceling…"
          >
            Cancel import
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onRefresh}
            pending={isRefreshing}
            pendingLabel="Refreshing…"
          >
            <RefreshCcw aria-hidden="true" />
            Refresh status
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** Focus is on the page, not on a control: the button it was on is gone. */
const focusIsLost = () =>
  document.activeElement === null || document.activeElement === document.body

/** What a finished import brought in, and how much of it needs attention, in one line. */
function finishedSummary(summary: ImportProgressSummary): string {
  const { completed, alreadyLinked, issues, cancelled } = summary
  if (completed + alreadyLinked === 0) return 'No properties were imported.'
  const broughtIn =
    completed > 0
      ? `${plural(completed, 'property', 'properties')} ready`
      : `${plural(alreadyLinked, 'property was', 'properties were')} already here`
  return [
    broughtIn,
    completed > 0 && alreadyLinked > 0 ? `${alreadyLinked} already linked` : null,
    issues > 0 ? `${issues} ${issues === 1 ? 'needs' : 'need'} attention` : null,
    cancelled > 0 ? `${cancelled} canceled` : null,
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

/** The progress bar and its caption: how far the worker got, and when we last heard. */
function ImportProgressMeter({ progress }: Readonly<{ progress: ImportProgressDto }>) {
  const percent = importProgressPercent(progress)
  const queued = progress.status === 'queued'
  // The viewer's clock exists only in the browser. Printed on the server, the
  // time came out in the container's zone and hydration printed the viewer's,
  // which React rejects as a mismatch (#418); so it joins the caption once
  // hydrated, and a client-side visit shows it from the first render.
  const hydrated = useHydrated()
  const updatedAt = formatClock(progress.updatedAt, 'viewer')
  return (
    <div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="Google property import progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={queued ? undefined : percent}
        aria-valuetext={queued ? 'Queued, waiting for the import worker' : undefined}
      >
        {queued ? (
          // A freshly committed import has nothing processed yet; an empty
          // bar reads as "nothing happened". Show motion until the worker
          // settles the first item.
          <div className="h-full w-1/3 animate-pulse rounded-full bg-primary/60 motion-reduce:animate-none" />
        ) : (
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${percent}%` }}
          />
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
        {queued
          ? 'Queued · the import worker picks this up within seconds'
          : `${percent}% complete`}
        {hydrated && updatedAt !== null ? ` · Last updated ${updatedAt}` : null}
      </p>
    </div>
  )
}
