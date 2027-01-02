// Ending is irreversible, so use destructive confirmation and keep it open on refusal.
// Opening the Portals and ending share a menu; whichever is alone is a plain button,
// so the menu never holds one action. Reached or ended goals keep only the Portals.

import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import type {
  RatingGoalCardView,
  RatingGoalSetupView,
} from '#/contexts/reporting/rating-goals/contracts'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import { RowActionsItem, RowActionsMenu } from '#/components/ui/row-actions-menu'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { ratingText } from './rating-goal-view'

type Props = Readonly<{
  propertyId: string
  goal: RatingGoalCardView
  /** The setup read: a goal that keeps a number can change only to a plan it offers. */
  setup: RatingGoalSetupView | undefined
  onChange: () => void
  /** Ends the goal; rejects with the refusal, which the confirmation says. */
  onEnd: () => Promise<unknown>
}>

export function RatingGoalDetailActions({
  propertyId,
  goal,
  setup,
  onChange,
  onEnd,
}: Props) {
  const { can } = usePermissions()
  const [confirming, setConfirming] = useState(false)
  // The menu, or the plain End button: where the focus goes back to.
  const trigger = useRef<HTMLButtonElement>(null)
  const endChosen = useRef(false)
  const active = goal.state === 'active'
  const keep = goal.mode === 'keep'
  const changeOffered = !keep || setup?.offersClimb === true
  const opensPortals = can('portal.read')
  const endable = active && can('goal.cancel')
  const portals = (
    <Link to="/properties/$propertyId/portals" params={{ propertyId }}>
      Open Portals
    </Link>
  )
  // Let the menu close before the dialog opens, so that focus returns to its trigger.
  const handOver = (event: Event) => {
    if (!endChosen.current) return
    endChosen.current = false
    event.preventDefault()
    trigger.current?.focus()
    setConfirming(true)
  }
  return (
    <>
      {active && can('goal.update') && changeOffered ? (
        <Button variant="outline" onClick={onChange}>
          {keep ? 'Aim for a higher number' : 'Change plan'}
        </Button>
      ) : null}
      {opensPortals && endable ? (
        <RowActionsMenu
          ref={trigger}
          name="Google rating goal"
          variant="outline"
          onCloseAutoFocus={handOver}
        >
          <RowActionsItem asChild>{portals}</RowActionsItem>
          <RowActionsItem
            destructive
            opensDialog
            onSelect={() => {
              endChosen.current = true
            }}
          >
            End goal
          </RowActionsItem>
        </RowActionsMenu>
      ) : null}
      {opensPortals && !endable ? (
        <Button asChild variant="outline">
          {portals}
        </Button>
      ) : null}
      {endable && !opensPortals ? (
        <Button ref={trigger} variant="outline" onClick={() => setConfirming(true)}>
          End goal…
        </Button>
      ) : null}
      {endable ? (
        <ConfirmationDialog
          open={confirming}
          onOpenChange={setConfirming}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
          title="End the Google rating goal?"
          description={`Ending is final: the goal to ${keep ? 'keep' : 'reach'} ${ratingText(goal.target)} on Google moves to History. You can set a new goal at any time.`}
          cancelLabel="Keep goal"
          confirmLabel="End goal"
          pendingLabel="Ending…"
          tone="destructive"
          onConfirm={onEnd}
        />
      ) : null}
    </>
  )
}
