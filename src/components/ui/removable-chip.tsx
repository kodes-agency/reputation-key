import type * as React from 'react'
import { ArrowDownUp, X } from 'lucide-react'

import { cn } from '#/shared/class-names/utils'

const VARIANT_CLASS = {
  filter: 'bg-background pl-3 hover:bg-muted',
  order: 'border-dashed bg-muted pl-2.5 hover:bg-accent',
}

type Props = Omit<
  React.ComponentProps<'button'>,
  'aria-label' | 'children' | 'onClick' | 'type'
> &
  Readonly<{
    /** What the chip says: the filter, the property. */
    label: string
    /** What pressing it does, as its name: "Remove filter: Reviews", "Remove The Harbor". */
    removeLabel: string
    /**
     * `filter`: something left out, or something chosen. `order`: the way a list is
     * sorted, which leaves nothing out, so it must not read as one more filter.
     */
    variant?: keyof typeof VARIANT_CLASS
    onRemove: (event: React.MouseEvent<HTMLButtonElement>) => void
  }>

/**
 * A choice made, shown as a pill you press to take back. The whole chip is the
 * button, with the X as its cue. It is 32px tall from `md`, and below it a tap
 * target: `--control-touch` is the minimum (44px). A mutually exclusive choice
 * (radio pills) is a different thing and keeps its own anatomy.
 */
export function RemovableChip({
  label,
  removeLabel,
  variant = 'filter',
  onRemove,
  className,
  ...props
}: Props) {
  return (
    <button
      type="button"
      data-slot="removable-chip"
      aria-label={removeLabel}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1 rounded-full border pr-2 text-xs font-medium transition-colors focus-ring max-md:min-h-(--control-touch)',
        VARIANT_CLASS[variant],
        className,
      )}
      onClick={onRemove}
      {...props}
    >
      {variant === 'order' && <ArrowDownUp aria-hidden="true" className="size-3.5" />}
      {label}
      <X aria-hidden="true" className="size-3.5" />
    </button>
  )
}
