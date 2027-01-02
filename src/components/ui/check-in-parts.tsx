// The small parts the check-in bands share: a colour swatch, a
// closed-until-asked disclosure, and one cell of a readout. Ratings and the
// Google page draw their bands from the same ones.
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { cn } from '#/shared/class-names/utils'

export function BandSwatch({ ink }: Readonly<{ ink: string }>) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-2.5 shrink-0 rounded-sm', ink)}
    />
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
            size="inline"
            touch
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
