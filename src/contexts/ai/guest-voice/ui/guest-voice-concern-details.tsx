import { DotSeparated } from '#/components/ui/dot-separated'
import type { GuestVoiceConcernDetail } from '../contracts'
import { useGuestVoice } from './guest-voice-context'
import { currentEvidence, GuestVoiceEvidence } from './guest-voice-evidence'
import { GuestVoiceIssueActions } from './guest-voice-issue-actions'
import { GuestVoiceMonthBars } from './guest-voice-month-bars'
import { lastReportedText } from './guest-voice-check-in-words'
import { reviewsPhrase } from './guest-voice-words'

/**
 * One serious report: the reason guests reported (the sheet's title), then any issue the
 * same reviews raise. Its count, months and examples are only the reviews with this
 * reason and this issue, and the report alone establishes no cause.
 */
export function GuestVoiceConcernDetails({
  drawer,
}: Readonly<{ drawer: GuestVoiceConcernDetail }>) {
  const { inboxSearchPermitted } = useGuestVoice()
  const evidence = currentEvidence(drawer.evidence, inboxSearchPermitted)
  return (
    <>
      <p className="text-sm">
        <DotSeparated
          items={[
            drawer.target.openOnly ? 'Open in the last 14 days' : null,
            reviewsPhrase(drawer.reviewCount),
            lastReportedText(drawer.lastReportedLocalDate),
          ]}
        />
      </p>
      <p className="text-sm text-negative">
        A customer report, not a verified finding. It does not establish a cause.
      </p>
      {drawer.issueName ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Related issue: </span>
          {drawer.issueName.text}
        </p>
      ) : null}
      <GuestVoiceEvidence evidence={evidence} />
      <div className="hidden md:block">
        <GuestVoiceIssueActions drawer={drawer} />
      </div>
      <GuestVoiceMonthBars series={drawer.monthlySeries} unit="reports" />
    </>
  )
}
