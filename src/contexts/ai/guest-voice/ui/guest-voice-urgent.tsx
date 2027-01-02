import { useMemo } from 'react'
import { ChevronRight } from 'lucide-react'
import { RowButton as Button } from '#/components/ui/button-layouts'
import { DotSeparated } from '#/components/ui/dot-separated'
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
          {/* "Unverified" before the date, so it never stands alone on a line. */}
          <DotSeparated
            items={[
              reviewsPhrase(item.reviewCount),
              'Unverified',
              lastReportedText(item.lastReportedLocalDate),
            ]}
          />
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

/** A phone keeps the next question within a screen or two of this one. */
const SHOWN_ON_PHONE = 3

/**
 * Serious reports: every group of the period, the first ten at once (three on a phone) and
 * the rest a local reveal away, each opening its own detail. An all-clear only with no report, at least
 * one comment and every comment assessed; any other zero says what it rests on.
 */
export function GuestVoiceUrgent({
  concerns,
  coverage,
}: Readonly<{ concerns: GuestVoiceSeriousReports; coverage: CoverageWords }>) {
  const { propertyId, window, startLocalDate, endLocalDate, inboxSearchPermitted } =
    useGuestVoice()
  const note = COVERAGE_NOTES[concerns.coverage]
  // The row lists keep what they have drawn only while they get the same array.
  const split = useMemo(() => {
    if (concerns.groupCount <= SHOWN_ON_PHONE) return null
    const first = concerns.items.slice(0, SHOWN_ON_PHONE)
    const restOnComputer = concerns.items.slice(SHOWN_ON_PHONE)
    return {
      first,
      restOnComputer,
      restOnPhone: [...restOnComputer, ...concerns.additionalItems],
      restReviewCount:
        concerns.reviewCount - first.reduce((sum, item) => sum + item.reviewCount, 0),
    }
  }, [concerns])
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
            search={urgentReviewsSearch({ propertyId, startLocalDate, endLocalDate })}
          >
            Search urgent reviews of this period in the Inbox
          </InlineLink>
        ) : undefined
      }
    >
      <GuestVoiceRows
        items={split?.first ?? concerns.items}
        rowKey={concernKey}
        total={concerns.groupCount}
      >
        {renderConcern}
      </GuestVoiceRows>
      {split ? (
        <div className="md:hidden">
          <GuestVoiceDisclosure
            label={`Show ${remainingSeriousText({
              groupCount: split.restOnPhone.length,
              reviewCount: split.restReviewCount,
            })}`}
          >
            <GuestVoiceRows
              items={split.restOnPhone}
              rowKey={concernKey}
              start={SHOWN_ON_PHONE}
              total={concerns.groupCount}
            >
              {renderConcern}
            </GuestVoiceRows>
          </GuestVoiceDisclosure>
        </div>
      ) : null}
      {split ? (
        <div className="border-t max-md:hidden">
          <GuestVoiceRows
            items={split.restOnComputer}
            rowKey={concernKey}
            start={SHOWN_ON_PHONE}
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
        </div>
      ) : null}
    </GuestVoiceSection>
  )
}
