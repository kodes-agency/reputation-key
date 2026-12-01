// "What did they do?": website visits, taps on Call, directions, messages and
// bookings as paired now/before bars. The count change comes first, then the
// percent; a noise-level move keeps its number in grey. A row opens its days.
import { useState, type ReactNode } from 'react'
import { ChevronDown, MousePointerClick } from 'lucide-react'
import { CheckInSection } from '#/components/ui/check-in-section'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { cn } from '#/shared/class-names/utils'
import { formatLocalDate, formatNumber } from '#/shared/format/format'
import type {
  GooglePerformanceMetricKey,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { googlePerformanceWindowDates } from '../contracts'
import { BandSwatch } from '#/components/ui/check-in-parts'
import { BAND_INK, GooglePerformanceChange } from './google-performance-band-parts'
import {
  googlePerformanceActionRows,
  googlePerformanceActionsAnswer,
  googlePerformanceActionsHint,
  googlePerformanceComparisonReady,
  googlePerformanceComparisonYearShown,
  googlePerformanceUsedDays,
  googlePerformanceUsedRange,
  type GooglePerformanceActionRow,
} from './google-performance-words'

const BAR_SCALE = 82
const MIN_BAR_PERCENT = 0.4
const number = (value: number): string => formatNumber(Math.round(value))

function Bar({ value, top, ink }: Readonly<{ value: number; top: number; ink: string }>) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-2 min-w-0 flex-1 items-center">
        <span
          className={cn('h-2 rounded-r-sm', ink)}
          style={{ width: `${Math.max(MIN_BAR_PERCENT, (value / top) * BAR_SCALE)}%` }}
        />
      </span>
      <span className="w-12 shrink-0 text-right text-xs tabular-nums">
        {number(value)}
      </span>
    </span>
  )
}

/** The default days of a row: a day to a line, newest first, the earlier day beside it. */
function ActionDays({
  report,
  metricKey,
  name,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  metricKey: GooglePerformanceMetricKey
  name: string
}>) {
  const daily = report.daily.find((series) => series.key === metricKey)
  const currentDates = googlePerformanceWindowDates(report.period.current)
  const earlierDates = report.period.comparison
    ? googlePerformanceWindowDates(report.period.comparison)
    : []
  const day = (date: string | undefined) =>
    date ? (formatLocalDate(date, { year: false }) ?? date) : '–'
  const figure = (value: number | null | undefined) =>
    value == null ? '–' : number(value)
  const showEarlier = daily?.comparison != null
  return (
    <div
      role="region"
      aria-label={`${name} by day, scrollable`}
      tabIndex={0}
      className="max-h-64 overflow-auto rounded-md border"
    >
      <table className="w-full text-sm tabular-nums">
        <caption className="sr-only">{name} in property-local dates</caption>
        <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-1.5 font-normal">Day</th>
            <th className="px-3 py-1.5 text-right font-normal">{name}</th>
            {showEarlier ? (
              <>
                <th className="px-3 py-1.5 font-normal">Earlier day</th>
                <th className="px-3 py-1.5 text-right font-normal">{name}</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {currentDates
            .map((date, offset) => ({ date, offset }))
            .reverse()
            .map(({ date, offset }) => (
              <tr key={date} className="border-t">
                <td className="px-3 py-1.5">{day(date)}</td>
                <td className="px-3 py-1.5 text-right">
                  {figure(daily?.current[offset])}
                </td>
                {showEarlier ? (
                  <>
                    <td className="px-3 py-1.5 text-muted-foreground">
                      {day(earlierDates[offset])}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {figure(daily?.comparison?.[offset])}
                    </td>
                  </>
                ) : null}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  )
}

function ActionRow({
  report,
  row,
  top,
  open,
  onToggle,
  renderDays,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  row: GooglePerformanceActionRow
  top: number
  open: boolean
  onToggle: () => void
  renderDays?: (key: GooglePerformanceMetricKey) => ReactNode
}>) {
  const days = Math.max(
    1,
    report.metrics.find((m) => m.key === row.key)?.current.days ?? 1,
  )
  return (
    <Collapsible open={open} onOpenChange={onToggle} asChild>
      <li className="border-t first:border-t-0">
        <CollapsibleTrigger
          aria-label={`${row.name}: ${row.said}. ${open ? 'Hide' : 'Show'} its days.`}
          className="focus-ring grid min-h-11 w-full grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1 rounded-md py-2 text-left hover:bg-accent/40 @lg:grid-cols-[11rem_1fr_auto_auto]"
        >
          <span className="flex min-w-0 flex-col">
            <b className="text-sm font-medium">{row.name}</b>
            <small className="text-xs text-muted-foreground">{row.note}</small>
          </span>
          <span
            className="order-last col-span-3 flex min-w-0 flex-col gap-1 @lg:order-none @lg:col-span-1"
            aria-hidden="true"
          >
            <Bar value={row.current} top={top} ink={BAND_INK.now} />
            {row.comparison !== null ? (
              <Bar value={row.comparison} top={top} ink={BAND_INK.before} />
            ) : null}
          </span>
          <span aria-hidden="true" className="justify-self-end text-right">
            {row.change ? (
              <GooglePerformanceChange change={row.change} />
            ) : (
              <span className="text-sm text-muted-foreground tabular-nums">
                {number(row.current / days)} a day
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-3.5 text-muted-foreground transition-transform',
              open && 'rotate-180',
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="pb-3">
          {renderDays ? (
            renderDays(row.key)
          ) : (
            <ActionDays report={report} metricKey={row.key} name={row.name} />
          )}
        </CollapsibleContent>
      </li>
    </Collapsible>
  )
}

/**
 * `renderDays` draws a row's days when it opens (the chart slice's day chart);
 * without it the row opens a table of days.
 */
export function GooglePerformanceActionsBand({
  report,
  renderDays,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  renderDays?: (key: GooglePerformanceMetricKey) => ReactNode
}>) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const rows = googlePerformanceActionRows(report)
  // One scale for every row, so small counts stay small.
  const top = Math.max(1, ...rows.flatMap((row) => [row.current, row.comparison ?? 0]))
  const used = googlePerformanceUsedDays(report)
  return (
    <CheckInSection
      title="What did they do?"
      icon={<MousePointerClick aria-hidden="true" className="size-4" />}
      answer={googlePerformanceActionsAnswer(report, rows)}
      hint={googlePerformanceActionsHint(report)}
    >
      <div className="@container flex flex-col gap-2 py-2">
        {googlePerformanceComparisonReady(report) ? (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <BandSwatch ink={BAND_INK.now} />
              {googlePerformanceUsedRange(used.current)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <BandSwatch ink={BAND_INK.before} />
              {googlePerformanceUsedRange(
                used.comparison,
                googlePerformanceComparisonYearShown(used),
              )}
            </span>
          </p>
        ) : null}
        <ul>
          {rows.map((row) => (
            <ActionRow
              key={row.key}
              report={report}
              row={row}
              top={top}
              open={openKey === row.key}
              onToggle={() => setOpenKey(openKey === row.key ? null : row.key)}
              renderDays={renderDays}
            />
          ))}
        </ul>
      </div>
    </CheckInSection>
  )
}
