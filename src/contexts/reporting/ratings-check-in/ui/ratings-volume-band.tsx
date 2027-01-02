// "Are more guests reviewing?": new reviews each week (each day for 7 days) as
// paired columns, the period you picked on the left and the one you compare it
// with in grey on its right, both counts printed. Counts only: the star mix is
// the band above. Below 10 reviews the columns give way to a sentence that names
// the days: a column of 0 or 1 says less than the dates do.
import { BandDisclosure } from '#/components/ui/check-in-parts'
import { CheckInSection } from '#/components/ui/check-in-section'
import { CompareKey } from '#/components/ui/compare-key'
import { PairedColumns } from '#/components/ui/paired-columns'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table'
import { formatNumber } from '#/shared/format/format'
import type { RatingsCheckIn } from '../contracts'
import { RatingsChange } from './ratings-band-parts'
import { volumeBandView, type VolumeBarView } from './ratings-volume-view'
import { newReviewsText, starsText } from './ratings-words'

type Unit = 'day' | 'week'

/** "Nov 25 – Dec 1" under a narrow column: the start, then "– Dec 1" below it. */
function weekLabels(label: string): { label: string; sublabel: string | null } {
  const [start = label, ...rest] = label.split(' – ')
  return rest.length === 0
    ? { label, sublabel: null }
    : { label: start, sublabel: `– ${rest.join(' – ')}` }
}

function BarsChart({
  bars,
  unit,
}: Readonly<{ bars: readonly VolumeBarView[]; unit: Unit }>) {
  const total = bars.reduce((sum, bar) => sum + bar.count, 0)
  return (
    <PairedColumns
      compact
      label={`New reviews each ${unit}; use left and right arrows to inspect each ${unit}.`}
      caption={`${newReviewsText(total)} in ${bars.length} ${unit === 'day' ? 'days' : 'weeks'}`}
      hint=""
      showCompared={bars.some((bar) => bar.compared !== null)}
      columns={bars.map((bar) => ({
        key: bar.startLocalDate,
        ...weekLabels(bar.axisLabel),
        shown: bar.count,
        figure: bars.length <= 7 ? String(bar.count) : null,
        compared: bar.compared === null ? null : bar.compared.count,
        // A week the compared period does not have (March's fifth against February) draws alone.
        noComparedPair: bar.compared === null,
        line: `${bar.label}: ${newReviewsText(bar.count)}${bar.compared === null ? '' : `, ${bar.compared.label}: ${newReviewsText(bar.compared.count)}`}`,
      }))}
    />
  )
}

function BarsTable({
  bars,
  unit,
}: Readonly<{ bars: readonly VolumeBarView[]; unit: Unit }>) {
  const comparing = bars.some((bar) => bar.compared !== null)
  return (
    <Table aria-label={`New reviews by ${unit}`}>
      <TableHeader>
        <TableRow>
          <TableHead>{unit === 'day' ? 'Day' : 'Week'}</TableHead>
          <TableHead className="text-right">Reviews</TableHead>
          <TableHead className="text-right">Average</TableHead>
          {comparing ? (
            <>
              <TableHead>{unit === 'day' ? 'Compared day' : 'Compared week'}</TableHead>
              <TableHead className="text-right">Reviews</TableHead>
            </>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...bars].reverse().map((bar) => (
          <TableRow key={bar.startLocalDate}>
            <TableCell>{bar.label}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatNumber(bar.count)}
            </TableCell>
            <TableCell className="text-right tabular-nums text-muted-foreground">
              {bar.average === null ? 'under 5' : starsText(bar.average)}
            </TableCell>
            {comparing ? (
              <>
                <TableCell className="text-muted-foreground">
                  {bar.compared?.label ?? '–'}
                </TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {bar.compared === null ? '–' : formatNumber(bar.compared.count)}
                </TableCell>
              </>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function RatingsVolumeBand({ report }: Readonly<{ report: RatingsCheckIn }>) {
  const view = volumeBandView(report)
  const comparing = report.stars.comparison !== null
  return (
    <CheckInSection
      title={
        view.evidence.kind === 'dates'
          ? 'New reviews'
          : `New reviews each ${view.evidence.unit}`
      }
      layout="report"
      answer={comparing || view.evidence.kind === 'dates' ? view.answer : undefined}
      hint={comparing ? view.hint : undefined}
      tone={view.tone}
    >
      <div className="flex flex-col gap-1">
        {view.evidence.kind === 'dates' ? (
          <p data-slot="ratings-days-list" className="text-sm">
            {view.evidence.sentence}
          </p>
        ) : (
          <>
            {view.change === null ? null : <RatingsChange view={view.change} />}
            {view.key === null ? null : (
              <CompareKey
                shown={view.key.shown}
                compared={view.key.compared}
                shape="bar"
              />
            )}
            <BarsChart bars={view.evidence.bars} unit={view.evidence.unit} />
            <BandDisclosure label="Table">
              <BarsTable bars={view.evidence.bars} unit={view.evidence.unit} />
            </BandDisclosure>
          </>
        )}
      </div>
    </CheckInSection>
  )
}
