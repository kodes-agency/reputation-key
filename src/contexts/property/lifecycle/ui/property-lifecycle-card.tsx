import { RegionError } from '#/components/ui/region-error'
import { Building2 } from 'lucide-react'
import { useServedNow } from '#/components/hooks/served-clock'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { StatusBadge } from '#/components/ui/status-badge'
import { SectionTitle } from '#/components/ui/section-title'
import {
  PropertyLifecycleActions,
  type PropertyLifecycleActionSet,
} from './property-lifecycle-actions'
import { PropertyRecoveryAlerts, type RecoveryAlerts } from './property-recovery-alerts'
import {
  getPropertyLifecycleControls,
  propertyRestoreWindow,
  GOOGLE_BINDING_STATUS,
  PROPERTY_LIFECYCLE_STATUS,
  type GoogleBindingState,
  type LifecyclePermissions,
  type PropertyLifecycleState,
} from './property-lifecycle-model'

export function PropertyLifecycleCard({
  property,
  responsibilityNeeded,
  recipientFailure,
  recoveryAlerts,
  actions,
  permissions,
}: Readonly<{
  property: Readonly<{
    id: string
    name: string
    address?: string | null
    lifecycleState: PropertyLifecycleState
    lifecycleReason: string | null
    purgeScheduledFor: Date | string | null
    googleBindingState: GoogleBindingState
  }>
  responsibilityNeeded: boolean
  recipientFailure?: Readonly<{ retrying: boolean; onRetry: () => void }>
  recoveryAlerts?: RecoveryAlerts
  actions: PropertyLifecycleActionSet
  permissions: LifecyclePermissions
}>) {
  const controls = getPropertyLifecycleControls({
    lifecycleState: property.lifecycleState,
    googleBindingState: property.googleBindingState,
    responsibilityNeeded: responsibilityNeeded || !!recipientFailure,
  })
  const refreshError = recipientFailure ? (
    <RegionError
      message="Review alert recipients could not be loaded."
      {...recipientFailure}
    />
  ) : null
  const recovery = propertyRestoreWindow(property, useServedNow())
  return (
    <section className="space-y-5" aria-labelledby="property-lifecycle-title">
      <div className="space-y-1">
        <SectionTitle id="property-lifecycle-title">
          {controls.showArchive
            ? 'Closed for a season? Archive. Sold or closed for good? Remove.'
            : 'Property recovery'}
        </SectionTitle>
        <p className="text-sm text-muted-foreground">
          {controls.showArchive
            ? 'Either way, your settings and history are kept.'
            : 'Check what this property needs before you restore it.'}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 p-4">
        <Building2 aria-hidden className="size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1 basis-44 wrap-anywhere">
          <p className="font-semibold">{property.name}</p>
          {property.address ? (
            <p className="text-sm text-muted-foreground">{property.address}</p>
          ) : null}
        </div>
        <StatusBadge status={property.lifecycleState} map={PROPERTY_LIFECYCLE_STATUS} />
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          Google
          <StatusBadge status={property.googleBindingState} map={GOOGLE_BINDING_STATUS} />
        </p>
      </div>

      {recovery.kind === 'support' ? (
        <Alert variant="info">
          <AlertTitle>Contact support to restore this property</AlertTitle>
          <AlertDescription>
            The property stays archived. Its history and settings are kept.
          </AlertDescription>
        </Alert>
      ) : null}
      {recovery.kind === 'self_service' ? (
        <>
          {responsibilityNeeded && !recipientFailure ? (
            <Alert variant="warning">
              <AlertTitle>Choose who gets review alerts first</AlertTitle>
              <AlertDescription>
                Nobody eligible is selected. Choose an account admin or a manager of this
                property, then restore it.
              </AlertDescription>
            </Alert>
          ) : null}
          <dl className="divide-y border-b text-sm">
            <div className="flex justify-between gap-4 py-3">
              <dt className="text-muted-foreground">Restore before</dt>
              <dd className="font-medium">{recovery.deadline}</dd>
            </div>
            {property.lifecycleReason ? (
              <div className="flex justify-between gap-4 py-3">
                <dt className="shrink-0 text-muted-foreground">Archive note</dt>
                <dd className="min-w-0 text-right wrap-anywhere">
                  {property.lifecycleReason}
                </dd>
              </div>
            ) : null}
          </dl>
          {recoveryAlerts && permissions.restore ? (
            <PropertyRecoveryAlerts {...recoveryAlerts} refreshError={refreshError} />
          ) : (
            refreshError
          )}
        </>
      ) : null}
      <PropertyLifecycleActions
        property={property}
        controls={{ ...controls, showRestore: recovery.kind === 'self_service' }}
        permissions={permissions}
        actions={actions}
      />
      {controls.showArchive ? (
        <Alert variant="info">
          <AlertTitle>Restore within 30 days</AlertTitle>
          <AlertDescription>
            Open All properties and choose Removed. After the deadline, contact support to
            restore the property.
          </AlertDescription>
        </Alert>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Google reviews and replies remain visible for up to 30 days after their last
        successful fetch. Archiving doesn’t restart that clock.
      </p>
    </section>
  )
}
