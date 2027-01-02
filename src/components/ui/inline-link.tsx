import type * as React from 'react'
import { createLink } from '@tanstack/react-router'

import { cn } from '#/shared/class-names/utils'

type InlineLinkOptions = Readonly<{
  /** Underlined on hover (the default), or always, for a link inside a sentence. */
  underline?: 'hover' | 'always'
  /** An independent action gets its own full-height phone target. */
  standalone?: boolean
  /** A link that stands alone names its size; in a sentence it takes the words' size. */
  size?: 'sm'
  className?: string
}>

/** The class list of a link set in a sentence, for an anchor that is not a router link. */
function inlineLinkClass({
  underline = 'hover',
  standalone = false,
  size,
  className,
}: InlineLinkOptions = {}): string {
  return cn(
    'font-medium text-link underline-offset-4 focus-ring',
    underline === 'always' ? 'underline' : 'hover:underline',
    standalone && 'inline-block wrap-anywhere max-md:min-h-(--control-touch) max-md:py-3',
    size === 'sm' && 'text-sm',
    className,
  )
}

function InlineAnchor({
  className,
  underline,
  standalone,
  ...props
}: React.ComponentProps<'a'> & Pick<InlineLinkOptions, 'underline' | 'standalone'>) {
  return (
    <a
      data-slot="inline-link"
      className={inlineLinkClass({ underline, standalone, className })}
      {...props}
    />
  )
}

/**
 * A router link set in a sentence or beside a field: accent ink, medium weight,
 * underlined on hover (`underline="always"` for a link that has to read as one
 * without a pointer). A link that looks like a button is a `Button` with `asChild`.
 */
const InlineLink = createLink(InlineAnchor)

export { InlineLink, inlineLinkClass }
