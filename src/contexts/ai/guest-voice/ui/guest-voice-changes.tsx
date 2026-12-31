import { SectionTitle } from '#/components/ui/section-title'
import { StatusBadge } from '#/components/ui/status-badge'
import type { GuestVoiceFullRead, GuestVoiceChangedCard } from '../contracts'
import { GuestVoiceIssueTitle } from './guest-voice-issue-title'
import { reviewsPhrase } from './guest-voice-words'

/** Only the server's supported, likely comparisons qualify. A missing earlier period is never zero. */
export function supportedChanges({ coverage, whatChanged }: GuestVoiceFullRead) {
  if (coverage.comparisonSupport.status !== 'supported') return []
  return whatChanged.filter(
    (item) =>
      item.evidenceLevel === 'likely' &&
      item.statistics.evidenceLevel === 'likely' &&
      item.statistics.change === item.change,
  )
}

export function GuestVoiceChanges({
  changes,
}: Readonly<{ changes: readonly GuestVoiceChangedCard[] }>) {
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2">
        <SectionTitle>What changed</SectionTitle>
        <p className="text-sm text-muted-foreground">
          Compared with the 12 months before
        </p>
      </div>
      <ul className="divide-y">
        {changes.map(({ issueId, topic, polarity, title, change, statistics }) => {
          const more = change === 'rising'
          const positive = more === (polarity === 'praise')
          return (
            <li key={issueId + ':' + polarity}>
              <GuestVoiceIssueTitle
                issueId={issueId}
                topic={topic}
                title={title.text}
                sense={polarity}
              >
                <span className="flex flex-wrap items-center justify-between gap-2 text-sm font-normal text-muted-foreground">
                  <span>
                    {reviewsPhrase(statistics.reviewCount)} with{' '}
                    {polarity === 'praise' ? 'praise' : 'complaints'}
                  </span>
                  <StatusBadge
                    label={more ? 'More often' : 'Less often'}
                    tone={positive ? 'positive' : 'warn'}
                  />
                </span>
              </GuestVoiceIssueTitle>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
