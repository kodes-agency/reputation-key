import { X } from 'lucide-react'
import type { InboxItem } from '#/contexts/reputation/public-api'
import type { InboxDetailState } from './use-inbox-detail'
import { InboxDetailCopyMenu } from './inbox-detail-copy-menu'
import { BackIconButton } from '#/components/ui/back-icon-button'
import { IconButton } from '#/components/ui/icon-button'
import { kindMarkerWords } from '#/contexts/reputation/inbox/ui/page/inbox-kind-marker'

/**
 * How this pane is left, and therefore where the control sits and what it says.
 *
 * `close` — the desktop panel. The pane shares the viewport with the list it
 * was opened from, the list stays visible and usable beside it, and nothing was
 * navigated to get here: an X at the trailing end dismisses a thing that is
 * merely open. This is the default, so `inbox-detail-panel.tsx` is unchanged
 * and the e2e a11y scan's `Close detail` keeps matching it.
 *
 * `back` — the mobile sheet. Opening an item there IS a navigation: the row
 * pushes `itemId` into the search (`inbox-state-helpers.ts:28`), a history
 * entry and all, and the sheet is `w-full` below `sm`, so it covers the list
 * completely — there is no overlay left to tap past and a phone has no Escape
 * key. The control is the only way back to the list, so it takes the leading
 * edge and is named for where it goes rather than for what it shuts.
 */
export type InboxDetailDismiss = 'close' | 'back'

type Props = Readonly<{
  item: InboxItem
  /** True while the list beside or behind this item spans more than one property. */
  showPropertyName: boolean
  detail: InboxDetailState['detail']
  /** "Check on Google" and the return from Google; absent where neither is offered. */
  googleCheck?: InboxDetailState['googleCheck']
  onClose: () => void
  /** Defaults to the desktop panel's trailing X; see `InboxDetailDismiss`. */
  dismiss?: InboxDetailDismiss
}>

/**
 * Region 1 of the pane: context on the left, the copy menu and the dismissal on
 * the right. Fixed height and `shrink-0` because it shares a bounded flex column
 * with the case toolbar and a pinned composer — without them it compresses
 * first. Case state (status, owner, escalation, reply due) lives in the
 * toolbar, not here.
 *
 * The header holds exactly kind · property (where it must be told apart) · copy
 * menu · close/back; the escalation controls live in the toolbar, so it reads
 * neither `usePermissions` nor the detail state's commands.
 *
 * The row cannot wrap and both containers clip (`overflow-hidden` on the panel
 * root and on `SheetContent`), so the left block carries `min-w-0` and clips:
 * any floor there pushes the action cluster off the right edge of a phone-width
 * sheet, and the dismissal is the only way out of it. The name truncates
 * instead.
 *
 * Both icon controls are 32 px, 44 px on a phone. There the bar is 60 px high with a
 * 16 px gutter, and the back arrow and the menu's dots stand on the gutter, centred. The
 * toolbar puts its line of facts under the title, in the lower half of the bar
 * (`inbox-case-phone-layout.tsx`): while it is there the title moves up by that line's
 * 18 px, and the line that ends the area is the toolbar's. Without it, when the item could
 * not be loaded, the title is in the middle and the bar keeps its own line.
 */
export function InboxDetailHeader({
  item,
  showPropertyName,
  detail,
  googleCheck,
  onClose,
  dismiss = 'close',
}: Props) {
  return (
    <header className="flex h-14 min-w-0 shrink-0 items-center gap-2 border-b px-5 max-md:h-15 max-md:px-4 max-md:group-has-[[data-case-facts]]/case-sheet:border-b-0 lg:px-6">
      {dismiss === 'back' && (
        // The one back control, the arrow alone (this row has no room for words) and
        // `flush`: its glyph, not its box, sits on the 16 px phone gutter, the
        // same x as the first button of the case toolbar. The sheet
        // is this variant's only caller, and it is the compact layout, which renders
        // up to 1077 px, so tablets keep the 32 px button inside the 20 px gutter;
        // `flush` is not gated by a breakpoint.
        <BackIconButton flush label="Back to list" onClick={onClose} />
      )}

      {/* Which kind of work this is, in the rail's own words (ADR 0057), then the
          property where the list spans several. The kind is always whole; the name
          truncates. The block is `flex-1`, so nothing here pushes the copy menu or
          the dismissal off a phone's right edge, which they must never leave. */}
      <div className="mr-auto flex min-w-0 flex-1 items-center gap-2 max-md:items-baseline max-md:gap-1 max-md:group-has-[[data-case-facts]]/case-sheet:pb-4.5">
        <span className="shrink-0 truncate text-sm font-semibold max-md:text-[0.9375rem] max-md:leading-5">
          {kindMarkerWords(item)}
        </span>
        {showPropertyName && item.propertyName !== null && (
          <span className="min-w-0 truncate text-xs text-muted-foreground max-md:text-[0.8125rem] max-md:leading-4">
            · {item.propertyName}
          </span>
        )}
      </div>

      <InboxDetailCopyMenu detail={detail} googleCheck={googleCheck} />

      {dismiss === 'close' && (
        <IconButton
          size="icon-sm"
          variant="ghost"
          // `close` is the desktop panel's variant and the panel is
          // `hidden md:flex`, so below `md` it is never in the app; a caller that
          // mounts it there gets the same 44 px as `Back to list`.
          label="Close detail"
          onClick={onClose}
        >
          <X />
        </IconButton>
      )}
    </header>
  )
}
