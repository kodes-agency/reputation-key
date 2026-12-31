import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import {
  useActionMutation,
  actionErrorMessage,
} from '#/components/hooks/use-action-mutation'
import { useStaffAccounts } from './staff-accounts-context'
import { useStaffFunctions } from './staff-account-functions'
export function StaffColleagueSetting() {
  const accounts = useStaffAccounts()
  const functions = useStaffFunctions()
  const setting = useActionMutation(functions.setColleagueListEnabled, {
    errorMessage: actionErrorMessage,
    onSuccess: () => accounts?.refresh(),
  })
  if (!accounts?.canSettings) return null
  return (
    <SettingSwitchRow
      id="staff-colleague-list"
      label="Show staff at this property each other’s scan counts"
      description="Only scan counts are shared, in name order. Staff still see only their own ratings."
      checked={accounts.colleagueListEnabled}
      commit="immediate"
      disabled={accounts.ready === false}
      pending={setting.isPending}
      onCheckedChange={(enabled) =>
        setting({ data: { propertyId: accounts.propertyId, enabled } })
      }
    />
  )
}
