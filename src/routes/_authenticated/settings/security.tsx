import { createFileRoute } from '@tanstack/react-router'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { changePasswordFn } from '#/contexts/identity/server/auth-settings'
import { useQueryClient } from '@tanstack/react-query'
import { ensureActiveOrg } from '#/shared/auth/auth.functions'
import { invalidateShellContext } from '#/shared/queries/shell-context-cache'
import { SecuritySettingsForm } from '#/contexts/identity/members/ui/security-settings-form'

export const Route = createFileRoute('/_authenticated/settings/security')({
  staticData: { page: { title: 'Security', tier: 'narrow', under: 'settings' } },
  component: SecuritySettings,
})

function SecuritySettings() {
  const queryClient = useQueryClient()
  const changePassword = useActionMutation(changePasswordFn, {
    successMessage: 'Password updated',
    // A password change revokes every other session and ROTATES this one
    // (revokeOtherSessions). The replacement session carries no active
    // organization, so without this the very next organization-scoped read
    // threw "No active organization selected" — every settings page broke
    // until the operator signed out and back in.
    // The shell's remembered session is the one the change replaced.
    onSuccess: async () => {
      await ensureActiveOrg()
      invalidateShellContext(queryClient)
    },
  })

  return (
    <>
      <PageHeader
        title="Security"
        description="Changing your password signs you out on other devices."
        breadcrumbs={trailCrumbs('settings', {}, 'Security')}
      />
      <SecuritySettingsForm changePassword={changePassword} />
    </>
  )
}
