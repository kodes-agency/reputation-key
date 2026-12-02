// The small part the Ratings bands share: a change drawn by the one change
// renderer, so a rating, a share, a count and a time are written the same way
// here as on every other page (VISUAL-SYSTEM §5).
import { MetricDelta } from '#/components/ui/metric-delta'
import type { ChangeView } from './ratings-words'

/**
 * A change as its number: "+3 · +50%", "+0.2★", "+9 pts", "24 hours faster". Only a
 * move past ordinary ups and downs wears green or red and an arrow; a smaller one
 * keeps its number in grey. Where a rise is bad news (1 to 3 stars) the colours swap.
 * `comparisonLabel` names the compared window when the change sits inside a sentence.
 */
export function RatingsChange({
  view,
  comparisonLabel = '',
  className,
}: Readonly<{ view: ChangeView; comparisonLabel?: string; className?: string }>) {
  return (
    <MetricDelta
      {...view.delta}
      noise={!view.moved}
      riseIsBad={!view.risingIsGood}
      comparisonLabel={comparisonLabel}
      className={className}
    />
  )
}
