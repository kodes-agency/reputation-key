// The small parts the Ratings bands share: the ink of each star rating and a
// change drawn as its number, an arrow and a colour that is never the only
// carrier of meaning.
import { ArrowDown, ArrowUp } from 'lucide-react'
import { cn } from '#/shared/class-names/utils'
import type { ChangeView } from './ratings-words'

/**
 * One ink for each star rating, light to dark by how good the news is: five is
 * the green the app uses for good news, one the red it uses for bad, and three
 * the neutral between. The inks come from the theme's own tokens, so both
 * themes get them.
 */
export const STAR_INK: Readonly<Record<number, string>> = Object.freeze({
  5: 'var(--positive)',
  4: 'color-mix(in oklab, var(--positive) 55%, var(--card))',
  3: 'var(--muted-foreground)',
  2: 'color-mix(in oklab, var(--negative) 55%, var(--card))',
  1: 'var(--negative)',
})

/** The ink of the earlier period beside the current one. */
export const EARLIER_INK = 'color-mix(in oklab, var(--muted-foreground) 35%, var(--card))'

export function StarSwatch({ stars }: Readonly<{ stars: number }>) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-2.5 shrink-0 rounded-sm"
      style={{ background: STAR_INK[stars] }}
    />
  )
}

/**
 * A change as its number: "+3 · +50%", "+0.2★", "+9 pts". Only a move past
 * ordinary ups and downs wears green or red and an arrow; a smaller one keeps
 * its number in grey. Where a rise is bad news (1 to 3 stars) the colours swap.
 */
export function RatingsChange({
  view,
  className,
}: Readonly<{ view: ChangeView; className?: string }>) {
  const Arrow = view.direction === 'up' ? ArrowUp : ArrowDown
  const good = (view.direction === 'up') === view.risingIsGood
  const ink =
    !view.moved || view.direction === 'flat'
      ? 'text-muted-foreground'
      : good
        ? 'text-positive'
        : 'text-negative'
  return (
    <span
      data-slot="ratings-change"
      data-direction={view.moved ? view.direction : 'flat'}
      className={cn(
        'inline-flex items-center gap-0.5 text-sm font-medium tabular-nums',
        ink,
        className,
      )}
    >
      {view.moved && view.direction !== 'flat' ? (
        <Arrow aria-hidden="true" className="size-3.5 shrink-0" />
      ) : null}
      {view.direction === 'flat' ? null : <span className="sr-only">{view.lead} </span>}
      {view.text}
    </span>
  )
}
