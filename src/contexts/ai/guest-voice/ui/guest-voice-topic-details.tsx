import { ChevronRight } from 'lucide-react'
import { GuestVoiceIssueActions } from './guest-voice-issue-actions'
import type { GuestVoiceTopicDetail, GuestVoiceTopicIssueRow } from '../contracts'
import { StrongSectionTitle as SectionTitle } from '#/components/ui/section-title-strong'
import { RowButton as Button } from '#/components/ui/button-layouts'
import { GuestVoiceRows, type OpenGuestVoiceDetail } from './guest-voice-rows'
import { TOPIC_DEFINITIONS } from './guest-voice-topic-definitions'
import { countWord, isNeutralOnly } from './guest-voice-check-in-words'
import { formatNumber } from '#/shared/format/format'
import {
  commentsPhrase,
  isAllAssessed,
  reviewsPhrase,
  topicLabel,
  shownName,
} from './guest-voice-words'
import { GuestVoiceLinkedConcerns } from './guest-voice-linked-concerns'
import { GuestVoiceDisclosure } from './guest-voice-disclosure'
import {
  GuestVoiceCoverage,
  isProvisional,
  periodCoverageText,
} from './guest-voice-coverage'

type Sense = 'complaint' | 'praise'
type Assessment = GuestVoiceTopicDetail['assessment']

/** The unassigned row carries the fixed topic label: "Other main service problems". */
function otherLabel(topicName: string, sense: Sense): string {
  const subject = topicName.replace(/^The /u, '').toLowerCase()
  return `Other ${subject} ${sense === 'complaint' ? 'problems' : 'praise'}`
}

/** A colliding automatic name is shown without the number that told it apart. */
function rowLabel(row: GuestVoiceTopicIssueRow, sense: Sense): string {
  if (row.issueId === null) return otherLabel(row.name.text, sense)
  return shownName(row.name)
}

function CauseRowText({
  row,
  sense,
}: Readonly<{ row: GuestVoiceTopicIssueRow; sense: Sense }>) {
  return (
    <>
      <span className="min-w-0 flex-1 text-base font-semibold wrap-anywhere">
        {rowLabel(row, sense)}
      </span>
      <span className="text-muted-foreground tabular-nums">
        {reviewsPhrase(row.reviewCount)}
      </span>
    </>
  )
}

function issueKey(row: GuestVoiceTopicIssueRow) {
  return row.issueId ?? 'no-issue'
}

function renderTopicCause(sense: Sense) {
  return (row: GuestVoiceTopicIssueRow, onOpenDetail: OpenGuestVoiceDetail) => {
    const { issueId } = row
    if (issueId === null || !onOpenDetail)
      return (
        <div className="py-3 text-sm">
          <p className="flex items-center gap-2">
            <CauseRowText row={row} sense={sense} />
          </p>
          {row.causeRows.length ? (
            <p className="text-muted-foreground">
              {row.causeRows
                .map((cause) => `${cause.label} ${formatNumber(cause.reviewCount)}`)
                .join(', ')}
            </p>
          ) : null}
        </div>
      )
    return (
      <Button
        type="button"
        variant="ghost"
        data-detail-focus={`${sense}:${issueId}`}
        onClick={() => onOpenDetail({ kind: 'issue', issueId, sense })}
      >
        <CauseRowText row={row} sense={sense} />
        <ChevronRight aria-hidden="true" />
      </Button>
    )
  }
}

const causeRow = {
  complaint: renderTopicCause('complaint'),
  praise: renderTopicCause('praise'),
}

function TopicCauses({
  label,
  rows,
  sense,
}: Readonly<{ label: string; rows: readonly GuestVoiceTopicIssueRow[]; sense: Sense }>) {
  if (!rows.length) return null
  return (
    <section>
      <SectionTitle level={3}>{label}</SectionTitle>
      <GuestVoiceRows items={rows} rowKey={issueKey}>
        {causeRow[sense]}
      </GuestVoiceRows>
    </section>
  )
}

