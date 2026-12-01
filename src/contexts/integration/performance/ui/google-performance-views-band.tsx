// "Is your profile being seen more?": the answer in one sentence, the totals as
// a readout, the chart (a slot, drawn by the chart slice) and the busiest
// weekday with its panel.
import type { ReactNode } from 'react'
import { CalendarDays, Eye } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { CheckInSection } from '#/components/ui/check-in-section'
import { formatNumber } from '#/shared/format/format'
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import {
  BandDisclosure,
  BandSwatch,
  READOUT_GRID,
  ReadoutCell,
} from '#/components/ui/check-in-parts'
import { BAND_INK, GooglePerformanceChange } from './google-performance-band-parts'
import {
  GOOGLE_PERFORMANCE_SEASONAL_ACTION,
  GOOGLE_PERFORMANCE_SEASONAL_NUDGE,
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
const MIN_BAR_PERCENT = 2
const number = (value: number): string => formatNumber(Math.round(value))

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
      <ReadoutCell
        term={
          <>
            <BandSwatch ink={BAND_INK.now} /> {googlePerformanceUsedRange(used.current)}
          </>
        }
      >
        {number(current)}
        {lengths ? <small className="text-xs font-normal"> {days} days</small> : null}
      </ReadoutCell>
      {ready && change ? (
        <>
          <ReadoutCell
            term={
              <>
                <BandSwatch ink={BAND_INK.before} />{' '}
                {googlePerformanceUsedRange(
                  used.comparison,
                  googlePerformanceComparisonYearShown(used),
                )}
              </>
            }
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
            <GooglePerformanceChange change={change} className="text-base" />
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

function WeekdayBar({
  value,
  max,
  ink,
}: Readonly<{ value: number | null; max: number; ink: string }>) {
  if (value === null) return null
  return (
    <span
      className={`w-2.5 rounded-t-sm ${ink}`}
      style={{ height: `${Math.max(MIN_BAR_PERCENT, (value / max) * 100)}%` }}
    />
  )
}

function WeekdayPanel({
  report,
  weekdays,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  weekdays: GooglePerformanceWeekdays
}>) {
  const used = googlePerformanceUsedDays(report)
  const max = Math.max(
    1,
    ...weekdays.columns.flatMap((column) => [
      column.current ?? 0,
      column.comparison ?? 0,
    ]),
  )
  const label = weekdays.columns
    .map(
      (column) =>
        `${column.name} ${column.current === null ? 'none yet' : number(column.current)}${column.comparison === null ? '' : `, earlier ${number(column.comparison)}`}`,
    )
    .join('; ')
  const hasEarlier = weekdays.columns.some((column) => column.comparison !== null)
  return (
    <div className="flex flex-col gap-2">
      <div
        role="img"
        aria-label={`${weekdays.short ? 'Profile views on each day' : 'Average profile views a day by weekday'}. ${label}`}
        className="grid grid-cols-7 gap-1"
      >
        {weekdays.columns.map((column) => (
          <div key={column.weekday} className="flex min-w-0 flex-col items-center gap-1">
            <span className="text-xs tabular-nums">
              {column.current === null ? '–' : number(column.current)}
            </span>
            <span className="flex h-20 items-end gap-0.5">
              <WeekdayBar value={column.comparison} max={max} ink={BAND_INK.before} />
              <WeekdayBar
                value={column.current}
                max={max}
                ink={
                  weekdays.top.includes(column.weekday) ? BAND_INK.now : BAND_INK.nowSoft
                }
              />
            </span>
            <span className="text-xs text-muted-foreground">{column.short}</span>
          </div>
        ))}
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <BandSwatch ink={BAND_INK.now} />
          {weekdays.short ? 'Each day' : 'Average a day'},{' '}
          {googlePerformanceUsedRange(used.current)}
        </span>
        {hasEarlier ? (
          <span className="inline-flex items-center gap-1.5">
            <BandSwatch ink={BAND_INK.before} />
            {googlePerformanceUsedRange(
              used.comparison,
              googlePerformanceComparisonYearShown(used),
            )}
          </span>
        ) : null}
      </p>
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
        {readout ?? <TotalsReadout report={report} />}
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
