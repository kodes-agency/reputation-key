// The small parts the three bands on a Property's Google page share: a change
// drawn as its count then its percent, a swatch, a closed-until-asked
// disclosure, and one cell of a readout.
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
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
} as const

export function BandSwatch({ ink }: Readonly<{ ink: string }>) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-2.5 shrink-0 rounded-sm', ink)}
    />
  )
}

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

/**
 * A link-ink toggle that opens one panel under it, closed until asked. `lead` is
 * what sits at the start of the toggle's row.
 */
export function BandDisclosure({
  label,
  lead,
  phoneOnly = false,
  children,
}: Readonly<{
  label: string
  lead?: ReactNode
  /** Hide the toggle from `@xl` up and show the panel there, always open. */
  phoneOnly?: boolean
  children: ReactNode
}>) {
  return (
    <Collapsible>
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-4',
          phoneOnly && '@xl:hidden',
        )}
      >
        {lead ?? <span />}
        <CollapsibleTrigger asChild>
          <Button
            variant="link"
            size="sm"
            className="[&[data-state=open]>svg]:rotate-180"
          >
            {label}
            <ChevronDown aria-hidden="true" className="size-3.5 transition-transform" />
          </Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent
        // Kept mounted so a wide container can show it whatever the toggle says.
        forceMount={phoneOnly ? true : undefined}
        className={cn('pt-2', phoneOnly && 'data-[state=closed]:hidden @xl:block!')}
      >
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}

/** One term and its figure in a readout. */
export function ReadoutCell({
  term,
  children,
  dim = false,
}: Readonly<{ term: ReactNode; children: ReactNode; dim?: boolean }>) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd
        className={cn(
          'text-lg font-semibold tabular-nums',
          dim && 'text-base font-normal text-muted-foreground',
        )}
      >
        {children}
      </dd>
    </div>
  )
}

/** The cells of a readout: as many to a row as there is room for. */
export const READOUT_GRID =
  'grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-x-4 gap-y-2'
