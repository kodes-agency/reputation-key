import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useInboxDialogError } from './use-inbox-dialog-error'
import { Button } from '#/components/ui/button'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#/components/ui/dialog'
import { Label } from '#/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { Textarea } from '#/components/ui/textarea'
import type { ManualReopenReason } from '#/contexts/reputation/public-api'
import { guardInboxEditorEscape } from './page/use-inbox-keyboard-shortcuts'

export type InboxReopenDecision = Readonly<{
  reason: ManualReopenReason
  explanation: string | null
}>

const REOPEN_REASONS: ReadonlyArray<
  Readonly<{ value: ManualReopenReason; label: string }>
> = [
  {
    value: 'guest_follow_up_still_needed',
    label: 'Customer follow-up is still needed',
  },
  {
    value: 'internal_follow_up_still_needed',
    label: 'Internal follow-up is still needed',
  },
  { value: 'new_information', label: 'New information' },
  { value: 'correcting_handling_status', label: 'Correcting handling status' },
  { value: 'other', label: 'Other' },
]

type Props = Readonly<{
  children?: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  itemCount?: number
  pending: boolean
  onConfirm: (decision: InboxReopenDecision) => Promise<unknown>
}>

export function InboxReopenDialog({
  children,
  open,
  onOpenChange,
  itemCount = 1,
  pending,
  onConfirm,
}: Props) {
  const [internalOpen, setInternalOpen] = useState(false)
  const [reason, setReason] = useState<ManualReopenReason | ''>('')
  const [explanation, setExplanation] = useState('')
  const effectiveOpen = open ?? internalOpen
  const confirmButton = useRef<HTMLButtonElement>(null)
  const { refusal, clear, report } = useInboxDialogError(
    effectiveOpen,
    'Couldn’t confirm reopening. Check the original item before trying again.',
  )
  // The disabled submit button lost focus while saving. Restore the enabled
  // action on refusal, as ConfirmationDialog does, so Tab can move again.
  useEffect(() => {
    if (effectiveOpen && !pending && refusal !== null) confirmButton.current?.focus()
  }, [effectiveOpen, pending, refusal])
  const changeOpen = (next: boolean) => {
    if (open === undefined) setInternalOpen(next)
    if (!next) {
      setReason('')
      setExplanation('')
      clear()
    }
    onOpenChange?.(next)
  }

  const otherExplanation = explanation.trim()
  const canConfirm = reason !== '' && (reason !== 'other' || otherExplanation.length > 0)

  // The command may refuse (a withdrawn source, a stale revision): the dialog
  // stays open with the reason in view instead of leaking the rejection.
  const submit = async () => {
    if (!canConfirm) return
    clear()
    try {
      await onConfirm({
        reason,
        explanation: reason === 'other' ? otherExplanation : null,
      })
    } catch (error) {
      report(error)
      return
    }
    changeOpen(false)
  }

  return (
    // Escape and an outside click are refused while the reopen is in flight
    // (`busy`), exactly as Cancel is. A caller that lets the refusal reject — the
    // pane, whose `updateStatus` deliberately carries no toast, so one refused
    // reopen is reported once — has it shown HERE, in the banner, and a dialog
    // dismissed mid-request would have received it closed, where nobody sees it.
    // The list's bulk reopen catches its own refusal (`inbox-bulk-actions.tsx`,
    // `handleReopen`) and reports it in the list's own live region, so there this
    // dialog just closes.
    <Dialog open={effectiveOpen} busy={pending} onOpenChange={changeOpen}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      {/* `showCloseButton={false}`: the dialog's full-width `Cancel` is the exit
          (a dialog whose footer has Cancel may drop the corner close), and it
          keeps the pane's only control whose accessible name is exactly `Close`
          out of the DOM, the name `inbox-triage.spec.ts:85` and `:222` assert a
          count of zero for. Escape and the overlay still dismiss. */}
      <DialogContent showCloseButton={false} onEscapeKeyDown={guardInboxEditorEscape}>
        <DialogHeader>
          <DialogTitle>
            {itemCount === 1 ? 'Reopen work' : `Reopen ${itemCount} items`}
          </DialogTitle>
          <DialogDescription>
            Choose a neutral reason. Earlier handling decisions and timing results stay
            unchanged.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="inbox-reopen-reason">Reason</Label>
            <Select
              value={reason}
              onValueChange={(value) => {
                const next = value as ManualReopenReason
                setReason(next)
                if (next !== 'other') setExplanation('')
              }}
              disabled={pending}
            >
              <SelectTrigger
                id="inbox-reopen-reason"
                aria-label="Reason for reopening"
                // No class: the trigger is 44 px below `md`, the Button's
                // touch height. The bulk `Reopen` in the list wraps its toolbar
                // button in this same dialog (`inbox-bulk-actions.tsx`).
              >
                <SelectValue placeholder="Choose a reason" />
              </SelectTrigger>
              <SelectContent>
                {REOPEN_REASONS.map((option) => (
                  // MENU ITEMS, so they keep 44 px below `md` while the
                  // trigger drops to 36: five adjacent reasons stacked edge to
                  // edge with no gap, where the primitive's 32 px lets a thumb
                  // that misses one pick its neighbour — and the one picked
                  // here is written into the reopen event as the durable
                  // explanation for why the cycle came back. `min-h-`, because
                  // these labels wrap at 320 px.
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {reason === 'other' ? (
            <div className="grid gap-2">
              <Label htmlFor="inbox-reopen-explanation">Short explanation</Label>
              <Textarea
                id="inbox-reopen-explanation"
                value={explanation}
                maxLength={280}
                onChange={(event) => setExplanation(event.target.value)}
                disabled={pending}
              />
            </div>
          ) : null}
          <FormErrorBanner error={refusal} />
        </div>
        <DialogFooter>
          {/* No class on either button: both are 44 px below `md`. The same markup is the list's bulk-reopen
              dialog (`inbox-bulk-actions.tsx`). */}
          <DialogCancel />
          <Button
            ref={confirmButton}
            type="button"
            onClick={submit}
            pending={pending}
            disabled={!canConfirm}
          >
            Reopen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
