import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { RowButton as Button } from '#/components/ui/button-layouts'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { StatusBadge, type StatusMap } from '#/components/ui/status-badge'
import type { GuestVoiceTopicStatus, TopicRow } from '../contracts'
import { PROVISIONAL_HINT } from './guest-voice-coverage'
import { GuestVoiceDisclosure } from './guest-voice-disclosure'
import {
  isNeutralOnly,
  NEUTRAL_ONLY_WORDS,
  topicStatusWords,
} from './guest-voice-check-in-words'
import { topicLabel } from './guest-voice-words'
import { GuestVoiceTopicIcon } from './guest-voice-topic-icon'
import { useGuestVoice } from './guest-voice-context'

/** A topic's badge: its status, or plain "Neutral feedback" when every mention is neutral. */
type TopicBadge = GuestVoiceTopicStatus | 'neutral_only'

const TOPIC_BADGES: StatusMap<TopicBadge> = {
  needs_attention: { label: topicStatusWords.needs_attention, tone: 'warn' },
  mixed: { label: topicStatusWords.mixed, tone: 'neutral' },
  doing_well: { label: topicStatusWords.doing_well, tone: 'positive' },
  great: { label: topicStatusWords.great, tone: 'positive' },
  unjudged: { label: topicStatusWords.unjudged, tone: 'neutral' },
  neutral_only: { label: NEUTRAL_ONLY_WORDS, tone: 'neutral' },
}

export function topicBadge(row: TopicRow): TopicBadge {
  return isNeutralOnly(row.assessment) ? 'neutral_only' : row.assessment.status
}

/** How many topics show before the disclosure. */
const SHOWN = 3

function TopicRows({
  rows,
  onOpenDetail,
}: Readonly<{
  rows: readonly TopicRow[]
  onOpenDetail: ReturnType<typeof useGuestVoice>['onOpenDetail']
}>) {
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={row.topic}>
          <Button
            type="button"
            variant="ghost"
            className="gap-2"
            disabled={!onOpenDetail}
            aria-haspopup={onOpenDetail ? 'dialog' : undefined}
            onClick={() => onOpenDetail?.({ kind: 'topic', topic: row.topic })}
          >
            <GuestVoiceTopicIcon topic={row.topic} row />
            <span className="flex-1 text-base font-semibold">
              {topicLabel(row.topic)}
            </span>
            <StatusBadge status={topicBadge(row)} map={TOPIC_BADGES} />
            <ChevronRight aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** Every topic in the server's order (least happy first, unjudged last): no second sort here. */
export function GuestVoiceEveryTopic({
  rows,
  provisional = false,
}: Readonly<{
  rows: readonly TopicRow[]
  /** Some comments are still owed an assessment: every part's feeling may move. */
  provisional?: boolean
}>) {
  const [open, setOpen] = useState(false)
  const { onOpenDetail } = useGuestVoice()
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-xl border bg-card p-4"
    >
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost">
          <span>
            <span className="block text-base font-semibold">
              Every part of your property
            </span>
            <span className="block font-normal text-muted-foreground">
              How guests feel about {rows.length} parts, the least happy first
            </span>
            {provisional ? (
              <span className="block font-medium">{PROVISIONAL_HINT}</span>
            ) : null}
          </span>
          <ChevronDown aria-hidden="true" className={open ? 'rotate-180' : undefined} />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="py-2 text-sm text-muted-foreground">
          The parts guests are least happy with come first. Fewer than six reviews means a
          part stays unjudged; a part mentioned only neutrally says so.
        </p>
        <TopicRows rows={rows.slice(0, SHOWN)} onOpenDetail={onOpenDetail} />
        {rows.length > SHOWN ? (
          <GuestVoiceDisclosure label={`Show ${rows.length - SHOWN} more parts`}>
            <TopicRows rows={rows.slice(SHOWN)} onOpenDetail={onOpenDetail} />
          </GuestVoiceDisclosure>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  )
}
