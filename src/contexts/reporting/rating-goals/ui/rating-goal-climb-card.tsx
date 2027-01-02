import { Link } from '@tanstack/react-router'
import type { RatingGoalCardView } from '#/contexts/reporting/rating-goals/contracts'
import { TouchInlineLink } from '#/components/ui/inline-touch-link'
import { Star } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { DotSeparated } from '#/components/ui/dot-separated'
import { arrivalSentence } from './rating-goal-arrival-words'
import {
  GoalCardActions,
  GoalCardColumns,
  GoalCardFrame,
} from '#/contexts/reporting/goals/ui/goal-card-frame'
import { GoalRuler } from '#/contexts/reporting/goals/ui/goal-ruler'
import { RATING_GOAL_HEADING_ID, RATING_GOAL_TITLE } from './rating-goal-card-header'
import { RatingGoalClimbHeadline } from './rating-goal-climb-headline'
import { PLAN_POLICY_LINE } from './rating-goal-copy'
import { ratingGoalRuler } from './rating-goal-ruler-view'
import { RatingGoalThisWeek } from './rating-goal-this-week'
import { goalLineText, soonText, reviewCountText } from './rating-goal-tracking-words'
import {
  assumedAverageWords,
  canSummarizeRatingGoal,
  googleShows,
  ratingText,
  ratingGoalStatusBadge,
  reviewsTooLowSentence,
  waitingSentence,
} from './rating-goal-view'

type Props = Readonly<{
  summary?: boolean
  card: RatingGoalCardView
  propertyId: string
  /** The Property's zone: a stale number's date and the waiting sentence are on its clock. */
  timezone: string
  now: Date
}>

const QUIET = 'text-sm text-muted-foreground'

/** Stale numbers: the headline as of their day, and why the goal waits. */
function Waiting({ card, timezone, now }: Omit<Props, 'propertyId'>) {
  const asOf = googleShows(card.google, timezone, now).asOf
  return (
    <>
      <RatingGoalClimbHeadline card={card} />
      {asOf === null ? null : <p className={QUIET}>{asOf}</p>}
      <p className={QUIET}>{waitingSentence(card.google, timezone, now)}</p>
    </>
  )
}

/** The climb in words: the headline, what is coming soon, the goal and when. */
function Climb({ card }: Pick<Props, 'card'>) {
  const soon = soonText(card)
  const goal = goalLineText(card)
  const arrival = card.googleShowsSoon
    ? null
    : arrivalSentence(card, assumedAverageWords(card))
  return (
    <>
      <RatingGoalClimbHeadline card={card} />
      {soon === null ? null : <p className="text-sm">{soon}</p>}
      {goal === null ? null : <p className={QUIET}>{goal}</p>}
      {arrival === null ? null : <p className={QUIET}>{arrival}</p>}
    </>
  )
}

function Story(props: Omit<Props, 'propertyId'>) {
  const { card } = props
  if (card.status === 'waiting_for_google') return <Waiting {...props} />
  if (card.status === 'reviews_too_low') {
    // What helps: the approved words on how guests are asked.
    return (
      <p className="text-sm">
        {reviewsTooLowSentence(card.target)} {PLAN_POLICY_LINE}
      </p>
    )
  }
  return <Climb card={card} />
}

function summaryOf({ card, propertyId, timezone, now }: Props) {
  if (!canSummarizeRatingGoal(card)) return undefined
  const { figure } = googleShows(card.google, timezone, now)
  const shown = (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="text-xl font-semibold text-foreground">{figure}</span>
      <Star aria-hidden="true" className="size-4 self-center" />
      <span>of {ratingText(card.target)}</span>
    </span>
  )
  const next = card.googleShowsSoon
    ? 'Waiting for Google'
    : card.stillNeeded === null
      ? null
      : `${reviewCountText(card.stillNeeded, card.exactAverageSource === 'google')} to go`
  return {
    figures: (
      <p className="text-sm text-muted-foreground tabular-nums">
        <DotSeparated items={[shown, next]} />
      </p>
    ),
    label: 'Review plan',
    action: (
      <span className="flex items-center gap-3">
        <TouchInlineLink
          size="sm"
          to="/properties/$propertyId/goals"
          params={{ propertyId }}
          search={{ view: 'history' }}
        >
          History
        </TouchInlineLink>
        <TouchInlineLink
          size="sm"
          to="/properties/$propertyId/goals/google-rating"
          params={{ propertyId }}
        >
          View goal
        </TouchInlineLink>
      </span>
    ),
  }
}

export function RatingGoalClimbCard({ card, propertyId, timezone, now, summary }: Props) {
  const ruler = ratingGoalRuler(card)
  return (
    <GoalCardFrame
      slot="rating-goal-card"
      summary={summary ? summaryOf({ card, propertyId, timezone, now }) : undefined}
      title={RATING_GOAL_TITLE}
      titleId={RATING_GOAL_HEADING_ID}
      status={ratingGoalStatusBadge(card)}
      container
    >
      <GoalCardColumns
        story={
          <>
            <Story card={card} timezone={timezone} now={now} />
            {ruler === null ? null : <GoalRuler model={ruler} />}
          </>
        }
        side={
          <>
            <RatingGoalThisWeek card={card} />
            <GoalCardActions>
              <Button asChild variant="outline">
                <Link
                  to="/properties/$propertyId/goals/google-rating"
                  params={{ propertyId }}
                >
                  View details
                </Link>
              </Button>
            </GoalCardActions>
          </>
        }
      />
    </GoalCardFrame>
  )
}
