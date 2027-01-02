// "Load more" for a cursor feed. A list with page numbers (the Portals overview)
// is `PortalOverviewPager`, not this.
//
// While a page loads the button shows a spinner and "Loading…" and is
// `aria-disabled`, not `disabled`: a focused button that becomes disabled drops
// focus to <body> in Chromium, which is outside a non-modal popover. A `Button`
// `pending` is natively disabled, so this one draws its own spinner (the same
// allowance as `RetryButton`).
import { Loader2 } from 'lucide-react'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { Button, type ButtonProps } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'

type Props = Readonly<
  Omit<
    ButtonProps,
    'variant' | 'size' | 'pending' | 'pendingLabel' | 'asChild' | 'children' | 'onClick'
  > & {
    onLoadMore: () => void
    /** A page is loading. */
    loading: boolean
    /** The last attempt failed: the label is "Try again". */
    failed?: boolean
    /** What it loads, when the feed has a noun: "Load earlier activity". */
    label?: string
    size?: 'sm' | 'default'
    /** Fill the column, for a button at the foot of a card. */
    block?: boolean
    /** `raised` where it stands on the page's ground under a card. */
    variant?: 'outline' | 'raised'
  }
>

export function LoadMoreButton({
  onLoadMore,
  loading,
  failed = false,
  label = 'Load more',
  size = 'sm',
  block = false,
  variant = 'outline',
  className,
  ...props
}: Props) {
  const { tryAgain, reloading } = useReadRetry(onLoadMore)
  const busy = loading || reloading
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={() => {
        if (busy) return
        // Only a page that already failed: the first press may hold a selection
        // above it, and nothing yet says this read cannot be answered.
        if (failed) tryAgain()
        else onLoadMore()
      }}
      className={cn('aria-disabled:cursor-default', block && 'w-full', className)}
      {...props}
    >
      {busy ? (
        <>
          <Loader2
            className="animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          Loading…
        </>
      ) : failed ? (
        'Try again'
      ) : (
        label
      )}
    </Button>
  )
}
