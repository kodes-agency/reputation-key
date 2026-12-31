import { useState, type ComponentProps, type ReactNode } from 'react'
import { Users } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '#/components/ui/dialog'
import { ResponsibleManagersPanel } from '../../responsibility/ui/responsible-managers-panel'
import {
  assignedManagerNames,
  eligibleAssignments,
} from '../../responsibility/ui/selection'

export type RecoveryAlerts = Pick<
  ComponentProps<typeof ResponsibleManagersPanel>,
  'state' | 'members' | 'isPending' | 'error' | 'onSave'
>

export function PropertyRecoveryAlerts({
  state,
  members,
  isPending,
  refreshError,
  error,
  onSave,
}: RecoveryAlerts & { refreshError?: ReactNode }) {
  const [open, setOpen] = useState(false)
  if (refreshError && !open) return refreshError
  const assignments = eligibleAssignments(state)
  const names = assignedManagerNames(assignments, members)

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-4 border-b pb-3 text-sm">
        <span className="text-muted-foreground">Gets alerts</span>
        <span className="min-w-0 text-right font-medium wrap-anywhere">
          {names.length ? names.join(', ') : 'Nobody yet'}
        </span>
      </div>
      <Dialog open={open} onOpenChange={setOpen} busy={isPending}>
        <DialogTrigger asChild>
          <Button variant="outline" wrap>
            <Users aria-hidden />
            Who gets review alerts?
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Who gets review alerts?</DialogTitle>
            <DialogDescription>
              Choose an account admin or a manager of this property. Property access and
              private feedback recipients stay the same.
            </DialogDescription>
          </DialogHeader>
          {refreshError}
          <ResponsibleManagersPanel
            state={{
              ...state,
              assignments,
              responsibilityNeeded: assignments.length === 0,
            }}
            members={members}
            headingLevel={null}
            disabled={!!refreshError}
            idPrefix="restore-review-alerts"
            requireRecipient
            error={error}
            isPending={isPending}
            saveLabel="Save review alerts"
            copy={{
              description:
                'These people will receive review alerts after you restore the property.',
              alertTitle: 'Choose at least one recipient',
              alertDescription:
                'Automatic alerts to account admins alone don’t let you restore a property.',
            }}
            onSave={async (ids, revision) => {
              await onSave(ids, revision)
              setOpen(false)
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