/** Mixed reviews support both sides of the finding, but only one segment. */
function TopicFinding({
  assessment: a,
  complaintsFirst,
}: Readonly<{ assessment: Assessment; complaintsFirst: boolean }>) {
  const total = a.mentionedReviewCount
  if (total === 0) return <p>No assessed reviews mentioned this topic.</p>
  if (isNeutralOnly(a))
    return (
      <p>
        {total === 1 ? 'One review was' : `All ${reviewsPhrase(total)} were`} neutral
        about this topic.
      </p>
    )
  const count =
    (complaintsFirst ? a.unhappyReviewCount : a.happyReviewCount) + a.mixedReviewCount
  const lead =
    total === 1
      ? 'One review'
      : count === total
        ? `All ${reviewsPhrase(total)}`
        : `${formatNumber(count)} of ${reviewsPhrase(total)}`
  const mixed = countWord(a.mixedReviewCount)
  const segments = [
    { label: 'Negative', count: a.unhappyReviewCount, color: 'bg-negative' },
    { label: 'Mixed', count: a.mixedReviewCount, color: 'bg-rating' },
    { label: 'Positive', count: a.happyReviewCount, color: 'bg-positive' },
    { label: 'Neutral', count: a.neutralOnlyReviewCount, color: 'bg-muted-foreground' },
  ].filter((segment) => segment.count > 0)
  return (
    <div className="flex flex-col gap-3">
      <p className="text-base leading-relaxed">
        <strong>{lead}</strong>{' '}
        {a.mixedReviewCount === count ? (
          'included both praise and a complaint.'
        ) : (
          <>
            {complaintsFirst ? 'mentioned a problem.' : 'included praise.'}
            {a.mixedReviewCount > 0
              ? ` ${mixed.charAt(0).toUpperCase()}${mixed.slice(1)} of those also ${complaintsFirst ? 'included praise.' : 'mentioned a problem.'}`
              : null}
          </>
        )}
      </p>
      {segments.length > 1 ? (
        <>
          <div
            aria-hidden="true"
            className="flex h-2 gap-0.5 overflow-hidden rounded-full"
          >
            {segments.map(({ label, count, color }) => (
              <span key={label} className={color} style={{ flex: count }} />
            ))}
          </div>
          <ul
            aria-label="Reviews by sentiment"
            className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm text-muted-foreground"
          >
            {segments.map(({ label, count, color }) => (
              <li key={label} className="flex items-center gap-1">
                <span aria-hidden="true" className={`size-2 rounded-xs ${color}`} />
                <strong className="text-foreground tabular-nums">
                  {formatNumber(count)}
                </strong>{' '}
                {label}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}

export function GuestVoiceTopicDetails({
  drawer,
}: Readonly<{ drawer: GuestVoiceTopicDetail }>) {
  const {
    assessment: a,
    coverage: { selected },
  } = drawer
  const complaintsFirst = a.unhappyReviewCount >= a.happyReviewCount
  const liked = (
    <TopicCauses label="What customers liked" rows={drawer.likedCauses} sense="praise" />
  )
  const disliked = (
    <TopicCauses
      label="What customers disliked"
      rows={drawer.dislikedCauses}
      sense="complaint"
    />
  )
  return (
    <>
      {!isAllAssessed(selected) ? (
        <p className="text-sm text-muted-foreground">
          {isProvisional(selected) ? <strong>Provisional · </strong> : null}
          {periodCoverageText(selected)}
        </p>
      ) : null}
      <TopicFinding assessment={a} complaintsFirst={complaintsFirst} />
      <GuestVoiceLinkedConcerns
        items={drawer.linkedConcerns}
        sheetTitle={topicLabel(drawer.topic)}
      />
      {complaintsFirst ? disliked : liked}
      {complaintsFirst ? liked : disliked}
      <GuestVoiceDisclosure
        label="How we counted"
        summary={
          isAllAssessed(selected)
            ? `${commentsPhrase(selected.textReviewCount)} assessed`
            : undefined
        }
      >
        <div className="flex flex-col gap-3 text-sm text-muted-foreground">
          <p>{TOPIC_DEFINITIONS[drawer.topic]}</p>
          {!isNeutralOnly(a) ? (
            <p>
              {a.status === 'unjudged'
                ? 'We need at least six reviews to rate this topic.'
                : 'The topic rating uses the share of reviews that praise it without a complaint.'}{' '}
              Mixed reviews include both praise and a complaint.
            </p>
          ) : null}
          <p>
            Each review counts once for this topic. A review can mention several issues,
            so the rows may overlap.
          </p>
          <GuestVoiceCoverage coverage={selected} showDates={false} />
          <GuestVoiceIssueActions drawer={drawer} correctionOnly />
        </div>
      </GuestVoiceDisclosure>
      <div className="hidden md:block">
        <GuestVoiceIssueActions drawer={drawer} />
      </div>
    </>
  )
}
