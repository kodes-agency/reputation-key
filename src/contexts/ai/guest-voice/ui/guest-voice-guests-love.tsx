import type { GuestVoiceFullRead, GuestVoiceIssueCard } from '../contracts'
import { TouchInlineLink as InlineLink } from '#/components/ui/inline-touch-link'
import { withProvisional } from './guest-voice-coverage'
import { GuestVoiceIssueTitle } from './guest-voice-issue-title'
import { GuestVoiceNothingHere, GuestVoiceSection } from './guest-voice-section'
import { GuestVoiceDisclosure } from './guest-voice-disclosure'
import { GuestVoiceCardCauses } from './guest-voice-fix-first'
import { GuestVoiceTeamSummaryButton } from './guest-voice-team-summary-button'
import { GuestVoiceOverflow } from './guest-voice-overflow'
import { praiseAnswer, morePraiseLabel } from './guest-voice-check-in-words'
import { useGuestVoice } from './guest-voice-context'
import { reviewsPhrase } from './guest-voice-words'
import { periodReviewsSearch } from './guest-voice-links'

/** How many strengths show before the disclosure. */
const SHOWN = 3

function PraiseRows({
  items,
  changesShown,
}: Readonly<{ items: readonly GuestVoiceIssueCard[]; changesShown: boolean }>) {
  return (
    <ul className="divide-y">
      {items.map((item) => (
        <li key={item.issueId}>
          <GuestVoiceIssueTitle
            issueId={item.issueId}
            title={item.title.text}
            topic={item.topic}
            sense="praise"
          >
            <span className="font-normal text-muted-foreground">
              Praised in {reviewsPhrase(item.statistics.reviewCount)}
            </span>
            {changesShown &&
            item.statistics.change === 'rising' &&
            item.statistics.evidenceLevel === 'likely' ? (
              <span className="font-normal text-positive">
                More praise lately: mentioned more often than in the 12 months before this
                period.
              </span>
            ) : null}
          </GuestVoiceIssueTitle>
          <GuestVoiceCardCauses item={item} />
        </li>
      ))}
    </ul>
  )
}

export function GuestVoiceGuestsLove({ read }: Readonly<{ read: GuestVoiceFullRead }>) {
  const { propertyId, startLocalDate, endLocalDate, inboxSearchPermitted } =
    useGuestVoice()
  const { guestsLove, staffPraise } = read
  // A change needs both periods fully assessed; the server withholds it otherwise too.
  const changesShown = read.coverage.comparisonSupport.status === 'supported'
  return (
    <GuestVoiceSection
      title="What are we doing well?"
      answer={praiseAnswer(guestsLove, read.coverage.selected)}
      icon="praise"
      compact={!guestsLove.length}
      hint={withProvisional(
        read.coverage.selected,
        guestsLove.length
          ? 'Keep these going, and thank guests for them in your replies.'
          : undefined,
      )}
      tone={guestsLove.length ? 'positive' : 'neutral'}
      // The team note is the full read's: available even when no praise qualifies.
      footer={<GuestVoiceTeamSummaryButton read={read} />}
    >
      {guestsLove.length ? (
        <PraiseRows items={guestsLove.slice(0, SHOWN)} changesShown={changesShown} />
      ) : (
        <GuestVoiceNothingHere>
          A strength appears here when at least three reviews praise it.
        </GuestVoiceNothingHere>
      )}
      {guestsLove.length > SHOWN ? (
        <GuestVoiceDisclosure label={morePraiseLabel(guestsLove.length - SHOWN)}>
          <PraiseRows items={guestsLove.slice(SHOWN)} changesShown={changesShown} />
        </GuestVoiceDisclosure>
      ) : null}
      <GuestVoiceOverflow
        count={read.remainingCounts.guestsLove}
        noun={['thing guests love', 'things guests love']}
      />
      {staffPraise ? (
        <p className="border-t py-3 text-sm text-muted-foreground">
          {reviewsPhrase(staffPraise.reviewCount)}{' '}
          {staffPraise.reviewCount === 1 ? 'praises' : 'praise'} a team member by name
          {staffPraise.inboxHref !== null && inboxSearchPermitted ? (
            <>
              {' '}
              ·{' '}
              <InlineLink
                underline="always"
                to="/inbox"
                search={periodReviewsSearch({ propertyId, startLocalDate, endLocalDate })}
              >
                Search this period in the Inbox
              </InlineLink>
            </>
          ) : null}
        </p>
      ) : null}
    </GuestVoiceSection>
  )
}
