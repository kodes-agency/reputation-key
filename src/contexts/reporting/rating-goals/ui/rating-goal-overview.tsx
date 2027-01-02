import { Target } from 'lucide-react'
import type {
  RatingGoalCardView,
  RatingGoalHistoryEntry,
  RatingGoalSetupView,
} from '#/contexts/reporting/rating-goals/contracts'
import { Button } from '#/components/ui/button'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { RatingGoalOutcome } from './rating-goal-outcome'
import {
  RatingGoalCardWithRecap,
  type RatingGoalRecapCommands,
} from './rating-goal-recap'
import { overviewGoalView } from './rating-goal-overview-view'
import type { RatingGoalWizardIntent } from './rating-goal-wizard-view'

type Props = Readonly<{
  propertyId: string
  /** The Property's zone: a stale number's date is on its clock. */
  timezone: string
  now: Date
  /** Undefined while the card is read, or when its read failed. */
  card: RatingGoalCardView | null | undefined
  cardReadAt: Date
  setup: RatingGoalSetupView | undefined
  history: readonly RatingGoalHistoryEntry[] | undefined
  /** A manager chose "Not now" (the setup checklist); undefined until it is read. */
  notNowChosen: boolean | undefined
  onStart: (intent: RatingGoalWizardIntent) => void
  /** The Monday check-in's commands, from the page. */
  recap?: RatingGoalRecapCommands
}>

/** One line, one door: the wizard opens from it as from the Goals page. */
function RatingGoalPrompt({ onOpen }: Readonly<{ onOpen: () => void }>) {
  return (
    <section
      aria-label="Google rating goal"
      data-slot="rating-goal-prompt"
      className="flex items-center gap-2 rounded-lg border bg-card px-4 py-1 text-sm md:py-3"
    >
      <Target aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <Button variant="link" size="inline" touch onClick={onOpen}>
        Set your Google rating goal
      </Button>
    </section>
  )
}

export function RatingGoalOverview({
  propertyId,
  timezone,
  now,
  onStart,
  recap,
  ...reads
}: Props) {
  const { can } = usePermissions()
  const view = overviewGoalView({ ...reads, canCreate: can('goal.create'), now })
  switch (view.kind) {
    case 'nothing':
      return null
    case 'card':
      return (
        <RatingGoalCardWithRecap
          overview
          card={view.card}
          propertyId={propertyId}
          timezone={timezone}
          now={now}
          recap={recap}
        />
      )
    case 'outcome':
      return (
        <RatingGoalOutcome
          quiet
          outcome={view.outcome}
          googleShowsNow={view.googleShowsNow}
          canSetNext={view.canSetNext}
          timezone={timezone}
          now={now}
          onStart={onStart}
        />
      )
    case 'prompt':
      return <RatingGoalPrompt onOpen={() => onStart(view.intent)} />
  }
}
