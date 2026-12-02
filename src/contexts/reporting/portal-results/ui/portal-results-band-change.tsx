// How a band's figure moved against the earlier period (or why it has not): the
// shared change line, always a number while the Compare switch is on, grey
// inside ordinary ups and downs.
import { MetricDelta } from '#/components/ui/metric-delta'
import type { BandChange } from './portal-results-check-in'

export function BandChangeLine({ change }: Readonly<{ change: BandChange | null }>) {
  if (change === null) return null
  if (change.kind === 'note') {
    return <p className="text-sm text-muted-foreground">{change.text}</p>
  }
  if (change.kind === 'count') {
    return (
      <MetricDelta
        unit="count"
        value={change.diff}
        percent={change.percent}
        noise={change.noise}
        noneIn={change.label.replace(/^vs /u, '')}
        comparisonLabel={change.label}
        className="text-sm"
      />
    )
  }
  return (
    <MetricDelta
      unit="stars"
      value={change.diff}
      noise={change.noise}
      comparisonLabel={change.label}
      className="text-sm"
    />
  )
}
