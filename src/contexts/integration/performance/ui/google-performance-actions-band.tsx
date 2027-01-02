// "What did they do?": website visits, taps on Call, directions, messages and
// bookings as paired rows, the shown period's bar first in the picked ink and the compared
// one thin and grey below it, both counts printed at their ends. The count change comes
// first, then the percent; a noise-level move keeps its number in grey. The headline tests
// the band's total as well as each row. A row opens its days.
import { useState, type ReactNode } from 'react'
import { ChevronDown, MousePointerClick } from 'lucide-react'
import { CheckInSection } from '#/components/ui/check-in-section'
import { CompareKey } from '#/components/ui/compare-key'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { PairedBar } from '#/components/ui/paired-bar'
import { cn } from '#/shared/class-names/utils'
import { formatNumber } from '#/shared/format/format'
import { pairRows } from '#/shared/domain/period/paired-columns'
import type {
  GooglePerformanceMetricKey,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { GooglePerformanceChange } from './google-performance-band-parts'
import { buildSource, tableModel } from './google-performance-compare-readout'
import { googlePerformanceKeyWords } from './google-performance-compare-words'
import {
  googlePerformanceActionRows,
  googlePerformanceActionsAnswer,
  googlePerformanceActionsHint,
  googlePerformanceActionsTone,
  type GooglePerformanceActionRow,
} from './google-performance-actions-words'
import { googlePerformanceBaselineNoun } from './google-performance-baseline-words'
import {
  googlePerformanceComparisonReady,
  googlePerformanceRateWords,
} from './google-performance-words'

const number = (value: number): string => formatNumber(Math.round(value))

/** The days of a row: oldest first, the shown day and its compared day side by side. */
function ActionDays({
  report,
  metricKey,
  name,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  metricKey: GooglePerformanceMetricKey
  name: string
}>) {
  const source = buildSource(report, metricKey)
  if (source === null) return null
  const table = tableModel(source)
  const showCompared = source.comparisonReady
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
            <th className="px-3 py-1.5 text-right font-normal">
              {showCompared ? table.currentHead : name}
            </th>
            {showCompared ? (
              <>
                <th className="px-3 py-1.5 text-right font-normal">
                  {table.comparisonHead}
                </th>
                <th className="px-3 py-1.5 text-right font-normal">Change</th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.key} className="border-t">
              <td className="px-3 py-1.5">{row.day}</td>
              <td className="px-3 py-1.5 text-right">{row.current}</td>
              {showCompared ? (
                <>
                  <td className="px-3 py-1.5 text-right">
                    {row.comparison}
                    <span className="block text-xs text-muted-foreground">
                      {row.comparisonDay}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-right">{row.change}</td>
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
  bars,
  open,
  onToggle,
  renderDays,
}: Readonly<{
  report: PropertyGooglePerformanceReportV2
  row: GooglePerformanceActionRow
  bars: ReturnType<typeof pairRows>[number] | undefined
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
          <span className="order-last col-span-3 min-w-0 @lg:order-none @lg:col-span-1">
            <PairedBar
              shown={{ share: bars?.shownShare ?? 0, text: number(row.current) }}
              compared={
                row.comparison === null || bars?.comparedShare == null
                  ? null
                  : { share: bars.comparedShare, text: number(row.comparison) }
              }
            />
          </span>
          <span aria-hidden="true" className="justify-self-end text-right">
            {row.change ? (
              <GooglePerformanceChange
                change={row.change}
                comparedName={googlePerformanceBaselineNoun(report)}
              />
            ) : (
              <span className="text-sm text-muted-foreground tabular-nums">
                {googlePerformanceRateWords(row.current, days)}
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
  const bars = pairRows(
    rows.map((row) => ({ shown: row.current, compared: row.comparison })),
  )
  const words = googlePerformanceComparisonReady(report)
    ? googlePerformanceKeyWords(report)
    : null
  return (
    <CheckInSection
      title="What did they do?"
      icon={<MousePointerClick aria-hidden="true" className="size-4" />}
      answer={googlePerformanceActionsAnswer(report, rows)}
      hint={googlePerformanceActionsHint(report, rows)}
      tone={googlePerformanceActionsTone(report, rows)}
    >
      <div className="@container flex flex-col gap-2 py-2">
        {words === null ? null : (
          <CompareKey shown={words.shown} compared={words.compared} shape="bar" />
        )}
        <ul>
          {rows.map((row, index) => (
            <ActionRow
              key={row.key}
              report={report}
              row={row}
              bars={bars[index]}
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
