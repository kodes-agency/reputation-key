import { useState } from 'react'
import { Archive, Link2Off, RotateCcw, Trash2 } from 'lucide-react'
import type { Action } from '#/components/hooks/use-action'
import {
  ConfirmationDialog,
  ConfirmationTrigger,
} from '#/components/ui/confirmation-dialog'
import { Button } from '#/components/ui/button'
import { describedByOf, FormFieldFrame } from '#/components/forms/form-field-frame'
import { Textarea } from '#/components/ui/textarea'

const ARCHIVE_NOTE_HELP =
  'Add a short note (3–500 characters) for your management record.'

export type ArchiveLifecycleAction = Action<{
  data: Readonly<{ propertyId: string; reason: string }>
}>
export type TargetLifecycleAction = Action<{
  data: Readonly<{ propertyId: string }>
}>

export function PropertyRemoveDialog({
  propertyId,
  propertyName,
  action,
  disabled,
}: Readonly<{
  propertyId: string
  propertyName: string
  action: ArchiveLifecycleAction
  disabled: boolean
}>) {
  return (
    <ConfirmationDialog
      trigger={
        <ConfirmationTrigger tone="destructive" disabled={disabled}>
          <Trash2 aria-hidden="true" />
          Remove property
        </ConfirmationTrigger>
      }
      title={`Remove ${propertyName} from your workspace?`}
      // Deliberately explicit that this is not destruction. Calling it "delete"
      // while a 30-day restore window is running would be a lie the operator
      // only discovers when they go looking for data they thought was gone.
      description="The property moves to Removed and disconnects from Google. Guest pages and new Google work stop. You have 30 days to restore your settings and history. Your other properties stay connected."
      cancelLabel="Keep property"
      confirmLabel="Remove property"
      pendingLabel="Removing…"
      tone="destructive"
      onConfirm={() => action({ data: { propertyId, reason: 'Removed from workspace' } })}
    />
  )
}

export function PropertyArchiveDialog({
  propertyId,
  propertyName,
  action,
  disabled,
}: Readonly<{
  propertyId: string
  propertyName: string
  action: ArchiveLifecycleAction
  disabled: boolean
}>) {
  const [reason, setReason] = useState('')
  const normalizedReason = reason.trim()
  const valid = normalizedReason.length >= 3 && normalizedReason.length <= 500
  return (
    <ConfirmationDialog
      trigger={
        <ConfirmationTrigger tone="neutral" disabled={disabled}>
          <Archive aria-hidden="true" />
          Archive property
        </ConfirmationTrigger>
      }
      title={`Archive ${propertyName}?`}
      description="Guest pages, publishing and new Google work pause. This keeps your settings, history and existing Google connection. You can restore the property from Removed within 30 days."
      cancelLabel="Keep property active"
      confirmLabel="Archive property"
      pendingLabel="Archiving…"
      confirmDisabled={!valid}
      onOpenChange={(open) => {
        if (!open) setReason('')
      }}
      onConfirm={() => action({ data: { propertyId, reason: normalizedReason } })}
    >
      <FormFieldFrame
        id="property-archive-reason"
        label="Archive note"
        description={ARCHIVE_NOTE_HELP}
        invalid={false}
      >
        <Textarea
          id="property-archive-reason"
          value={reason}
          maxLength={500}
          placeholder="For example: Property is temporarily closed"
          onChange={(event) => setReason(event.target.value)}
          aria-describedby={describedByOf('property-archive-reason', ARCHIVE_NOTE_HELP)}
        />
      </FormFieldFrame>
    </ConfirmationDialog>
  )
}

export function PropertyRestoreDialog({
  propertyId,
  propertyName,
  googleLinked,
  action,
  disabled,
}: Readonly<{
  propertyId: string
  propertyName: string
  googleLinked: boolean
  action: TargetLifecycleAction
  disabled: boolean
}>) {
  return (
    <ConfirmationDialog
      trigger={
        <Button disabled={disabled}>
          <RotateCcw aria-hidden="true" />
          Restore property
        </Button>
      }
      title={`Restore ${propertyName}?`}
      description={
        googleLinked
          ? 'The property returns to your workspace with its settings and history. We’ll check the review alert recipients and Google connection again.'
          : 'The property returns with its settings and history. You’ll need to reconnect Google before new reviews can arrive.'
      }
      cancelLabel="Keep archived"
      confirmLabel="Restore property"
      pendingLabel="Restoring…"
      onConfirm={() => action({ data: { propertyId } })}
    />
  )
}

export function PropertyGoogleDisconnectDialog({
  propertyId,
  propertyName,
  action,
  disabled,
}: Readonly<{
  propertyId: string
  propertyName: string
  action: TargetLifecycleAction
  disabled: boolean
}>) {
  return (
    <ConfirmationDialog
      trigger={
        <ConfirmationTrigger tone="destructive" disabled={disabled}>
          <Link2Off aria-hidden="true" />
          Disconnect this property from Google
        </ConfirmationTrigger>
      }
      title={`Disconnect Google from ${propertyName}?`}
      description="This stops this archived Property from using its current Google profile binding. Your Organization's Google connection stays available to other Properties, and this Property's retained history stays in place."
      cancelLabel="Keep connected"
      confirmLabel="Disconnect this property"
      pendingLabel="Disconnecting…"
      tone="destructive"
      onConfirm={() => action({ data: { propertyId } })}
    />
  )
}
