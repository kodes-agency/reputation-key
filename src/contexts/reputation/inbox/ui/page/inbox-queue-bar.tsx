// What the compact layout has in place of the queue rail (ADR 0057, amended
// 2026-10-28 and 2027-01-02): one button naming the queue in view, which opens the
// rail's sections in a bottom sheet, and a row above the list whose chip jumps to
// the other kind's open work. The button stands in the list header's one bar: 44px
// controls on a 60px bar below md, and 36px controls on a 52px bar from md.
import { useState, type ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { IconButton } from '#/components/ui/icon-button'
import { NavCount } from '#/components/ui/nav-count'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '#/components/ui/sheet'
import type { InboxQueue, InboxQueueCounts } from '#/contexts/reputation/public-api'
import { InboxQueueList } from './inbox-queue-list'
import {
  drawnSections,
  otherKindShortcut,
  type InboxQueueViewer,
} from './inbox-queue-sections'
import { ANY_AGE_LABEL, queueCount, queueItem } from './inbox-queues'

type QueueProps = Readonly<{
  queue: InboxQueue
  counts: InboxQueueCounts | undefined
  viewer: InboxQueueViewer
  onQueueChange: (queue: InboxQueue) => void
}>

type Props = QueueProps &
  Readonly<{
    /**
     * All open holds every age (a named period or topic): the button says so and shows
     * no number, because the queue's own number leaves older Reviews out.
     */
    showsEveryAge: boolean
    /**
     * A filter narrows the list: the button shows no number, because the queue's own
     * number beside the filtered list would read as the number of that list.
     */
    filtered: boolean
    /**
     * The property select, above the queues because it decides their counts; nothing
     * when there is no property choice to offer. `onChosen` closes the sheet.
     */
    scopeControl?: (onChosen: () => void) => ReactNode
  }>

/** The queue sheet: the rail's sections, with 44 px rows, in the pattern of "Sort and filter". */
function QueueSheetContent({
  queue,
  counts,
  viewer,
  scopeControl,
  onQueueChange,
}: QueueProps & Readonly<{ scopeControl: ReactNode }>) {
  return (
    <SheetContent
      side="bottom"
      showCloseButton={false}
      data-inbox-queue-sheet
      className="max-h-[85dvh] gap-0 rounded-t-xl p-0"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b px-4">
        <SheetTitle className="text-base">Queues</SheetTitle>
        <SheetClose asChild>
          <IconButton variant="ghost" className="-mr-3.5" label="Close" tooltip={false}>
            <X />
          </IconButton>
        </SheetClose>
      </div>
      <SheetDescription className="sr-only">
        Choose which queue the list shows.
      </SheetDescription>
      {scopeControl && <div className="shrink-0 px-4 pt-3">{scopeControl}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <InboxQueueList
          sections={drawnSections(viewer, counts, queue)}
          queue={queue}
          counts={counts}
          density="sheet"
          onSelect={onQueueChange}
        />
      </div>
    </SheetContent>
  )
}

export function InboxQueueBar({
  queue,
  counts,
  viewer,
  showsEveryAge,
  filtered,
  scopeControl,
  onQueueChange,
}: Props) {
  const [open, setOpen] = useState(false)
  const current = queueItem(queue, viewer.canManageReplies)
  const CurrentGlyph = current.icon
  const count = showsEveryAge || filtered ? null : queueCount(counts, queue)

  function choose(next: InboxQueue) {
    setOpen(false)
    if (next !== queue) onQueueChange(next)
  }

  return (
    <div data-inbox-queue-bar className="flex min-w-0 flex-1">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button
            variant="raised"
            data-inbox-queue-button
            // Below 360 px the glyph is what would cut the queue's own name short.
            className="min-w-0 shrink justify-start gap-1.5 font-medium max-[360px]:gap-1 max-[360px]:has-[>svg]:px-2.5"
          >
            <CurrentGlyph aria-hidden="true" className="max-[360px]:hidden" />
            <span className="truncate">
              {showsEveryAge ? ANY_AGE_LABEL : current.label}
            </span>
            {count !== null && count > 0 && (
              <NavCount tone={queue === 'escalated' ? 'negative' : 'default'}>
                {count}
              </NavCount>
            )}
            <ChevronDown aria-hidden="true" className="opacity-60" />
          </Button>
        </SheetTrigger>
        <QueueSheetContent
          queue={queue}
          counts={counts}
          viewer={viewer}
          scopeControl={scopeControl?.(() => setOpen(false))}
          onQueueChange={choose}
        />
      </Sheet>
    </div>
  )
}

/**
 * The way to the other kind's open queue, as the first thing in the list: it scrolls
 * away with the rows, so the bar above stays one bar.
 */
export function InboxQueueShortcutRow({
  queue,
  counts,
  viewer,
  onQueueChange,
}: QueueProps) {
  const shortcut = otherKindShortcut(queue, viewer, counts)
  if (shortcut === null) return null
  return (
    // On a phone the chip has 8px of ground above it, the bar's, and 8px under it.
    <div className="flex min-h-13 items-center border-b px-4 max-md:border-b-0 max-md:px-3 max-md:pb-2">
      <Button
        variant="raised"
        data-inbox-queue-chip
        // On a phone the list clips right above the chip: its focus ring is drawn inside.
        className="rounded-full px-3 font-medium max-md:focus-visible:-outline-offset-2"
        onClick={() => onQueueChange(shortcut.item.key)}
      >
        {shortcut.item.label}
        <NavCount className="text-foreground">{shortcut.count}</NavCount>
      </Button>
    </div>
  )
}
