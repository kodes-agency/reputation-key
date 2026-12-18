import type {
  GuestVoiceFixFirstCard,
  GuestVoiceFullRead,
  GuestVoiceIssueCard,
} from '../contracts'
import { GuestVoiceCauses } from './guest-voice-causes'
import { withProvisional } from './guest-voice-coverage'
import { GuestVoiceIssueTitle } from './guest-voice-issue-title'
import { GuestVoiceNothingHere, GuestVoiceSection } from './guest-voice-section'
import { GuestVoiceDisclosure } from './guest-voice-disclosure'
import { GuestVoiceWatch } from './guest-voice-watch'
import {
  fixAnswer,
  lastMentionedText,
  otherConcernsLabel,
} from './guest-voice-check-in-words'
import { GuestVoiceOverflow } from './guest-voice-overflow'
import { reviewsPhrase, starsText } from './guest-voice-words'

/** How many recurring concerns show before the disclosure. */
const SHOWN = 3

/**
 * An issue's approved causes, each with its own distinct reviews, under its title (a
 * cause the display check did not prove is already "Other details" or absent).
 */
export function GuestVoiceCardCauses({ item }: Readonly<{ item: GuestVoiceIssueCard }>) {
  if (!item.causeRows.length) return null
  return (
    <div className="pb-3 md:pl-8">
      <GuestVoiceCauses
        causes={item.causeRows.map((row) => ({
          cause: row.label,
          reviewCount: row.reviewCount,
        }))}
        label="Causes"
      />
    </div>
  )
}

function FixRows({ items }: Readonly<{ items: readonly GuestVoiceFixFirstCard[] }>) {
  return (
    <ol className="divide-y">
      {items.map((item) => (
        <li key={item.issueId}>
          <GuestVoiceIssueTitle
            issueId={item.issueId}
            title={item.title.text}
            topic={item.topic}
          >
            <span className="font-normal text-muted-foreground">
              {reviewsPhrase(item.statistics.reviewCount)} ·{' '}
              {item.statistics.mentionedAverage === null
                ? 'Average not available'
                : `${starsText(item.statistics.mentionedAverage)} average`}{' '}
              · {lastMentionedText(item.lastMentionedLocalDate)}
            </span>
          </GuestVoiceIssueTitle>
          <GuestVoiceCardCauses item={item} />
        </li>
      ))}
    </ol>
  )
}

export function GuestVoiceFixFirst({ read }: Readonly<{ read: GuestVoiceFullRead }>) {
  const { fixFirst, watch, remainingCounts } = read
  const hidden =
    Math.max(0, fixFirst.length - SHOWN) +
    remainingCounts.fixFirst +
    watch.length +
    remainingCounts.watch
  return (
    <GuestVoiceSection
      title="What should we fix first?"
      answer={fixAnswer(fixFirst, read.coverage.selected)}
      icon="flag"
      compact={!fixFirst.length}
      hint={withProvisional(
        read.coverage.selected,
        fixFirst.length
          ? 'These recurring concerns are worth looking at first.'
          : undefined,
      )}
      tone={fixFirst.length ? 'warn' : 'neutral'}
    >
      {fixFirst.length ? (
        <FixRows items={fixFirst.slice(0, SHOWN)} />
      ) : (
        <GuestVoiceNothingHere>
          A concern appears here when at least three assessed reviews mention it and the
          issue is visible.
        </GuestVoiceNothingHere>
      )}
      {hidden > 0 ? (
        <GuestVoiceDisclosure label={otherConcernsLabel(hidden)}>
          <FixRows items={fixFirst.slice(SHOWN)} />
          <GuestVoiceOverflow
            count={remainingCounts.fixFirst}
            noun={['recurring concern', 'recurring concerns']}
          />
          <GuestVoiceWatch items={watch} remaining={remainingCounts.watch} />
        </GuestVoiceDisclosure>
      ) : null}
    </GuestVoiceSection>
  )
}
