import type { GuestVoiceIssueDetail } from '../contracts'
import { Button } from '#/components/ui/button'
import { formatNumber } from '#/shared/format/format'
import { GuestVoiceCauses } from './guest-voice-causes'
import { useGuestVoice } from './guest-voice-context'
import { currentEvidence, GuestVoiceEvidence } from './guest-voice-evidence'
import { GuestVoiceIssueActions } from './guest-voice-issue-actions'
import { GuestVoiceMonthBars } from './guest-voice-month-bars'
import { GuestVoiceRatingComparison } from './guest-voice-rating-comparison'
import { GuestVoiceLinkedConcerns } from './guest-voice-linked-concerns'
import {
  topicLabel,
  reviewDay,
  reviewsPhrase,
  sameWords,
  shownName,
} from './guest-voice-words'

/** "9 reviews complain about it, among 40 assessed comments · last mentioned Oct 1, 2026". */
function issueSummary(drawer: GuestVoiceIssueDetail): string {
  const { reviewCount } = drawer.statistics
  const verb =
    drawer.sense === 'praise'
      ? reviewCount === 1
        ? 'praises it'
        : 'praise it'
      : reviewCount === 1
        ? 'complains about it'
        : 'complain about it'
  const { breakdown } = drawer.coverage.selected
  const among =
    breakdown.status === 'known'
      ? `, among ${formatNumber(breakdown.analysedTextReviewCount)} assessed ${breakdown.analysedTextReviewCount === 1 ? 'comment' : 'comments'}`
      : ''
  const day = reviewDay(drawer.lastMentionedLocalDate)
  return `${reviewsPhrase(reviewCount)} ${verb}${among}${day ? ` · last mentioned ${day}` : ''}`
}

/**
 * One recurring issue: how many distinct reviews support it, what they name (each with
 * its own count), how those reviews rated, permitted examples and the months. The
 * examples and the broader Inbox search stay apart from any linked serious report.
 */
export function GuestVoiceIssueDetails({
  drawer,
}: Readonly<{ drawer: GuestVoiceIssueDetail }>) {
  const { onOpenDetail, inboxSearchPermitted } = useGuestVoice()
  const evidence = currentEvidence(drawer.evidence, inboxSearchPermitted)
  const title = shownName(drawer.title)
  return (
    <>
      <p className="text-sm">{issueSummary(drawer)}</p>
      <GuestVoiceLinkedConcerns items={drawer.linkedConcerns} sheetTitle={title} />
      <GuestVoiceEvidence evidence={evidence} />
      <GuestVoiceRatingComparison comparison={drawer.commentComparison} />
      {sameWords(drawer.definition, title) ? null : (
        <p className="text-sm leading-relaxed">{drawer.definition}</p>
      )}
      {drawer.causeRows.length ? (
        <div className="flex flex-col gap-1.5">
          <GuestVoiceCauses
            causes={drawer.causeRows.map((row) => ({
              cause: row.label,
              reviewCount: row.reviewCount,
            }))}
            label="What these reviews mention"
          />
          <p className="text-sm text-muted-foreground">
            Each count is the reviews that mention it. One review can mention several, so
            they do not add up to the total.
          </p>
        </div>
      ) : null}
      {drawer.hidden ? (
        <p className="text-sm text-muted-foreground">
          Hidden from ranked lists. Its reviews still count in topics and serious reports.
        </p>
      ) : null}
      <div className="hidden md:block">
        <GuestVoiceIssueActions drawer={drawer} />
      </div>
      <GuestVoiceMonthBars series={drawer.twelveMonthSeries} unit="reviews" />
      {drawer.historyCoverage === 'window_only' ? (
        <p className="text-sm text-muted-foreground">
          Only this period’s history is available. Earlier months are unavailable, not
          zero.
        </p>
      ) : null}
      <p className="text-sm">
        Part of{' '}
        <Button
          type="button"
          variant="link"
          size="inline"
          touch
          data-detail-focus={`topic:${drawer.topic}`}
          onClick={() => onOpenDetail?.({ kind: 'topic', topic: drawer.topic })}
        >
          {topicLabel(drawer.topic)}
        </Button>
      </p>
    </>
  )
}
