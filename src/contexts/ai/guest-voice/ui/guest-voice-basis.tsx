import type { GuestVoiceWindowContext } from '../contracts'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import { formatLocalDate } from '#/shared/format/format'
import { windowDates, windowSentence } from './guest-voice-words'

/**
 * Which window this is and what is in it, before any figure that depends on both:
 * the sentence that names the window and why it is that one, the days it covers, and,
 * while reviews are still being analysed, that the figures can still move.
 */
export function GuestVoiceBasis({
  read,
  range,
}: Readonly<{ read: GuestVoiceWindowContext; range: GuestVoiceRange }>) {
  const dates = windowDates(read.startLocalDate, read.endLocalDate)
  return (
    <div className="flex flex-col gap-1 text-sm text-muted-foreground">
      <p className="text-foreground">
        {windowSentence({
          range,
          window: read.window,
          textReviewCount: read.basis.textReviewCount,
          starOnlyCount: read.basis.starOnlyCount,
        })}
      </p>
      {dates === null ? null : <p>{dates}</p>}
      <p>Through {formatLocalDate(read.dataThroughLocalDate)} (Property-local date).</p>
      {read.windowProvisional ? (
        <p>
          Some reviews in this period are still being analysed, so these figures can still
          move.
        </p>
      ) : null}
      {read.comparisonProvisional ? (
        <p>
          Comparisons with the 12 months before appear once older reviews are analysed.
        </p>
      ) : null}
    </div>
  )
}
