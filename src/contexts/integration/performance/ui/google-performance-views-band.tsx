// "Is your profile being seen more?": the answer in one sentence, the totals as
// a readout, the chart (a slot, drawn by the chart slice) and the busiest
// weekday with its panel.
import type { ReactNode } from 'react'
import { CalendarDays, Eye } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { CheckInSection } from '#/components/ui/check-in-section'
import { formatNumber } from '#/shared/format/format'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { CompareKey } from '#/components/ui/compare-key'
import { PairedColumns } from '#/components/ui/paired-columns'
import { BandDisclosure, READOUT_GRID, ReadoutCell } from '#/components/ui/check-in-parts'
import { GooglePerformanceChange } from './google-performance-band-parts'
import { googlePerformanceKeyWords } from './google-performance-compare-words'
import {
  GOOGLE_PERFORMANCE_SEASONAL_ACTION,
  GOOGLE_PERFORMANCE_SEASONAL_NUDGE,
  googlePerformanceBaselineNoun,
  googlePerformanceComparisonReady,
  googlePerformanceComparisonYearShown,
  googlePerformanceFigures,
  googlePerformanceLengthsDiffer,
  googlePerformanceSeasonalNudge,
  googlePerformanceUsedDays,
  googlePerformanceUsedRange,
  googlePerformanceViewsAnswer,
  googlePerformanceViewsHint,
  googlePerformanceWeekdays,
  type GooglePerformanceWeekdays,
} from './google-performance-words'

const WEEK_DAYS = 7
const number = (value: number): string => formatNumber(Math.round(value))

/** The totals when no chart carries them: the shown total, the compared one and the change. */
function TotalsReadout({
  report,
}: Readonly<{ report: PropertyGooglePerformanceReportV2 }>) {
  const { current, comparison, change, days } = googlePerformanceFigures(report, 'views')
  const used = googlePerformanceUsedDays(report)
  if (days === 0 || current === null)
    return (
      <dl className={READOUT_GRID}>
        <ReadoutCell term="This period" dim>
          Google sent nothing
        </ReadoutCell>
      </dl>
    )
  const lengths = googlePerformanceLengthsDiffer(report, change)
  const ready = googlePerformanceComparisonReady(report) && comparison !== null
  return (
    <dl className={READOUT_GRID}>
      <ReadoutCell term={googlePerformanceUsedRange(used.current)}>
        {number(current)}
        {lengths ? <small className="text-xs font-normal"> {days} days</small> : null}
      </ReadoutCell>
      {ready && change ? (
        <>
          <ReadoutCell
            term={googlePerformanceUsedRange(
              used.comparison,
              googlePerformanceComparisonYearShown(used),
            )}
          >
            {number(comparison)}
            {lengths ? (
              <small className="text-xs font-normal">
                {' '}
                {report.period.comparison?.dayCount} days
              </small>
            ) : null}
          </ReadoutCell>
          <ReadoutCell term="Change">
            <GooglePerformanceChange
              change={change}
              comparedName={googlePerformanceBaselineNoun(report)}
              className="text-base"
            />
          </ReadoutCell>
        </>
      ) : (
        <>
          <ReadoutCell term="A day" dim>
            {number(current / Math.max(1, days))}
          </ReadoutCell>
          {report.comparison.status === 'off' ? null : (
            <ReadoutCell term="Compared with" dim>
              {report.comparison.status === 'failed' ? 'Didn’t load' : 'No figures'}
            </ReadoutCell>
          )}
        </>
      )}
    </dl>
  )
}

function WeekdayPanel({
  report,
  weekdays,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  weekdays: GooglePerformanceWeekdays
}>) {
  const words = googlePerformanceKeyWords(report)
  const label = weekdays.columns
    .map(
      (column) =>
        `${column.name} ${column.current === null ? 'none yet' : number(column.current)}${column.comparison === null ? '' : `, ${words?.compared ?? 'compared'} ${number(column.comparison)}`}`,
    )
    .join('; ')
  const hasCompared = weekdays.columns.some((column) => column.comparison !== null)
  return (
    <div className="flex flex-col gap-2">
      {words === null || !hasCompared ? null : (
        <CompareKey shown={words.shown} compared={words.compared} shape="bar" />
      )}
      <div
        role="img"
        aria-label={`${weekdays.short ? 'Profile views on each day' : 'Average profile views a day by weekday'}. ${label}`}
      >
        <PairedColumns
          caption={weekdays.short ? 'Each day' : 'Average a day'}
          label="Profile views by weekday; use left and right arrows to inspect each day."
          hint=""
          showCompared={hasCompared}
          columns={weekdays.columns.map((column) => ({
            key: String(column.weekday),
            label: column.short,
            shown: column.current,
            compared: column.comparison,
            strong: weekdays.top.includes(column.weekday),
            line: `${column.name} ${column.current === null ? 'none yet' : number(column.current)}${column.comparison === null ? '' : `, ${words?.compared ?? 'compared'} ${number(column.comparison)}`}`,
          }))}
        />
      </div>
    </div>
  )
}

/**
 * `chart` is the day-by-day chart, drawn by the chart slice; `readout` replaces
 * the totals while the chart has a day selected. `onCompareLastYear` makes the
 * seasonal hint a button: the page switches the comparison to last year.
 */
export function GooglePerformanceViewsBand({
  report,
  chart,
  readout,
  onCompareLastYear,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  chart?: ReactNode
  readout?: ReactNode
  onCompareLastYear?: () => void
}>) {
  const { answer, tone } = googlePerformanceViewsAnswer(report)
  const weekdays = googlePerformanceWeekdays(report)
  const weekly = report.period.current.dayCount > WEEK_DAYS * 5
  const nudge = onCompareLastYear && googlePerformanceSeasonalNudge(report)
  return (
    <CheckInSection
      title={
        report.comparison.status === 'off'
          ? 'How many saw your profile?'
          : 'Is your profile being seen more?'
      }
      icon={<Eye aria-hidden="true" className="size-4" />}
      answer={answer}
      hint={googlePerformanceViewsHint(report)}
      tone={tone}
      aside={
        nudge ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sm">
            <span>{GOOGLE_PERFORMANCE_SEASONAL_NUDGE}</span>
            <Button variant="link" size="inline" touch onClick={onCompareLastYear}>
              {GOOGLE_PERFORMANCE_SEASONAL_ACTION}
            </Button>
          </p>
        ) : null
      }
    >
      <div className="flex flex-col gap-3 py-2">
        <p className="text-sm font-medium">
          Profile views {weekly ? 'each week' : 'each day'}
          <span className="font-normal text-muted-foreground">
            {' '}
            · Search and Maps together
          </span>
        </p>
        {readout ?? (chart === undefined ? <TotalsReadout report={report} /> : null)}
        {chart}
        <BandDisclosure
          label="By weekday"
          lead={
            <p className="flex items-center gap-2 text-sm font-medium">
              <CalendarDays aria-hidden="true" className="size-4 text-muted-foreground" />
              {weekdays.line}
            </p>
          }
        >
          <WeekdayPanel report={report} weekdays={weekdays} />
        </BandDisclosure>
      </div>
    </CheckInSection>
  )
}
