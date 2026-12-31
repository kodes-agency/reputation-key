import { GuestVoiceIssueActions } from './guest-voice-issue-actions'
import type { GuestVoiceTopicDetail, GuestVoiceTopicIssueRow } from '../contracts'
import { StrongSectionTitle as SectionTitle } from '#/components/ui/section-title-strong'
import { RowButton as Button } from '#/components/ui/button-layouts'
import { GuestVoiceRows, type OpenGuestVoiceDetail } from './guest-voice-rows'
import { TOPIC_DEFINITIONS } from './guest-voice-topic-definitions'
import { isNeutralOnly, topicStatusText } from './guest-voice-check-in-words'
import { formatNumber } from '#/shared/format/format'
import { reviewsPhrase } from './guest-voice-words'
import { GuestVoiceLinkedConcerns } from './guest-voice-linked-concerns'

type Sense = 'complaint' | 'praise'

function CauseRowText({ row }: Readonly<{ row: GuestVoiceTopicIssueRow }>) {
  return (
    <span className="flex flex-col gap-1">
      <span className="text-base font-semibold">
        {row.name.text}
        {row.issueId === null ? ' · No issue assigned' : null}
      </span>
      <span className="font-normal text-muted-foreground">
        {reviewsPhrase(row.reviewCount)}
        {row.causeRows.length
          ? ` · ${row.causeRows.map((cause) => `${cause.label} ${formatNumber(cause.reviewCount)}`).join(', ')}`
          : ''}
      </span>
    </span>
  )
}

function issueKey(row: GuestVoiceTopicIssueRow) {
  return row.issueId ?? 'no-issue'
}

function renderTopicCause(sense: Sense) {
  return (row: GuestVoiceTopicIssueRow, onOpenDetail: OpenGuestVoiceDetail) => {
    const { issueId } = row
    if (issueId === null)
      return (
        <p className="py-2 text-sm">
          <CauseRowText row={row} />
        </p>
      )
    return (
      <Button
        type="button"
        variant="ghost"
        disabled={!onOpenDetail}
        data-detail-focus={`${sense}:${issueId}`}
        onClick={() => onOpenDetail?.({ kind: 'issue', issueId, sense })}
      >
        <CauseRowText row={row} />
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
  return (
    <section className="flex flex-col gap-2">
      <SectionTitle level={3}>{label}</SectionTitle>
      {!rows.length ? (
        <p className="text-sm text-muted-foreground">None mentioned in this period.</p>
      ) : (
        <GuestVoiceRows items={rows} rowKey={issueKey}>
          {causeRow[sense]}
        </GuestVoiceRows>
      )}
    </section>
  )
}

/** How the topic is judged, or plainly neutral: never a warning or a share for neutral-only feedback. */
function statusSentence(assessment: GuestVoiceTopicDetail['assessment']): string {
  if (isNeutralOnly(assessment))
    return `${topicStatusText(assessment)} · every review that mentions this part is neutral.`
  if (assessment.status === 'unjudged')
    return `${topicStatusText(assessment)} · at least six reviews are needed to judge this part.`
  return `${topicStatusText(assessment)} · based on praise without a complaint, out of all reviews mentioning this part.`
}

export function GuestVoiceTopicDetails({
  drawer,
}: Readonly<{ drawer: GuestVoiceTopicDetail }>) {
  const { assessment: a } = drawer
  const neutralOnly = isNeutralOnly(a)
  const dislikesFirst =
    !neutralOnly &&
    (a.status === 'needs_attention' || a.status === 'mixed' || a.status === 'unjudged')
  const liked = (
    <TopicCauses label="What guests liked" rows={drawer.likedCauses} sense="praise" />
  )
  const disliked = (
    <TopicCauses
      label="What guests disliked"
      rows={drawer.dislikedCauses}
      sense="complaint"
    />
  )
  return (
    <>
      <p className="text-sm">
        {neutralOnly
          ? `${reviewsPhrase(a.mentionedReviewCount)} ${a.mentionedReviewCount === 1 ? 'mentions' : 'mention'} this part, all of them neutral.`
          : `${reviewsPhrase(a.mentionedReviewCount)} ${a.mentionedReviewCount === 1 ? 'mentions' : 'mention'} this part: ${a.happyReviewCount} happy, ${a.mixedReviewCount} mixed, ${a.unhappyReviewCount} unhappy and ${a.neutralOnlyReviewCount} neutral.`}
      </p>
      <p className="text-sm">{statusSentence(a)}</p>
      <p className="text-sm text-muted-foreground">
        {TOPIC_DEFINITIONS[drawer.topic]} One review can mention several issues, so these
        counts do not add up to the topic total.
      </p>
      {dislikesFirst ? (
        <>
          {disliked}
          {liked}
        </>
      ) : (
        <>
          {liked}
          {disliked}
        </>
      )}
      <GuestVoiceLinkedConcerns items={drawer.linkedConcerns} />
      <div className="hidden md:block">
        <GuestVoiceIssueActions drawer={drawer} />
      </div>
    </>
  )
}
