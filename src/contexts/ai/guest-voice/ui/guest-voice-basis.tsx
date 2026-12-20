import type { GuestVoicePeriodPageRead } from '../contracts'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import { formatLocalDate } from '#/shared/format/format'
import {
  comparisonText,
  periodCoverageText,
  provisionalText,
  starOnlyText,
} from './guest-voice-coverage'
import { patternBasisSentence, windowDates, windowSentence } from './guest-voice-words'

/**
 * Which dates this is and what is in them, before any figure that depends on both: why
 * these dates, their coverage, what patterns rest on (the year, never the selection),
 * and what changes compare with. Pending work may still move a figure; a comment that
 * can't be assessed is said to stay out, never promised for later.
 */
export function GuestVoiceBasis({
  read,
  range,
}: Readonly<{ read: GuestVoicePeriodPageRead; range: GuestVoiceRange }>) {
  const { selected, annual } = read.coverage
  const { breakdown } = selected
  const dates = windowDates(selected.startLocalDate, selected.endLocalDate)
  const provisional = provisionalText(selected)
  // Nothing assessed yet: no finding to call provisional, only work to wait for.
  const waiting =
    provisional === null &&
    breakdown.status === 'known' &&
    breakdown.pendingTextReviewCount > 0
  return (
    <div className="flex flex-col gap-1 text-sm text-muted-foreground">
      <p className="text-foreground">
        {windowSentence({
          selection: range === 'auto' || range === 'all' ? 'automatic' : 'chosen',
          window: read.window,
          textReviewCount: selected.textReviewCount,
          starOnlyCount: selected.starOnlyCount,
        })}
      </p>
      {dates === null ? null : <p>{dates}</p>}
      <p>
        Through {formatLocalDate(selected.endLocalDate) ?? selected.endLocalDate}{' '}
        (Property-local date).
      </p>
      <p>
        {periodCoverageText(selected)}
        {selected.starOnlyCount > 0 ? ` · ${starOnlyText(selected.starOnlyCount)}` : null}
      </p>
      <p>
        {patternBasisSentence({
          annual,
          selectedCommentCount: selected.textReviewCount,
          selectedStarOnlyCount: selected.starOnlyCount,
          endLocalDate: selected.endLocalDate,
        })}
      </p>
      <p>{comparisonText(read.coverage)}</p>
      {provisional ? <p className="text-foreground">{provisional}</p> : null}
      {waiting ? (
        <p>
          Some comments in these dates are still being assessed, so these figures can
          still change.
        </p>
      ) : null}
      {breakdown.status === 'known' && breakdown.unavailableTextReviewCount > 0 ? (
        <p>Comments that can’t be assessed stay out of every finding.</p>
      ) : null}
    </div>
  )
}
