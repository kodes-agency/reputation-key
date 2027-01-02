// Inbox detail sheet — the mobile surface for the four-region detail pane.
//
// `InboxPageV2` mounts this on its mobile branch and nowhere else: below `md`
// the three-panel `Group` is not rendered at all, and the desktop
// `InboxDetailPanel` is `hidden md:flex`. There is no second instance.
import { useState } from 'react'
import { useIsMobile } from '#/components/hooks/use-mobile'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '#/components/ui/sheet'
import { InboxDetailContent } from './inbox-detail-content'
import { guardInboxEditorEscape } from './page/use-inbox-keyboard-shortcuts'
import type { InboxItem } from '#/contexts/reputation/public-api'
import { InboxDetailHeader } from './inbox-detail-header'
import type { InboxDetailState } from './use-inbox-detail'
import { useCaretLineInView } from './use-caret-line-in-view'
import { useVisualViewport, viewHeight } from './use-visual-viewport'

type Props = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  item: InboxItem | null
  detailState: InboxDetailState
  showPropertyName: boolean
}>

export function InboxDetailSheet({
  open,
  onOpenChange,
  item,
  detailState,
  showPropertyName,
}: Props) {
  // The sheet is dismissed by dropping `itemId` from the search, so `item` goes
  // null in the SAME commit that turns `open` false. Returning null on `item`
  // alone would tear the Radix dialog out of the tree while it is still open: the
  // `data-[state=closed]` slide-out has nothing left to play on, so a sheet
  // covering the whole phone would blink out of existence instead of leaving. Hold
  // the last one — the exit is the only thing it is still needed for, and a
  // reopen overwrites it before anything renders.
  //
  // State, not a ref, and adjusted during render rather than in an effect:
  // React's documented "adjusting state when a prop changes" pattern. A ref
  // cannot do this job — `react-hooks/refs` refuses both the write and the
  // read, and rightly: the exit frame IS a render that has to see the old
  // item, which is the one thing a ref is not allowed to feed. An effect is
  // too late, because the null render has already been committed by then.
  // The `!==` guard is what bounds it: React re-runs this component
  // immediately without committing, the guard is then false, and the second
  // pass is the one that paints.
  const [lastItem, setLastItem] = useState(item)
  if (item !== null && item !== lastItem) setLastItem(item)
  const shownItem = item ?? lastItem
  // Writing a reply takes the whole sheet of a phone. A wider sheet has room for the
  // review and the reply together, also after a phone is turned.
  const isMobile = useIsMobile()
  const [startedWriting, setStartedWriting] = useState(false)
  const writing = startedWriting && isMobile
  // An internal note keeps the whole sheet under an open keyboard: beside the thread it
  // would be left with about one line of its text.
  const viewport = useVisualViewport()
  const keyboard = writing ? viewport : null
  useCaretLineInView(writing, keyboard?.height)
  if (shownItem === null) return null

  const currentItem = detailState.currentItem ?? shownItem
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* Region 1 and region 2 are pinned, region 3 scrolls, region 4 is pinned
          and bounded — the same four regions as the desktop panel, and this is
          the first PR to measure them HERE rather than infer them from there.
          The primitive supplies `fixed inset-y-0 h-full flex flex-col`; `w-full`
          and `gap-0` beat its `w-3/4` and `gap-4` through `twMerge`, and
          `overflow-hidden` replaces the scroller this element used to be.

          v1 measured (pre-toolbar, 44 px controls) at 390x844/320x900/320x568:
          header 0→56, strip 56→101 (44 px of content, its own row), thread
          101→region top and the only element with vertical scroll range, region
          pinned flush to the column's bottom edge (gap 0) in all three. The
          column's own `scrollHeight === clientHeight` everywhere, so nothing
          double-scrolls, and `document.scrollWidth` never exceeds the viewport.
          At 768 px every `max-md:` treatment switches back off, which is how
          the desktop density survives a shared header.

          `max-sm:border-l-0`: the sheet is the whole screen below `sm`, so the
          primitive's 1 px `border-l` would be a stray line at x=0 and would
          shift the 16 px gutter by 1 px. */}
      <SheetContent
        onEscapeKeyDown={guardInboxEditorEscape}
        side="right"
        showCloseButton={false}
        // The first control is the back arrow, whose label would open with the
        // sheet; the sheet itself takes the focus instead.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        // An open keyboard covers the bottom of a fixed sheet, and the send button with it.
        // Its rows read how much is left, as a length and as a name.
        data-view-height={keyboard ? viewHeight(keyboard.height) : undefined}
        style={
          keyboard
            ? {
                ['--view-height' as string]: `${keyboard.height}px`,
                top: keyboard.offsetTop,
                height: keyboard.height,
                bottom: 'auto',
                // Safari reports a closing keyboard only once it has gone, so the screen
                // below the sheet is painted like the writing view and the list does not flash.
                boxShadow: `0 ${keyboard.height}px var(--card)`,
              }
            : undefined
        }
        className="flex w-full flex-col gap-0 overflow-hidden max-sm:border-l-0 sm:max-w-lg"
      >
        {/* Still the dialog's name while a reply is written, but no longer a heading to
            read: the writing view has its own title. */}
        <SheetHeader className="sr-only" hidden={writing}>
          <SheetTitle>
            {currentItem.sourceType === 'review' ? 'Review' : 'Feedback'} detail
          </SheetTitle>
          <SheetDescription className="sr-only">
            Detail view for inbox item {currentItem.id}
          </SheetDescription>
        </SheetHeader>
        {/* `showCloseButton={false}` drops the primitive's own corner X, and
            below `sm` the sheet is `w-full` — there is no overlay left to tap
            and no Escape key on a phone, so this control is the whole exit.
            `back`, not `close`: the row that opened this pushed a history entry
            (`inbox-state-helpers.ts:28`), so leaving is going back to the list,
            and the arrow's glyph sits on the 16 px gutter, the x the list's own
            glyphs and text start at. Nothing here is ever named exactly `Close`. */}
        <div className={writing ? 'hidden' : 'contents'}>
          <InboxDetailHeader
            item={currentItem}
            showPropertyName={showPropertyName}
            detail={detailState.detail}
            googleCheck={detailState.googleCheck}
            dismiss="back"
            onClose={() => onOpenChange(false)}
          />
        </div>

        <InboxDetailContent
          currentItem={currentItem}
          detailState={detailState}
          writing={writing}
          onWritingChange={setStartedWriting}
        />
      </SheetContent>
    </Sheet>
  )
}
