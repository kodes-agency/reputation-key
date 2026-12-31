import { lazy, Suspense, useState } from 'react'
import { CircleUserRound, LockKeyhole, LogOut, MessagesSquare } from 'lucide-react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { IconButton } from '#/components/ui/icon-button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '#/components/ui/dialog'
import { SecuritySettingsForm } from '#/contexts/identity/members/ui/security-settings-form'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { useSignOut } from '#/components/hooks/use-sign-out'
import { invalidateShellContext } from '#/shared/queries/shell-context-cache'
import type { StaffHomeFns } from './types'

const FeedbackBody = lazy(
  () => import('#/contexts/identity/feedback/ui/beta-feedback-dialog-body'),
)

export function StaffAccountMenu({
  fns,
  propertyName,
  onPanelChange,
}: Readonly<{
  fns: StaffHomeFns
  propertyName: string
  onPanelChange?: (open: boolean) => void
}>) {
  const [panel, show] = useState<'password' | 'report' | null>(null)
  function setPanel(next: typeof panel) {
    onPanelChange?.(next !== null)
    show(next)
  }
  const client = useQueryClient()
  const navigate = useNavigate()
  const password = useActionMutation(fns.changePassword, {
    successMessage: 'Password updated',
    onSuccess: () => {
      invalidateShellContext(client)
      setPanel(null)
    },
  })
  const leave = useSignOut({ onSignedOut: () => navigate({ to: '/login' }) })
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Account menu" variant="ghost">
            <CircleUserRound />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>
            <span className="block max-w-56 wrap-anywhere">Staff at {propertyName}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setPanel('password')}>
            <LockKeyhole aria-hidden /> Change password
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setPanel('report')}>
            <MessagesSquare aria-hidden /> Report a problem
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={leave.isPending}
            onSelect={() => void leave().catch(() => undefined)}
          >
            <LogOut aria-hidden /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null)
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>
              {panel === 'password' ? 'Change password' : 'Report a problem'}
            </DialogTitle>
            <DialogDescription className="sr-only">Your account</DialogDescription>
          </DialogHeader>
          {panel === 'password' ? (
            <SecuritySettingsForm changePassword={password} staff />
          ) : (
            <Suspense fallback={<p role="status">Loading…</p>}>
              <FeedbackBody
                submitFeedback={fns.submitFeedback}
                listFeedback={fns.listFeedback}
                onReportsSeen={() => undefined}
                initialPanel="report"
                staff
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
