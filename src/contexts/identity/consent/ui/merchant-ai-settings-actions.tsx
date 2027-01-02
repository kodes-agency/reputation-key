import { useRef } from 'react'
import { FormActions } from '#/components/forms/form-actions'
import { Button } from '#/components/ui/button'
import {
  ConfirmationDialog,
  ConfirmationTrigger,
} from '#/components/ui/confirmation-dialog'

/** "Not now" for a property where nobody has decided about AI. */
export type MerchantAiNotNow = Readonly<{ choose: () => void; pending: boolean }>

/** Puts the decision off; once that is done, the line that says so stands in its place. */
function NotNow({
  notNow,
  disabled,
}: Readonly<{ notNow: MerchantAiNotNow | null; disabled: boolean }>) {
  const pressed = useRef(false)
  if (notNow)
    return (
      <Button
        variant="ghost"
        pending={notNow.pending}
        disabled={disabled}
        onClick={() => {
          pressed.current = true
          notNow.choose()
        }}
      >
        Not now
      </Button>
    )
  return (
    <p
      // The pressed button is gone: its answer takes the focus, once.
      ref={(line) => {
        if (!line || !pressed.current) return
        pressed.current = false
        line.focus()
      }}
      tabIndex={-1}
      className="mr-auto text-sm text-muted-foreground outline-none"
    >
      AI stays off here for now. You can enable it at any time.
    </p>
  )
}

export function MerchantAiSettingsActions({
  propertyName,
  enableCallToAction,
  canRevoke,
  isEnabled,
  canEnable,
  canSave,
  selectionChanged,
  needsRenewal,
  pending,
  notNow,
  onEnable,
  onChange,
  onRevoke,
  onResetSelection,
}: Readonly<{
  propertyName: string
  /** The notice's call to action. It names no property: the acknowledgement does. */
  enableCallToAction: string
  canRevoke: boolean
  isEnabled: boolean
  canEnable: boolean
  canSave: boolean
  /** The capability choice differs from the one saved: Reset and Save show. */
  selectionChanged: boolean
  /** The saved choice stands under a notice no longer in force: Save renews it. */
  needsRenewal: boolean
  pending: boolean
  /** Null once the decision is made or put off. Shown only while AI is off. */
  notNow: MerchantAiNotNow | null
  /** Enable and turn off are confirmed: a refusal rejects and the dialog says it. */
  onEnable: () => Promise<unknown>
  onChange: () => void
  onRevoke: () => Promise<unknown>
  /** Puts the saved capability choice back. */
  onResetSelection: () => void
}>) {
  return (
    <div className="border-t pt-5">
      {canRevoke ? (
        <FormActions
          dirty={isEnabled && selectionChanged}
          onReset={onResetSelection}
          pending={pending}
          leading={
            <ConfirmationDialog
              trigger={
                <ConfirmationTrigger tone="neutral" disabled={pending}>
                  Turn off AI features
                </ConfirmationTrigger>
              }
              // Reversible: Enable AI features turns it back on, so the tone is neutral.
              tone="neutral"
              title={`Turn off AI features for ${propertyName}?`}
              description="Future review analysis and reply drafting will stop for this property. This does not disconnect Google."
              cancelLabel="Keep AI features on"
              confirmLabel="Turn off"
              pendingLabel="Turning off…"
              onConfirm={onRevoke}
            />
          }
        >
          {isEnabled && (selectionChanged || needsRenewal) ? (
            <Button pending={pending} disabled={!canSave} onClick={onChange}>
              Save feature access
            </Button>
          ) : null}
        </FormActions>
      ) : (
        <FormActions>
          <NotNow notNow={notNow} disabled={pending} />
          <ConfirmationDialog
            trigger={<Button disabled={!canEnable}>Enable AI features</Button>}
            // The title asks the notice's call to action, which names no
            // property; the description says which one, as turning off does.
            title={`${enableCallToAction}?`}
            description={`You confirm the data-handling notice above and authorize review analysis and editable reply drafting for ${propertyName}.`}
            cancelLabel="Cancel"
            confirmLabel="Confirm & enable"
            pendingLabel="Enabling…"
            confirmDisabled={!canEnable}
            onConfirm={onEnable}
          />
        </FormActions>
      )}
    </div>
  )
}
