import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { RowButton as Button } from '#/components/ui/button-layouts'
import { IconButton } from '#/components/ui/icon-button'
import { SectionTitle } from '#/components/ui/section-title'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { StatusBadge, type StatusMap } from '#/components/ui/status-badge'
import type { GuestVoiceTopicStatus, TopicRow } from '../contracts'
import { PROVISIONAL_HINT } from './guest-voice-coverage'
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

export function GuestVoiceTopicBadge({
  assessment,
}: Readonly<{ assessment: TopicRow['assessment'] }>) {
  const status = isNeutralOnly(assessment) ? 'neutral_only' : assessment.status
  return <StatusBadge status={status} map={TOPIC_BADGES} wrap />
}

const PAGE_SIZE = 6
const ORDER = [
  { value: 'complaintReviews', label: 'Complaints' },
  { value: 'praiseReviews', label: 'Praise' },
] as const

function TopicCount({
  value,
  total,
  praise = false,
}: Readonly<{ value: number; total: number; praise?: boolean }>) {
  return (
    <span className="flex items-center gap-2 font-normal tabular-nums">
      <span>
        {value}{' '}
        <span className="@3xl:sr-only">{praise ? 'with praise' : 'with complaints'}</span>
      </span>
      <span
        aria-hidden
        className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted @3xl:block"
      >
        <span
          className={praise ? 'block h-full bg-positive' : 'block h-full bg-warn'}
          style={{ width: total ? String((100 * value) / total) + '%' : '0%' }}
        />
      </span>
    </span>
  )
}

/** Sort only the server's assessed totals. Equal counts keep the server's assessment order. */
export function GuestVoiceEveryTopic({
  rows,
  provisional = false,
}: Readonly<{ rows: readonly TopicRow[]; provisional?: boolean }>) {
  const { onOpenDetail } = useGuestVoice()
  const [order, setOrder] = useState<(typeof ORDER)[number]['value']>('complaintReviews')
  const [page, setPage] = useState(0)
  const sorted = [...rows].sort((a, b) => b[order] - a[order])
  const start = page * PAGE_SIZE < rows.length ? page * PAGE_SIZE : 0
  const shown = sorted.slice(start, start + PAGE_SIZE)
  if (!rows.length) return null
  return (
    <section
      aria-label="Explore topics"
      className="min-w-0 rounded-xl border bg-card p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <SectionTitle>Explore topics</SectionTitle>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Order by</span>
          <SegmentedControl
            aria-label="Order topics by"
            options={ORDER}
            value={order}
            onValueChange={(value) => {
              setOrder(value === 'praiseReviews' ? 'praiseReviews' : 'complaintReviews')
              setPage(0)
            }}
          />
        </div>
      </div>
      {provisional ? (
        <p className="mb-2 text-sm text-muted-foreground">{PROVISIONAL_HINT}</p>
      ) : null}
      <div
        aria-hidden
        className="hidden grid-cols-[2fr_1fr_1fr_1fr_1rem] items-center gap-3 rounded-md bg-muted px-2 py-2 text-xs text-muted-foreground @3xl:grid"
      >
        <span>Topic</span>
        <span>Complaints</span>
        <span>Praise</span>
        <span>Assessment</span>
      </div>
      <ul className="divide-y">
        {shown.map((row) => (
          <li key={row.topic}>
            <Button
              type="button"
              variant="ghost"
              disabled={!onOpenDetail}
              aria-haspopup={onOpenDetail ? 'dialog' : undefined}
              onClick={() => onOpenDetail?.({ kind: 'topic', topic: row.topic })}
            >
              <span className="grid min-w-0 flex-1 items-center gap-1.5 @3xl:grid-cols-[2fr_1fr_1fr_1fr_1rem] @3xl:gap-3 @3xl:px-2">
                <span className="flex min-w-0 items-center gap-2 font-semibold">
                  <GuestVoiceTopicIcon topic={row.topic} row />
                  {topicLabel(row.topic)}
                  <ChevronRight className="ml-auto @3xl:hidden" aria-hidden />
                </span>
                <TopicCount
                  value={row.complaintReviews}
                  total={row.statistics.textReviewCount}
                />
                <TopicCount
                  value={row.praiseReviews}
                  total={row.statistics.textReviewCount}
                  praise
                />
                <GuestVoiceTopicBadge assessment={row.assessment} />
                <ChevronRight className="hidden @3xl:block" aria-hidden />
              </span>
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <p className="text-sm text-muted-foreground">
          One review can mention several topics.
        </p>
        {rows.length > PAGE_SIZE ? (
          <div className="flex items-center gap-2">
            <span className="text-sm tabular-nums" aria-live="polite">
              {start + 1}–{start + shown.length} of {rows.length}
            </span>
            <IconButton
              type="button"
              variant="outline"
              size="icon-sm"
              label="Previous topics"
              tooltip={false}
              disabled={start === 0}
              onClick={() => setPage(0)}
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              type="button"
              variant="outline"
              size="icon-sm"
              label="Next topics"
              tooltip={false}
              disabled={start + shown.length >= rows.length}
              onClick={() => setPage(start / PAGE_SIZE + 1)}
            >
              <ChevronRight />
            </IconButton>
          </div>
        ) : null}
      </div>
    </section>
  )
}
