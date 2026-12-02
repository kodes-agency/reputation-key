import type {
  PortalResultsSeries,
  PortalVersionMarker,
} from '#/contexts/reporting/portal-results/contracts'
import { CompareKey } from '#/components/ui/compare-key'
import { PairedColumns } from '#/components/ui/paired-columns'
import {
  COLUMNS_THAT_ALL_PRINT_THEIR_COUNT,
  trendModel,
} from './portal-results-trend-model'
import type { TrendComparison } from './portal-results-trend-key'

/**
 * Scans on one baseline, each day or week a column. With the Compare switch on,
 * the compared period's column stands grey beside it with its value printed
 * (VISUAL-SYSTEM §7); where counting began part-way the shown column stands
 * alone over a hatch band.
 */
export function PortalResultsTrend({
  series,
  markers,
  comparison = null,
}: Readonly<{
  series: PortalResultsSeries
  markers: readonly PortalVersionMarker[]
  comparison?: TrendComparison | null
}>) {
  const model = trendModel(series, markers, comparison?.compare ?? null)
  if (!model) return null
  const unit = series.bucketDays === 1 ? 'day' : 'week'
  const many = model.items.length > COLUMNS_THAT_ALL_PRINT_THEIR_COUNT
  return (
    <div className="flex flex-col gap-2">
      <PairedColumns
        caption={`Scans each ${unit}`}
        columns={model.items}
        showCompared={comparison !== null}
        label={`Scans; use left and right arrows to inspect each ${unit}.`}
        hint={many ? 'Hover or tap a column to see its number.' : ''}
        notCountedWords={model.notCountedWords}
        compareKey={
          comparison === null ? undefined : (
            <CompareKey
              shape="bar"
              shown={comparison.key.shown}
              compared={comparison.key.compared}
            />
          )
        }
      />
      {model.partialCaption ? (
        <p className="text-sm text-muted-foreground">{model.partialCaption}</p>
      ) : null}
      {model.updates ? (
        <p className="text-sm text-muted-foreground">{model.updates}</p>
      ) : null}
    </div>
  )
}
