// The key under a comparison chart's title (VISUAL-SYSTEM §4). Two chips, the
// period you picked first and the one you compare it with second, each naming
// its own dates. The swatch has the mark's own shape (a line for lines, a bar for
// bars, a run of category hues when the shown period wears them). It wraps on a
// phone and never truncates.
import { cn } from '#/shared/class-names/utils'

export type CompareKeyShape = 'line' | 'bar' | 'category'

export type CompareKeyProps = Readonly<{
  /** The shown period's window, from `compareKeyWords`: "Aug 1 – 31 · 31 days". */
  shown: string
  /** The compared window. Omit it when only the shown period is drawn. */
  compared?: string
  shape?: CompareKeyShape
  /** `category` only: the shown chip's hues, in order (CSS colours or tokens). */
  categoryInks?: readonly string[]
  className?: string
}>

const SHOWN_INK = 'var(--chart-1)'
const COMPARED_INK = 'var(--chart-compared)'
const COMPARED_FILL = 'var(--chart-compared-fill)'

function ShownSwatch({
  shape,
  categoryInks,
}: Pick<CompareKeyProps, 'shape' | 'categoryInks'>) {
  if (shape === 'category') {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-2.5 w-6 shrink-0 overflow-hidden rounded-xs"
      >
        {(categoryInks ?? []).map((ink) => (
          <span key={ink} className="h-full flex-1" style={{ background: ink }} />
        ))}
      </span>
    )
  }
  if (shape === 'bar') {
    return (
      <span
        aria-hidden="true"
        className="h-2.5 w-4 shrink-0 rounded-xs"
        style={{ background: SHOWN_INK }}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="h-0.5 w-6 shrink-0 rounded-full"
      style={{ background: SHOWN_INK }}
    />
  )
}

function ComparedSwatch({ shape }: Pick<CompareKeyProps, 'shape'>) {
  if (shape === 'line') {
    return (
      <span
        aria-hidden="true"
        className="h-0 w-6 shrink-0"
        style={{ borderTop: `2px dashed ${COMPARED_INK}` }}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="h-2.5 w-4 shrink-0 rounded-xs border"
      style={{ background: COMPARED_FILL, borderColor: COMPARED_INK }}
    />
  )
}

/** Shown first, compared second. The words carry the dates; the swatch only says which mark. */
export function CompareKey({
  shown,
  compared,
  shape = 'line',
  categoryInks,
  className,
}: CompareKeyProps) {
  return (
    <ul
      data-slot="compare-key"
      className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs', className)}
    >
      <li
        data-period="shown"
        className="inline-flex items-center gap-2 font-medium text-foreground"
      >
        <ShownSwatch shape={shape} categoryInks={categoryInks} />
        <span>{shown}</span>
      </li>
      {compared === undefined ? null : (
        <li
          data-period="compared"
          className="inline-flex items-center gap-2 text-muted-foreground"
        >
          <ComparedSwatch shape={shape === 'category' ? 'bar' : shape} />
          <span>{compared}</span>
        </li>
      )}
    </ul>
  )
}
