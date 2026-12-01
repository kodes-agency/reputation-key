// The period control, followed by what the figures cover: the last whole day
// they are counted through, today so far on its own line, and why there is no
// earlier period to compare with when there is not.
import { PeriodControl } from '#/components/ui/period-control'
import type { PeriodSelection } from '#/components/ui/period-control-words'
import {
  PORTAL_RESULTS_PROFILE,
  comparisonDataStart,
  type PortalAnalyticsData,
} from '#/contexts/reporting/portal-results/contracts'
import {
  currentCoverageNote,
  earlierNote,
  throughLine,
  todaySoFarLine,
} from './portal-results-period-words'
import { zoneTimeLabel } from './portal-results-window'

type Props = Readonly<{
  periodView: PortalAnalyticsData['periodView']
  timezone: string
  /** The first day of the period shown, to say when counting began inside it. */
  currentStartLocalDate: string
  /** What was just chosen and is still loading; the control keeps naming the shown period. */
  pending?: PeriodSelection | null
  onSelectionChange: (selection: PeriodSelection) => void
}>

export function PortalResultsToolbar({
  periodView,
  timezone,
  currentStartLocalDate,
  pending = null,
  onSelectionChange,
}: Props) {
  const today = todaySoFarLine(periodView.todaySoFar)
  const earlier =
    earlierNote(periodView) ?? currentCoverageNote(periodView, currentStartLocalDate)
  return (
    <div className="flex flex-col gap-3">
      <PeriodControl
        period={periodView.period}
        compare={periodView.compare}
        throughLocalDate={periodView.throughLocalDate}
        dataStartLocalDate={comparisonDataStart(
          periodView.dataStartLocalDate,
          periodView.throughLocalDate,
        )}
        profile={PORTAL_RESULTS_PROFILE}
        pending={pending}
        onChange={onSelectionChange}
      />
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p>
          {throughLine(periodView)}, {zoneTimeLabel(timezone)}
        </p>
        {today ? <p>{today}</p> : null}
        {earlier ? <p>{earlier}</p> : null}
      </div>
    </div>
  )
}
