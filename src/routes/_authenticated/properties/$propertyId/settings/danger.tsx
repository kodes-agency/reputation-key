import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { PropertyLifecycleCard } from '#/contexts/property/lifecycle/ui/property-lifecycle-card'
import {
  needsRestoreManager,
  propertyRestoredMessage,
} from '#/contexts/property/lifecycle/ui/property-lifecycle-model'
import {
  removePropertyFromWorkspace,
  type RemovePropertyInput,
} from '#/contexts/property/lifecycle/ui/remove-property-from-workspace'
import {
  archiveProperty,
  disconnectPropertyGoogleBinding,
  restoreProperty,
} from '#/contexts/property/server/properties'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { updatePropertyResponsibleManagers } from '#/contexts/property/server/property-responsible-managers'
import { membersQuery, propertyQuery } from '#/routes/-queries/route-queries'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { propertyKeys } from '#/shared/queries/query-keys'
import { isUnavailableRead } from '#/shared/security/expected-refusal'
import { responsibleManagersQuery } from '../-settings-queries'

export const Route = createFileRoute(
  '/_authenticated/properties/$propertyId/settings/danger',
)({
  loader: ({ params: { propertyId }, context }) =>
    context.queryClient.ensureQueryData(responsibleManagersQuery(propertyId)),
  component: PropertyDangerSettings,
})

function PropertyDangerSettings() {
  const { propertyId } = Route.useParams()
  const { can: canDo } = usePermissions()
  const detail = useSuspenseQuery(propertyQuery(propertyId))
  const recipients = useSuspenseQuery(responsibleManagersQuery(propertyId))
  const { property } = detail.data
  const client = useQueryClient()
  const scope = useTenantScope()
  const canChoose =
    property.lifecycleState === 'archived' &&
    canDo('property.restore') &&
    canDo('member.list') &&
    canDo('property.update')
  const members = useQuery({ ...membersQuery(scope), enabled: canChoose })
  // A failed save refreshes all three reads before its error reaches the dialog.
  // Keep the draft during a transient outage, but never after a refusal.
  const failed = canChoose ? [detail, recipients, members].filter(hasFailed) : []
  const refused = failed.some((read) => isUnavailableRead(read.error))
  const refreshAlerts = async (
    _error: unknown,
    { data: input }: Readonly<{ data: { propertyId: string } }>,
  ) => {
    await Promise.all([
      client.invalidateQueries({ queryKey: propertyKeys.detail(input.propertyId) }),
      client.invalidateQueries({ queryKey: membersQuery(scope).queryKey }),
    ])
  }
  const update = useActionMutation(updatePropertyResponsibleManagers, {
    successMessage: 'Review alerts saved',
    invalidateKeys: [propertyKeys.detail(propertyId)],
    onError: refreshAlerts,
  })
  const invalidateKeys = [propertyKeys.detail(propertyId), propertyKeys.list()]
  // Each of these is confirmed in a dialog that stays open while it runs and
  // says a refusal itself, in a banner above its actions. None passes an
  // `errorMessage`: a toast as well would tell the person twice.
  const archive = useActionMutation(archiveProperty, {
    successMessage: 'Property archived. Its settings and history are retained.',
    invalidateKeys,
  })
  const restore = useActionMutation(restoreProperty, {
    onError: refreshAlerts,
    invalidateKeys,
    onSuccess: (result) => {
      toast.success(propertyRestoredMessage(result))
    },
  })
  const remove = useActionMutation(
    (input: RemovePropertyInput) =>
      removePropertyFromWorkspace(input, {
        archive: archiveProperty,
        disconnect: disconnectPropertyGoogleBinding,
      }),
    {
      invalidateKeys,
      onSuccess: (result) => {
        if (result.googleDisconnected) {
          toast.success(
            'Property removed. Restore it from the Removed list within 30 days.',
          )
        } else {
          toast.warning(
            'Property removed, but its Google connection could not be disconnected. Open the Property to disconnect it.',
          )
        }
      },
    },
  )
  const disconnect = useActionMutation(disconnectPropertyGoogleBinding, {
    successMessage:
      'This Property is disconnected. The Organization Google connection is unchanged.',
    invalidateKeys,
  })

  return (
    <PropertyLifecycleCard
      key={propertyId}
      recipientFailure={
        failed.length
          ? {
              retrying: isRetrying(failed),
              onRetry: () => {
                for (const read of failed) void read.refetch()
              },
            }
          : undefined
      }
      property={property}
      responsibilityNeeded={needsRestoreManager(recipients.data)}
      recoveryAlerts={
        canChoose && members.data && !refused
          ? {
              state: recipients.data,
              members: members.data.members,
              isPending: update.isPending,
              error: update.error,
              onSave: (ids, expectedRevision) =>
                update({
                  data: { propertyId, managerUserIds: [...ids], expectedRevision },
                }),
            }
          : undefined
      }
      actions={{ archive, remove, restore, disconnect }}
      permissions={{
        archive: canDo('property.archive'),
        restore: canDo('property.restore'),
        disconnect: canDo('property.disconnect'),
      }}
    />
  )
}
