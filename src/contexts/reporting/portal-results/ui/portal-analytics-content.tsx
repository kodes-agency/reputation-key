import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
import { BusyBar } from '#/components/ui/progress-bar'
import { cn } from '#/shared/class-names/utils'
import type { PeriodSelection } from '#/components/ui/period-control-words'
import { emptyResults } from './portal-results-empty'
import { EmptyResultsPanel } from './portal-results-empty-panels'
import type { PortalResultsPlace } from './portal-results-place'
import { PortalResultsToolbar } from './portal-results-toolbar'
import { PortalResultsCards } from './portal-results-cards'
import { PortalResultsDetail } from './portal-results-detail'

type Props = Readonly<{
  data: PortalAnalyticsData
  onSelectionChange: (selection: PeriodSelection) => void
  /** What was just chosen and is still loading: the figures below are the ones before it. */
  pending?: PeriodSelection | null
  busy?: boolean
  place?: PortalResultsPlace
}>

/** One question per card; the optional detail stays behind one disclosure. */
export function PortalAnalyticsContent({
  data,
  onSelectionChange,
  pending = null,
  busy = false,
  place,
}: Props) {
  const empty = emptyResults(data, {
    comparing: data.comparePeriod !== null,
    isLive: place?.isLive ?? true,
    scansCounted: place?.scansCounted ?? true,
  })
  return (
    <div className="@container flex flex-col gap-4 md:gap-6" aria-busy={busy}>
      <PortalResultsToolbar
        periodView={data.periodView}
        timezone={data.period.timezone}
        currentStartLocalDate={data.localDays.start}
        currentEndLocalDate={data.localDays.end}
        pending={pending}
        onSelectionChange={onSelectionChange}
      />
      {place?.skipPrivateRating ? (
        <p className="text-sm text-muted-foreground">
          This portal is set to skip the private rating, so it collects no new ratings or
          notes once published.
        </p>
      ) : null}
      {busy ? <BusyBar label="Loading results" /> : null}
      <div
        inert={busy}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-300 motion-reduce:transition-none md:gap-6',
          busy && 'opacity-50',
        )}
      >
        {empty && empty.kind !== 'quiet' ? (
          <EmptyResultsPanel empty={empty} place={place} />
        ) : (
          <>
            <PortalResultsCards data={data} place={place} />
            <PortalResultsDetail data={data} />
          </>
        )}
      </div>
    </div>
  )
}
