import type { GuestVoiceWatchCard } from '../contracts'
import { GuestVoiceIssueTitle } from './guest-voice-issue-title'
import { GuestVoiceOverflow } from './guest-voice-overflow'
import { reviewsPhrase } from './guest-voice-words'

/** Concerns raised in one or two reviews, in the server's order and limit, by their shown title. */
export function GuestVoiceWatch({
  items,
  remaining,
}: Readonly<{ items: readonly GuestVoiceWatchCard[]; remaining: number }>) {
  if (!items.length && !remaining) return null
  return (
    <>
      <p className="py-2 text-sm text-muted-foreground">Raised in one or two reviews</p>
      <ul className="divide-y">
        {items.map((item) => (
          <li key={item.issueId}>
            <GuestVoiceIssueTitle
              issueId={item.issueId}
              title={item.title.text}
              topic={item.topic}
            >
              <span className="font-normal text-muted-foreground">
                {reviewsPhrase(item.reviewCount)}
              </span>
            </GuestVoiceIssueTitle>
          </li>
        ))}
      </ul>
      <GuestVoiceOverflow count={remaining} noun={['other concern', 'other concerns']} />
    </>
  )
}
