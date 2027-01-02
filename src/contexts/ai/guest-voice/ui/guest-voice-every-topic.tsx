import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { RowButton as Button } from '#/components/ui/button-layouts'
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
import { cn } from '#/shared/class-names/utils'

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

const ORDER = [
  { value: 'complaintReviews', label: 'Complaints' },
  { value: 'praiseReviews', label: 'Praise' },
] as const

/** A column with a bar when wide; a few words when narrow, where a zero is left out. */
function TopicCount({
  value,
  total,
  praise = false,
  separated = false,
}: Readonly<{ value: number; total: number; praise?: boolean; separated?: boolean }>) {
  const noun = praise ? 'praise' : value === 1 ? 'complaint' : 'complaints'
  return (
    <span
      className={cn(
        'flex items-center gap-2 font-normal tabular-nums',
        value === 0 && '@max-3xl:hidden',
      )}
    >
      <span>
        {separated ? (
          <span aria-hidden className="@3xl:hidden">
            ·{' '}
          </span>
        ) : null}
        {value} {value > 0 ? <span className="@3xl:hidden">{noun}</span> : null}
        <span className="sr-only hidden @3xl:inline">
          {praise ? 'with praise' : 'with complaints'}
        </span>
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

/**
 * Narrow: the icon beside the name and one line of counts and badge. From @3xl: the
 * columns of the header above, the same elements placed in its grid. There a cell names
 * its row again, because `row-span` also sets where the row starts.
 */
function TopicRowCells({ row }: Readonly<{ row: TopicRow }>) {
  const { complaintReviews, praiseReviews, assessment, statistics } = row
  const noCounts = complaintReviews === 0 && praiseReviews === 0
  const hiddenWhenNarrow = assessment.status === 'unjudged' && !isNeutralOnly(assessment)
  return (
    <span className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 @3xl:grid-cols-[2fr_1fr_1fr_1fr_1rem] @3xl:gap-3 @3xl:px-2">
      <span className="col-start-1 row-span-2 row-start-1 flex justify-self-start @3xl:row-span-1 @3xl:row-start-1">
        <GuestVoiceTopicIcon topic={row.topic} row />
      </span>
      <span className="col-start-2 row-start-1 min-w-0 font-semibold @3xl:col-start-1 @3xl:pl-12">
        {topicLabel(row.topic)}
      </span>
      <span className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @3xl:contents">
        <span className={cn('flex gap-x-1 @3xl:contents', noCounts && '@max-3xl:hidden')}>
          <TopicCount value={complaintReviews} total={statistics.textReviewCount} />
          <TopicCount
            value={praiseReviews}
            total={statistics.textReviewCount}
            praise
            separated={complaintReviews > 0 && praiseReviews > 0}
          />
        </span>
        <span className={cn(hiddenWhenNarrow && '@max-3xl:hidden')}>
          <GuestVoiceTopicBadge assessment={assessment} />
        </span>
      </span>
      <ChevronRight
        className="col-start-3 row-span-2 row-start-1 @3xl:col-start-5 @3xl:row-span-1 @3xl:row-start-1"
        aria-hidden
      />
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
  const mentioned = rows.filter((row) => row.assessment.mentionedReviewCount > 0)
  const sorted = mentioned.sort((a, b) => b[order] - a[order])
  if (!mentioned.length) return null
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
            onValueChange={(value) =>
              setOrder(value === 'praiseReviews' ? 'praiseReviews' : 'complaintReviews')
            }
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
        {sorted.map((row) => (
          <li key={row.topic}>
            <Button
              type="button"
              variant="ghost"
              tightNarrow
              disabled={!onOpenDetail}
              aria-haspopup={onOpenDetail ? 'dialog' : undefined}
              onClick={() => onOpenDetail?.({ kind: 'topic', topic: row.topic })}
            >
              <TopicRowCells row={row} />
            </Button>
          </li>
        ))}
      </ul>
      <p className="border-t pt-3 text-sm text-muted-foreground">
        One review can mention several topics.
      </p>
    </section>
  )
}
