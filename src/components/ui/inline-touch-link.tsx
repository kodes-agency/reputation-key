import type { ComponentProps } from 'react'
import { createLink } from '@tanstack/react-router'
import { inlineLinkClass } from './inline-link'
function TouchAnchor({
  className,
  underline,
  size,
  ...props
}: ComponentProps<'a'> & Readonly<{ underline?: 'hover' | 'always'; size?: 'sm' }>) {
  return (
    <a
      data-slot="inline-link"
      className={inlineLinkClass({
        underline,
        size,
        className: `inline-flex items-center max-md:min-h-(--control-touch) ${className ?? ''}`,
      })}
      {...props}
    />
  )
}
/** A standalone InlineLink with the shared phone touch height. Kept out of first paint. */
export const TouchInlineLink = createLink(TouchAnchor)
