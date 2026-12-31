import { ChevronRight } from 'lucide-react'
import { RowButton as Button } from '#/components/ui/button-layouts'
import { TouchInlineLink as InlineLink } from '#/components/ui/inline-touch-link'
import type { GuestVoiceConcernSummary, GuestVoiceSeriousReports } from '../contracts'
import { useGuestVoice } from './guest-voice-context'
import { GuestVoiceRows, type OpenGuestVoiceDetail } from './guest-voice-rows'
import { GuestVoiceDisclosure } from './guest-voice-disclosure'
import { GuestVoiceSection } from './guest-voice-section'
import {
  lastReportedText,
  remainingSeriousText,
  seriousAnswer,
  seriousNoneText,
} from './guest-voice-check-in-words'
import { isAllAssessed, reviewsPhrase, type CoverageWords } from './guest-voice-words'
import { GuestVoiceTopicIcon } from './guest-voice-topic-icon'
import { urgentReviewsSearch } from './guest-voice-links'

function concernKey(item: GuestVoiceConcernSummary) {
  return item.key
}

function renderConcern(
  item: GuestVoiceConcernSummary,
  onOpenDetail: OpenGuestVoiceDetail,
) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="gap-3"
      aria-haspopup={onOpenDetail ? 'dialog' : undefined}
      disabled={!onOpenDetail}
      onClick={() =>
        onOpenDetail?.({
          kind: 'concern',
          issueId: item.issueId,
          reason: item.urgentReason,
        })
      }
    >
      {item.topic ? (
        <GuestVoiceTopicIcon topic={item.topic} title={item.title} row />
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span
          data-issue-title
          className="text-base font-semibold [overflow-wrap:anywhere]"
        >
          {item.title}
        </span>
        <span className="font-normal text-muted-foreground">
          {reviewsPhrase(item.reviewCount)} ·{' '}
          {lastReportedText(item.lastReportedLocalDate)} · Unverified
        </span>
      </span>
      <ChevronRight aria-hidden="true" />
    </Button>
  )
}

/** Why the list may not be every serious report: work still owed, or comments never assessed. */
const COVERAGE_NOTES = {
  complete: null,
  provisional: 'Provisional: some comments are still being assessed, so more may appear.',
  partial:
    'Not every comment could be assessed, so this may not be every serious report.',
} as const

/**
 * Serious reports: every group of the period, the first ten at once and the rest a local
 * reveal away, each opening its own detail. An all-clear only with no report, at least
 * one comment and every comment assessed; any other zero says what it rests on.
 */
export function GuestVoiceUrgent({
  concerns,
  coverage,
}: Readonly<{ concerns: GuestVoiceSeriousReports; coverage: CoverageWords }>) {
  const { propertyId, window, startLocalDate, endLocalDate, inboxSearchPermitted } =
    useGuestVoice()
  const note = COVERAGE_NOTES[concerns.coverage]
  if (concerns.reviewCount === 0) {
    const allClear = isAllAssessed(coverage)
    return (
      <GuestVoiceSection
        title="Anything urgent?"
        icon={allClear ? 'quiet' : 'flag'}
        tone={allClear ? 'positive' : 'neutral'}
        compact
        // The qualified zero already names what it rests on; only owed work adds a note.
        answer={seriousNoneText({ coverage, window })}
        hint={
          concerns.coverage === 'provisional' ? COVERAGE_NOTES.provisional : undefined
        }
      >
        {null}
      </GuestVoiceSection>
    )
  }
  return (
    <GuestVoiceSection
      title="Anything urgent?"
      icon="urgent"
      answer={seriousAnswer(concerns)}
      hint={note ?? undefined}
      tone="negative"
      footer={
        inboxSearchPermitted ? (
          <InlineLink
            underline="always"
            to="/inbox"
            search={{
              ...urgentReviewsSearch(propertyId),
              since: startLocalDate,
              until: endLocalDate,
            }}
          >
            Search urgent reviews of this period in the Inbox
          </InlineLink>
        ) : undefined
      }
    >
      <GuestVoiceRows
        items={concerns.items}
        rowKey={concernKey}
        total={concerns.groupCount}
      >
        {renderConcern}
      </GuestVoiceRows>
      {concerns.additionalItems.length > 0 ? (
        <GuestVoiceDisclosure
          label={`Show ${remainingSeriousText({
            groupCount: concerns.remainingGroupCount,
            reviewCount: concerns.remainingReviewCount,
          })}`}
        >
          {/* One count across both lists: the reveal's first group is the eleventh. */}
          <GuestVoiceRows
            items={concerns.additionalItems}
            rowKey={concernKey}
            start={concerns.items.length}
            total={concerns.groupCount}
          >
            {renderConcern}
          </GuestVoiceRows>
        </GuestVoiceDisclosure>
      ) : null}
    </GuestVoiceSection>
  )
}
