// The lifecycle controls a Property currently offers.
//
// Split from the card so the card is about what the Property *is*, and this is
// about what you can *do* to it. Every show/disable rule is decided in
// property-lifecycle-model.ts; nothing here branches on permissions itself.
import { BackLink } from '#/components/ui/back-link'
import {
  PropertyArchiveDialog,
  PropertyGoogleDisconnectDialog,
  PropertyRemoveDialog,
  PropertyRestoreDialog,
  type ArchiveLifecycleAction,
  type TargetLifecycleAction,
} from './property-lifecycle-dialogs'
import {
  getPropertyLifecycleActionStates,
  type GoogleBindingState,
  type LifecycleControls,
  type LifecyclePermissions,
} from './property-lifecycle-model'

export type PropertyLifecycleActionSet = Readonly<{
  archive: ArchiveLifecycleAction
  remove: ArchiveLifecycleAction
  restore: TargetLifecycleAction
  disconnect: TargetLifecycleAction
}>

export function PropertyLifecycleActions({
  property,
  controls,
  permissions,
  actions,
}: Readonly<{
  property: Readonly<{ id: string; name: string; googleBindingState: GoogleBindingState }>
  controls: LifecycleControls
  permissions: LifecyclePermissions
  actions: PropertyLifecycleActionSet
}>) {
  const pending =
    actions.archive.isPending ||
    actions.remove.isPending ||
    actions.restore.isPending ||
    actions.disconnect.isPending
  const states = getPropertyLifecycleActionStates({ controls, permissions, pending })

  return (
    <>
      <div className="flex flex-col gap-4">
        {states.archive.show && (
          <div className="flex flex-col items-start gap-3 border-b pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h3 className="text-base font-semibold">Archive for up to 30 days</h3>
              <p className="text-sm text-muted-foreground">
                Customer pages, publishing and new Google work stop. The property moves to
                Removed.{' '}
                {property.googleBindingState === 'active'
                  ? 'Its Google profile stays linked.'
                  : null}
              </p>
            </div>
            <PropertyArchiveDialog
              propertyId={property.id}
              propertyName={property.name}
              action={actions.archive}
              disabled={states.archive.disabled}
            />
          </div>
        )}

        {states.remove.show && (
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h3 className="text-base font-semibold">Remove property</h3>
              <p className="text-sm text-muted-foreground">
                Archive the property and disconnect its Google profile. You can restore it
                yourself for 30 days. Your other properties keep their connections.
              </p>
            </div>
            <PropertyRemoveDialog
              propertyId={property.id}
              propertyName={property.name}
              action={actions.remove}
              disabled={states.remove.disabled}
            />
          </div>
        )}

        {states.restore.show && (
          <div className="flex flex-wrap items-center gap-3">
            <PropertyRestoreDialog
              googleLinked={property.googleBindingState === 'active'}
              propertyId={property.id}
              propertyName={property.name}
              action={actions.restore}
              disabled={states.restore.disabled}
            />
            <BackLink
              label="Back to Removed"
              to="/properties"
              search={{ tab: 'removed' }}
            />
          </div>
        )}

        {states.disconnect.show && (
          <PropertyGoogleDisconnectDialog
            propertyId={property.id}
            propertyName={property.name}
            action={actions.disconnect}
            disabled={states.disconnect.disabled}
          />
        )}
      </div>
    </>
  )
}
