// "How guests moved" (board 07): the steps from a scan to Google as paired rows on
// one zero-based scale, the period shown on top and, while comparing, the period
// compared with thin and grey beneath it, its dates named. Each count has its
// change as a number; a share of the step before has its change in points. The
// table twin carries every figure for a screen reader.
import { CompareKey } from '#/components/ui/compare-key'
import { MetricDelta } from '#/components/ui/metric-delta'
import { PairedBars, type PairedBarRow } from '#/components/ui/paired-bars'
import { SectionTitle } from '#/components/ui/section-title'
import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
import { trendComparison } from './portal-results-trend-key'
import { funnelCount, funnelOf, type FunnelRow } from './portal-results-funnel-model'

const SHARE_OF: Readonly<Partial<Record<FunnelRow['key'], string>>> = {
  ratings: 'of scans',
  googleOpens: 'of those who rated',
}

function ChangeCell({
  row,
  comparedName,
}: Readonly<{ row: FunnelRow; comparedName: string }>) {
  if (row.change === null) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <MetricDelta
        unit="count"
        value={row.change.diff}
        percent={row.change.percent}
        noise={row.change.noise}
        noneIn={comparedName}
        comparisonLabel=""
        className="text-xs"
      />
      {row.shareChange ? (
        <MetricDelta
          unit="share"
          value={row.shareChange.diffPoints}
          noise={row.shareChange.noise}
          comparisonLabel={SHARE_OF[row.key] ?? ''}
          className="text-xs"
        />
      ) : null}
    </span>
  )
}

/** What a row prints under its bars: the share of the step before, then the change. */
function RowDetail({
  row,
  comparedName,
}: Readonly<{ row: FunnelRow; comparedName: string }>) {
  if (row.share === null && row.change === null) return null
  return (
    <span className="flex flex-col items-start gap-0.5">
      {row.share ? (
        <span>
          {row.share}
          {row.comparedShare ? ` · ${row.comparedShare} in ${comparedName}` : ''}
        </span>
      ) : null}
      {row.change ? <ChangeCell row={row} comparedName={comparedName} /> : null}
    </span>
  )
}

export function PortalResultsFunnel({ data }: Readonly<{ data: PortalAnalyticsData }>) {
  const funnel = funnelOf(data)
  const comparedName = funnel.comparedName ?? 'the compared period'
  const key = trendComparison(data, new Date().getFullYear())?.key
  const bars: readonly PairedBarRow[] = funnel.rows.map((row) => ({
    key: row.key,
    label: row.label,
    shown: row.value,
    compared: row.key === 'taps' ? null : row.compared,
    detail: <RowDetail row={row} comparedName={comparedName} />,
  }))
  return (
    <section className="space-y-3" aria-labelledby="results-funnel">
      <SectionTitle id="results-funnel">How customers moved</SectionTitle>
      {funnel.matchedDays !== null ? (
        <p className="text-sm text-muted-foreground">
          On the {funnel.matchedDays} days counted in both periods.
        </p>
      ) : null}
      {key === undefined ? null : (
        <CompareKey shape="bar" shown={key.shown} compared={key.compared} />
      )}
      <div aria-hidden="true">
        <PairedBars
          rows={bars}
          labelWidth="6.5rem"
          aria-label="How customers moved, step by step"
        />
      </div>
      <div className="sr-only">
        <table>
          <caption>
            Scans, ratings, Google opens and private notes
            {funnel.label ? `, ${funnel.label}` : ''}
          </caption>
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col">Shown period</th>
              {funnel.comparing ? <th scope="col">{comparedName}</th> : null}
              {funnel.comparing ? <th scope="col">Change</th> : null}
            </tr>
          </thead>
          <tbody>
            {funnel.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>
                  {funnelCount(row.value)}
                  {row.share ? `, ${row.share}` : ''}
                </td>
                {funnel.comparing ? (
                  <td>
                    {row.key === 'taps' ? '—' : funnelCount(row.compared)}
                    {row.comparedShare ? `, ${row.comparedShare}` : ''}
                  </td>
                ) : null}
                {funnel.comparing ? (
                  <td>
                    <ChangeCell row={row} comparedName={comparedName} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {funnel.comparedSentence ? (
        <p className="text-xs text-muted-foreground">
          {funnel.comparedSentence} Link taps are counted for the whole period only.
        </p>
      ) : null}
    </section>
  )
}
