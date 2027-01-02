// The period control, followed by what the figures cover: the shown dates while
// nothing is compared, the last whole day
// they are counted through, today so far on its own line, and why there is no
// earlier period to compare with when there is not.
import { PeriodControl } from '#/components/ui/period-control'
import {
  formatPeriodRange,
  type PeriodSelection,
} from '#/components/ui/period-control-words'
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
import { dayCount, zoneTimeLabel } from './portal-results-window'

type Props = Readonly<{
  periodView: PortalAnalyticsData['periodView']
  timezone: string
  /** The first day of the period shown, to say when counting began inside it. */
  currentStartLocalDate: string
  /** The last day of the period shown, to print its dates while Compare is off. */
  currentEndLocalDate: string
  /** What was just chosen and is still loading; the control keeps naming the shown period. */
  pending?: PeriodSelection | null
  onSelectionChange: (selection: PeriodSelection) => void
}>

/**
 * The day counting began, when the page knows it: the first reading is read from
 * just before the earliest window shown, so a date inside the windows is the true
 * first day (nothing is older), while one at their start only says there is data.
 * The month grid disables months wholly before a true first day.
 */
function firstCountedDay(
  view: PortalAnalyticsData['periodView'],
  currentStartLocalDate: string,
): string | null {
  const { dataStartLocalDate: began, earlierDates } = view
  if (began === null) return null
  const earliest =
    earlierDates !== null && earlierDates.start < currentStartLocalDate
      ? earlierDates.start
      : currentStartLocalDate
  return began > earliest ? began : null
}

export function PortalResultsToolbar({
  periodView,
  timezone,
  currentStartLocalDate,
  currentEndLocalDate,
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
        firstDataLocalDate={firstCountedDay(periodView, currentStartLocalDate)}
        profile={PORTAL_RESULTS_PROFILE}
        pending={pending}
        onChange={onSelectionChange}
      />
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        {periodView.compare === 'off' ? (
          <p>
            {formatPeriodRange(
              {
                startLocalDate: currentStartLocalDate,
                endLocalDate: currentEndLocalDate,
                dayCount: dayCount(currentStartLocalDate, currentEndLocalDate),
              },
              Number(periodView.throughLocalDate.slice(0, 4)),
            )}
          </p>
        ) : null}
        <p>
          {throughLine(periodView)}, {zoneTimeLabel(timezone)}
        </p>
        {today ? <p>{today}</p> : null}
        {earlier ? <p>{earlier}</p> : null}
      </div>
    </div>
  )
}
