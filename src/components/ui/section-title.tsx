// The title of a section of a page that is not a Card. A `CardTitle` titles a Card;
// this titles everything else, at the same scale.
//
// The level is the outline, the size is the scale: an h2 is a section under the page's
// one h1 (`text-base`, semibold), an h3 is a part of a section (`text-sm`, medium). A
// part is never the first heading under the h1. `scale={2}` draws a part at the size of a
// section, where the parts are what the page is about (a list of things to do).
import type { ComponentProps } from 'react'
import { cn } from '#/shared/class-names/utils'

const LEVEL = {
  2: { tag: 'h2', className: 'text-base font-semibold' },
  3: { tag: 'h3', className: 'text-sm font-medium' },
} as const

type Level = keyof typeof LEVEL
type Props = Omit<ComponentProps<'h2'>, 'ref'> & { level?: Level; scale?: Level }

export function SectionTitle({ level = 2, scale = level, className, ...props }: Props) {
  const { tag: Tag } = LEVEL[level]
  return (
    <Tag
      data-slot="section-title"
      className={cn(LEVEL[scale].className, className)}
      {...props}
    />
  )
}
