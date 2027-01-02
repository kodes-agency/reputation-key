import { useState, type ReactNode } from 'react'
import { Bell } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#/components/ui/dialog'
import {
  ResponsibleManagersPanel,
  type ResponsibleManagersPanelState,
  type ResponsibleManagersPanelMember,
} from './responsible-managers-panel'
import type { Action } from '#/components/hooks/use-action'
import { assignedManagerNames, eligibleAssignments } from './selection'

type Props = Readonly<{
  propertyId: string
  state: ResponsibleManagersPanelState
  members: readonly ResponsibleManagersPanelMember[]
  disabled: boolean
  refreshError?: ReactNode
  update: Action<{
    data: { propertyId: string; managerUserIds: string[]; expectedRevision: number }
  }>
}>

export function TeamReviewAlerts({
  propertyId,
  state,
  members,
  disabled,
  refreshError,
  update,
}: Props) {
  const [open, setOpen] = useState(false)
  if (refreshError && !open) return null
  // The directory can lag behind a change to assignments. It supplies names only.
  const assignments = eligibleAssignments(state)
  const names = assignedManagerNames(assignments, members)
  // The manager cards already mark each recipient the directory can name.
  const shownOnCards =
    assignments.length > 0 &&
    assignments.every(({ userId }) =>
      members.some((member) => member.userId === userId && member.name.trim()),
    )
  if (shownOnCards && disabled) return null
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Bell className="size-4 shrink-0" aria-hidden />
      {shownOnCards ? null : (
        <span className="min-w-0 wrap-anywhere">
          {!names.length
            ? 'Review alerts go to account admins until you choose someone'
            : `Review alerts go to ${names.join(', ')}`}
        </span>
      )}
      {!disabled ? (
        <Dialog open={open} onOpenChange={setOpen} busy={update.isPending}>
          <DialogTrigger asChild>
            <Button variant="link" size="sm" aria-label="Change review alerts">
              {shownOnCards ? 'Change review alerts' : 'Change'}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Who gets review alerts?</DialogTitle>
              <DialogDescription>
                Changing recipients leaves property access unchanged. Each portal has its
                own private feedback recipients.
              </DialogDescription>
            </DialogHeader>
            {refreshError}
            <ResponsibleManagersPanel
              state={{
                ...state,
                assignments,
                responsibilityNeeded: !assignments.length,
              }}
              members={members}
              headingLevel={null}
              idPrefix="team-review-alerts"
              disabled={disabled || !!refreshError}
              isPending={update.isPending}
              error={update.error}
              copy={{
                description: 'Choose who gets review alerts and property updates.',
                alertTitle: 'No manager selected',
                alertDescription:
                  'Account admins receive alerts when no manager is selected.',
              }}
              saveLabel="Save review alerts"
              onSave={async (managerUserIds, expectedRevision) => {
                // Submit the edit intact so the server refuses a newly ineligible choice.
                await update({
                  data: {
                    propertyId,
                    managerUserIds: [...managerUserIds],
                    expectedRevision,
                  },
                })
                setOpen(false)
              }}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}
