// What the bands on a Property's Google page share: a change drawn as its count
// then its percent, and the chart inks.
import { ArrowDown, ArrowUp } from 'lucide-react'
import { cn } from '#/shared/class-names/utils'
import type { GooglePerformanceChangeV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { googlePerformanceChangeWords } from './google-performance-words'

/** Swatch ink: the one place the bands name a chart token. */
export const BAND_INK = {
  now: 'bg-chart-1',
  nowSoft: 'bg-chart-1/55',
  before: 'bg-muted-foreground/35',
  beforeSoft: 'bg-muted-foreground/20',
  maps: 'bg-chart-1',
  search: 'bg-chart-2',
  phone: 'bg-chart-4',
  computer: 'bg-chart-5',
  groupName: 'bg-chart-1',
  groupArea: 'bg-chart-2',
  groupWant: 'bg-chart-4',
  groupKind: 'bg-chart-3',
  groupOther: 'bg-muted-foreground/35',
} as const

/**
 * A change as its count, then its percent ("+3 · 50%", "+5 · none before").
 * Always shown, at any size. Only a move past ordinary ups and downs wears
 * the green or red ink and an arrow; a smaller one keeps its number in grey.
 */
export function GooglePerformanceChange({
  change,
  className,
}: Readonly<{ change: GooglePerformanceChangeV2; className?: string }>) {
  const words = googlePerformanceChangeWords(change)
  const Arrow = words.direction === 'up' ? ArrowUp : ArrowDown
  const ink = !words.moved
    ? 'text-muted-foreground'
    : words.direction === 'up'
      ? 'text-positive'
      : 'text-negative'
  return (
    <span
      data-slot="google-performance-change"
      data-direction={words.moved ? words.direction : 'flat'}
      className={cn('inline-flex items-baseline gap-1 text-sm tabular-nums', className)}
    >
      <span className={cn('inline-flex items-center gap-0.5 font-medium', ink)}>
        {words.moved ? <Arrow aria-hidden="true" className="size-3.5 shrink-0" /> : null}
        <span className="sr-only">{words.lead}</span>
        {words.count}
      </span>
      {words.tail ? (
        <span className="text-muted-foreground">
          <span aria-hidden="true">· </span>
          {words.tail}
        </span>
      ) : null}
    </span>
  )
}
