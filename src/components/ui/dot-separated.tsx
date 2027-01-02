// Short facts side by side with dots between them, wrapping where they must.
//
// A dot typed into the text is left dangling at the end or the start of a line
// once the facts wrap. Instead every fact has a 12 px lane on its left for its
// dot, and the row is pulled one lane out of a clip: a fact that starts a line
// has its lane, and so its dot, hidden. The clip leaves 4 px on the left for a
// focus ring and cuts nothing on the other sides, so 44 px tap areas still work.
import { Children, type ReactNode } from 'react'

export function DotSeparated({ items }: Readonly<{ items: readonly ReactNode[] }>) {
  const facts = Children.toArray(items)
  if (facts.length === 0) return null
  return (
    <span
      data-slot="dot-separated"
      className="block min-w-0 [clip-path:inset(-100vmax_-100vmax_-100vmax_-4px)]"
    >
      <span className="-ml-3 flex flex-wrap items-baseline">
        {facts.map((fact, index) => [
          // The words of two facts must not run together where only the text is read.
          index > 0 ? ' ' : null,
          <span key={index} className="min-w-0 pl-3">
            {index > 0 && (
              <span
                aria-hidden="true"
                className="-ml-3 inline-block w-3 text-center text-muted-foreground"
              >
                ·{' '}
              </span>
            )}
            {fact}
          </span>,
        ])}
      </span>
    </span>
  )
}
