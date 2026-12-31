import { useState } from 'react'
import { toast } from 'sonner'
import { Checkbox } from '#/components/ui/checkbox'
import { Label } from '#/components/ui/label'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import type { NotificationResetInput } from '../contracts'
import type { NotificationQuietHoursInput } from '../contracts'
import type { ResetGroup } from './notification-reset-review'

/**
 * Freeze the choices when the dialog opens. Refetches remove successes from
 * the underlying page. Retrying never resends those, even on a stale query.
 */
export function NotificationResetDialog({
  groups,
  close,
  reset,
  followWindow,
}: Readonly<{
  groups: readonly ResetGroup[]
  close: () => void
  reset: (data: NotificationResetInput) => Promise<void>
  followWindow: (data: NotificationQuietHoursInput) => Promise<unknown>
}>) {
  const choices = groups.flatMap((group) => group.choices)
  const quiet = groups[0]?.category === 'quiet'
  const [selected, setSelected] = useState(
    () => new Set(choices.filter((row) => row.change).map((row) => row.id)),
  )
  const [failed, setFailed] = useState<Set<string> | null>(null)
  const [working, setWorking] = useState(false)
  const apply = async () => {
    setWorking(true)
    const remaining = new Set<string>()
    for (const { id, change } of choices) {
      if (!change || !selected.has(id)) continue
      try {
        if ('channel' in change) await reset(change)
        else await followWindow(change)
      } catch {
        remaining.add(id)
      }
    }
    if (remaining.size) {
      setWorking(false)
      setFailed(remaining)
      setSelected(remaining)
      const done = selected.size - remaining.size
      // ConfirmationDialog shows a reader-facing refusal without a second toast.
      throw `${done} of ${selected.size} changes saved. Only the failed choices remain. If your settings changed, refresh and review them again.`
    }
    toast.success(
      quiet
        ? 'Selected properties now follow your quiet hours'
        : 'Selected channels now follow your defaults',
    )
  }
  return (
    <ConfirmationDialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={
        quiet
          ? 'Follow your quiet hours and urgent email settings?'
          : 'Use your defaults for these notifications?'
      }
      description={
        quiet
          ? 'Review both settings for each property. Your channel choices stay the same.'
          : 'Only the checked channels will follow your defaults. Quiet hours, urgent email rules and account notices stay the same.'
      }
      cancelLabel={failed ? 'Close' : 'Cancel'}
      confirmLabel={
        failed ? 'Try again' : quiet ? 'Use my quiet hours' : 'Use my defaults'
      }
      pendingLabel="Saving…"
      confirmDisabled={working || selected.size === 0}
      onConfirm={apply}
    >
      <div className="max-h-[45dvh] space-y-4 overflow-y-auto p-1">
        {groups.map((group) => {
          const visible = group.choices.filter((row) => !failed || failed.has(row.id))
          if (!visible.length) return null
          return (
            <fieldset
              key={`${group.propertyId}-${group.category}`}
              className="min-w-0 space-y-2"
            >
              <legend className="mb-1 text-sm font-medium wrap-anywhere">
                {group.name} · {group.title}
              </legend>
              {visible.map(({ id, label, detail, change }) =>
                change ? (
                  <div key={id} className="flex items-start gap-3 py-1">
                    <Checkbox
                      id={id}
                      disabled={working}
                      checked={selected.has(id)}
                      onCheckedChange={(value) => {
                        const next = new Set(selected)
                        if (value === true) next.add(id)
                        else next.delete(id)
                        setSelected(next)
                      }}
                    />
                    <Label htmlFor={id}>
                      {label} {detail}
                    </Label>
                  </div>
                ) : (
                  <p key={id} className="pl-7 text-sm text-muted-foreground">
                    {label} {detail}
                  </p>
                ),
              )}
            </fieldset>
          )
        })}
      </div>
    </ConfirmationDialog>
  )
}
