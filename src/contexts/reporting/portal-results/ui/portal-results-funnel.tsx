// "How guests moved" (board 07): the steps from a scan to Google as a table, the
// earlier period beside each while comparing. Each count has its change as a
// number; a share of the step before has its change in points.
import { MetricDelta } from '#/components/ui/metric-delta'
import { SectionTitle } from '#/components/ui/section-title'
import type { PortalAnalyticsData } from '#/contexts/reporting/portal-results/contracts'
import { funnelCount, funnelOf, type FunnelRow } from './portal-results-funnel-model'

const SHARE_OF: Readonly<Partial<Record<FunnelRow['key'], string>>> = {
  ratings: 'of scans',
  googleOpens: 'of those who rated',
}

function ChangeCell({ row }: Readonly<{ row: FunnelRow }>) {
  if (row.change === null) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <MetricDelta
        unit="count"
        value={row.change.diff}
        percent={row.change.percent}
        noise={row.change.noise}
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

export function PortalResultsFunnel({ data }: Readonly<{ data: PortalAnalyticsData }>) {
  const funnel = funnelOf(data)
  return (
    <section className="space-y-3" aria-labelledby="results-funnel">
      <SectionTitle id="results-funnel">How guests moved</SectionTitle>
      {funnel.matchedDays !== null ? (
        <p className="text-sm text-muted-foreground">
          Same {funnel.matchedDays} days in both periods.
        </p>
      ) : null}
      <div className="overflow-x-auto pb-2">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">
            Scans, ratings, Google opens and private notes
            {funnel.label ? `, ${funnel.label}` : ''}
          </caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pr-3 pb-2 font-medium">
                Step
              </th>
              <th scope="col" className="pr-3 pb-2 text-right font-medium">
                Now
              </th>
              {funnel.comparing ? (
                <>
                  <th scope="col" className="pr-3 pb-2 text-right font-medium">
                    Earlier
                  </th>
                  <th scope="col" className="pb-2 text-right font-medium">
                    Change
                  </th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {funnel.rows.map((row) => (
              <tr key={row.key} className="border-t align-top">
                <th scope="row" className="py-2 pr-3 font-normal">
                  {row.label}
                </th>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {funnelCount(row.value)}
                  {row.share ? (
                    <span className="block text-muted-foreground">{row.share}</span>
                  ) : null}
                </td>
                {funnel.comparing ? (
                  <>
                    <td className="py-2 pr-3 text-right text-muted-foreground tabular-nums">
                      {row.key === 'taps' ? '—' : funnelCount(row.earlier)}
                      {row.earlierShare ? (
                        <span className="block">{row.earlierShare}</span>
                      ) : null}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      <ChangeCell row={row} />
                    </td>
                  </>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {funnel.comparing && funnel.label ? (
        <p className="text-xs text-muted-foreground">
          Earlier {funnel.label.replace(/^vs /, '')}. Link taps are counted for the whole
          period only.
        </p>
      ) : null}
    </section>
  )
}
