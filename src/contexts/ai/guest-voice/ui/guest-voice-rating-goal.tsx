import { DotSeparated } from '#/components/ui/dot-separated'
import { TouchInlineLink as InlineLink } from '#/components/ui/inline-touch-link'
import type { GoogleNumbersView } from '#/contexts/reporting/public-api'
import {
  googleRatingLine,
  goalTargetWords,
  type GuestVoiceGoalFacts,
} from './guest-voice-rating-goal-words'

/** Independent Google snapshot and goal facts; a missing side-read leaves the other useful. */
export function GuestVoiceRatingGoal({
  propertyId,
  google,
  goal,
}: Readonly<{
  propertyId: string
  google?: GoogleNumbersView | null
  goal?: GuestVoiceGoalFacts | null
}>) {
  return (
    <DotSeparated
      items={[
        googleRatingLine(google),
        goal ? (
          <InlineLink
            underline="always"
            to="/properties/$propertyId/goals/google-rating"
            params={{ propertyId }}
          >
            <span aria-hidden="true">{goalTargetWords(goal)} ›</span>
            <span className="sr-only">
              Your goal {goal.target.toFixed(1)} stars · open the goal
            </span>
          </InlineLink>
        ) : null,
      ]}
    />
  )
}
