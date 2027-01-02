import { InboxDetailContent } from '#/contexts/reputation/inbox/ui/inbox-detail-content'
import { InboxDetailHeader } from '#/contexts/reputation/inbox/ui/inbox-detail-header'
import type { InboxItem } from '#/contexts/reputation/public-api'
import type { useInboxDetail } from '#/contexts/reputation/inbox/ui/use-inbox-detail'

type DetailState = ReturnType<typeof useInboxDetail>

interface InboxDetailPanelProps {
  selectedItem: InboxItem
  detailState: DetailState
  onClose: () => void
  showPropertyName: boolean
}

/**
 * The desktop pane: one bounded flex column, four regions, and only the third
 * one scrolls. `overflow-hidden` here and `CLIP_PANEL_CONTENT` on the Panel are
 * what stop the whole pane from scrolling; the header and the case toolbar carry
 * `shrink-0`, and so does the composer at the foot, so the thread's scroller is
 * the only region that gives up space.
 */
export function InboxDetailPanel({
  selectedItem,
  detailState,
  onClose,
  showPropertyName,
}: InboxDetailPanelProps) {
  const currentItem = detailState.currentItem ?? selectedItem
  return (
    <div className="hidden md:flex h-full min-w-0 flex-col border-l overflow-hidden">
      {currentItem && (
        <InboxDetailHeader
          item={currentItem}
          showPropertyName={showPropertyName}
          detail={detailState.detail}
          googleCheck={detailState.googleCheck}
          onClose={onClose}
        />
      )}

      <InboxDetailContent currentItem={currentItem} detailState={detailState} />
    </div>
  )
}
