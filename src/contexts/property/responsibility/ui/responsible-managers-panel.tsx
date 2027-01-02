import { useEffect, useMemo } from 'react'
import { UserRoundCheck } from 'lucide-react'
import { useFreshError } from '#/components/forms/dialog-error-banner'
import { FormActions } from '#/components/forms/form-actions'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Label } from '#/components/ui/label'
import { useResponsibleManagerSelection } from './use-responsible-manager-selection'

export type ResponsibleManagersPanelState = Readonly<{
  assignments: readonly Readonly<{ userId: string }>[]
  eligibleManagers: readonly Readonly<{ userId: string }>[]
  revision: number
  responsibilityNeeded: boolean
}>

export type ResponsibleManagersPanelMember = Readonly<{
  userId: string
  name: string
  email: string
}>

export type ResponsibleManagersPanelCopy = Readonly<{
  description: string
  alertTitle: string
  alertDescription: string
}>

/** The panel's own heading, or none where the page already names it (the portal editor's section title). */
export type ResponsibleManagersPanelHeading = 'h2' | 'h3' | null

function hasEligibleRecipients(
  selected: readonly string[],
  eligibleIds: ReadonlySet<string>,
) {
  return selected.length > 0 && selected.every((id) => eligibleIds.has(id))
}

/**
 * Shared presentation for the Portal and Property "responsible managers"
 * cards (code-health-09): identical assignment UI and "at least one manager"
 * empty-state, differing only in the id key they save against, the heading
 * level required by the page they sit in, and their copy. Pure and
 * container-agnostic on purpose (`onSave`/`isPending`/`error` instead of the
 * `Action` object each caller already has) — see
 * ResponsibleManagersCard and TeamReviewAlerts for the two
 * container wrappers that adapt this to their own `updateAction`.
 */
export function ResponsibleManagersPanel({
  state,
  members,
  disabled,
  isPending,
  error,
  headingLevel,
  idPrefix,
  copy,
  onSave,
  requireRecipient = false,
  saveLabel = 'Save responsible managers',
  onDirtyChange,
}: Readonly<{
  state: ResponsibleManagersPanelState
  members: readonly ResponsibleManagersPanelMember[]
  disabled: boolean
  isPending: boolean
  error: unknown
  headingLevel: ResponsibleManagersPanelHeading
  idPrefix: string
  copy: ResponsibleManagersPanelCopy
  requireRecipient?: boolean
  saveLabel?: string
  onSave: (
    managerUserIds: readonly string[],
    expectedRevision: number,
  ) => Promise<unknown>
  /**
   * Hears whether ticks are waiting for Save, so a page can ask before they are
   * lost (the portal editor's leave guard). The selection keeps an explicit
   * Save: every save notifies people, and an emptied list raises a
   * "no one is responsible" notice of its own.
   */
  onDirtyChange?: (dirty: boolean) => void
}>) {
  const { selected, original, expectedRevision, dirty, toggle, reset } =
    useResponsibleManagerSelection(state.assignments, state.revision)
  const saveError = useFreshError(error)

  const eligibleIds = useMemo(
    () => new Set(state.eligibleManagers.map((manager) => manager.userId)),
    [state.eligibleManagers],
  )
  // Keep a checked row visible and removable if access changes during an edit.
  const directory = new Map(
    members
      .filter((member) => member.name.trim() || member.email.trim())
      .map((member) => [member.userId, member]),
  )
  // Keep the saved assignment visible when the directory lags. Never let a
  // generic label stand in for a choice of who receives private feedback.
  const unnamed = [...eligibleIds].filter((id) => !directory.has(id))
  const options = new Set([
    ...members
      .filter((member) => eligibleIds.has(member.userId))
      .map((member) => member.userId),
    ...unnamed,
    ...state.assignments.map((row) => row.userId),
    ...selected,
  ])
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  // The banner shows a refusal from the Action's own error; settling here keeps
  // it from escaping the click as an unhandled rejection (errors-01). The
  // revision is the selection's own, not `state.revision`: an edit kept across
  // a refresh names the state it was started from, so the server refuses it
  // when someone else changed the managers meanwhile (`selection.ts`).
  const missingRecipient =
    (requireRecipient && !hasEligibleRecipients(selected, eligibleIds)) ||
    unnamed.some((id) => selected.includes(id) !== original.includes(id))
  const save = () => {
    if (missingRecipient) return
    void onSave(selected, expectedRevision).catch(() => undefined)
  }

  const Heading = headingLevel

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1">
        {Heading === null ? null : (
          <div className="flex items-center gap-2">
            <UserRoundCheck className="size-4" aria-hidden="true" />
            <Heading className="font-semibold">Responsible managers</Heading>
          </div>
        )}
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </div>

      {(state.responsibilityNeeded || selected.length === 0) && (
        <Alert variant="warning">
          <AlertTitle>{copy.alertTitle}</AlertTitle>
          <AlertDescription>{copy.alertDescription}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-2">
        {unnamed.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Some manager details are missing. Refresh the page before changing those
            recipients.
          </p>
        )}
        {Array.from(options, (userId) => {
          const member = directory.get(userId)
          const checked = selected.includes(userId)
          const eligible = eligibleIds.has(userId)
          return (
            <div key={userId} className="flex items-start gap-3 rounded-md border p-3">
              <Checkbox
                id={`${idPrefix}-${userId}`}
                checked={checked}
                disabled={disabled || isPending || (eligible ? !member : !checked)}
                onCheckedChange={(next) => toggle(userId, next === true)}
              />
              {/* The Label primitive centres its items; in a column that is
                  across, so the name and email are pulled back to the start,
                  beside the checkbox. */}
              <Label
                htmlFor={`${idPrefix}-${userId}`}
                className="flex min-w-0 flex-1 flex-col items-start font-normal"
              >
                <span className="font-medium">
                  {member?.name.trim() || 'Another manager'}
                </span>
                {member?.email && (
                  <span className="max-w-full truncate text-xs text-muted-foreground">
                    {member.email}
                  </span>
                )}
                {!eligible && checked && (
                  <span className="text-xs text-muted-foreground">
                    This manager can no longer be chosen. Clear the checkbox to remove.
                  </span>
                )}
              </Label>
            </div>
          )
        })}
        {options.size === 0 && (
          <p className="text-sm text-muted-foreground">
            No managers can be chosen for this property yet.
          </p>
        )}
      </div>

      <FormActions dirty={dirty} onReset={reset} error={saveError} pending={isPending}>
        <Button
          pending={isPending}
          pendingLabel="Saving…"
          disabled={disabled || !dirty || missingRecipient}
          onClick={save}
        >
          {saveLabel}
        </Button>
      </FormActions>
    </div>
  )
}
