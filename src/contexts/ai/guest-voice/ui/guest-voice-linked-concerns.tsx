import { useCallback } from 'react'
import { HeartPulse, ChevronRight } from 'lucide-react'
import { RowButton as Button } from '#/components/ui/button-layouts'
import type { GuestVoiceConcernSummary } from '../contracts'
import { GuestVoiceRows, type OpenGuestVoiceDetail } from './guest-voice-rows'
import { reportsPhrase, sameWords, shownName } from './guest-voice-words'

function concernKey(item: GuestVoiceConcernSummary) {
  return item.key
}

function renderLink(
  item: GuestVoiceConcernSummary,
  onOpenDetail: OpenGuestVoiceDetail,
  sheetTitle: string,
) {
  const name = item.issueName ? shownName(item.issueName) : undefined
  return (
    <Button
      disabled={!onOpenDetail}
      type="button"
      variant="outline"
      data-detail-focus={item.key}
      onClick={() =>
        onOpenDetail?.({
          kind: 'concern',
          issueId: item.issueId,
          reason: item.urgentReason,
        })
      }
    >
      <HeartPulse aria-hidden="true" className="size-5 text-negative" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        <span className="block font-bold text-negative">
          {item.title} · {reportsPhrase(item.reviewCount)}
        </span>
        {sameWords(name, sheetTitle) ? null : name}
      </span>
      <ChevronRight aria-hidden="true" />
    </Button>
  )
}

export function GuestVoiceLinkedConcerns({
  items,
  sheetTitle,
}: Readonly<{ items: readonly GuestVoiceConcernSummary[]; sheetTitle: string }>) {
  const render = useCallback(
    (item: GuestVoiceConcernSummary, open: OpenGuestVoiceDetail) =>
      renderLink(item, open, sheetTitle),
    [sheetTitle],
  )
  if (!items.length) return null
  return (
    <div role="group" aria-label="Linked serious reports" className="flex flex-col gap-2">
      <GuestVoiceRows items={items} rowKey={concernKey} spaced>
        {render}
      </GuestVoiceRows>
      <p className="text-sm text-muted-foreground">
        Some reviews mention both. That alone doesn’t establish a cause.
      </p>
    </div>
  )
}
