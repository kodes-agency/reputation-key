import type { ComponentProps } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { TeamReviewAlerts } from '#/contexts/property/responsibility/ui/team-review-alerts'
import { updatePropertyResponsibleManagers } from '#/contexts/property/server/property-responsible-managers'
import { createKeys, propertyKeys } from '#/shared/queries/query-keys'

export function ReviewAlerts({
  propertyId,
  state,
  members,
  refreshError,
}: Pick<
  ComponentProps<typeof TeamReviewAlerts>,
  'propertyId' | 'state' | 'members' | 'refreshError'
>) {
  const { can } = usePermissions()
  const { identityKeys } = createKeys(useTenantScope())
  const client = useQueryClient()
  const update = useActionMutation(updatePropertyResponsibleManagers, {
    successMessage: 'Review alerts saved',
    invalidateKeys: [propertyKeys.detail(propertyId)],
    // Reset needs both the latest assignments and names for any new managers.
    onError: async (_error, input) => {
      await Promise.all([
        client.invalidateQueries({
          queryKey: propertyKeys.responsibleManagers(input.data.propertyId),
        }),
        client.invalidateQueries({ queryKey: identityKeys.members(), exact: true }),
      ])
    },
  })
  return (
    <TeamReviewAlerts
      propertyId={propertyId}
      state={state}
      members={members}
      refreshError={refreshError}
      disabled={!can('property.update')}
      update={update}
    />
  )
}
