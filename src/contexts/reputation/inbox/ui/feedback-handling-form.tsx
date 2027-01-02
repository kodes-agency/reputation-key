import type { ReactNode } from 'react'
import { useForm } from '@tanstack/react-form'
import { DialogCancel, DialogFooter } from '#/components/ui/dialog'
import { Field, FieldError, FieldLabel } from '#/components/ui/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import { submitHandler } from '#/components/forms/form-submit'
import { FormTextarea } from '#/components/forms/form-textarea'
import { SubmitButton } from '#/components/forms/submit-button'
import { feedbackHandlingDecisionDto } from '#/contexts/reputation/inbox/contracts'
import { PRIVATE_FEEDBACK_HANDLING_OUTCOMES } from '#/contexts/reputation/inbox/contracts'
import type { PrivateFeedbackHandlingOutcome } from '#/contexts/reputation/public-api'
import { feedbackHandlingOutcomeLabel } from './feedback-handling-presentation'

export type FeedbackHandlingDecision = Readonly<{
  outcome: PrivateFeedbackHandlingOutcome
  internalNote: string | null
}>

export type FeedbackDraftChange = (
  values: Readonly<{ outcome?: PrivateFeedbackHandlingOutcome; internalNote: string }>,
) => void

type Props = Readonly<{
  mode: 'mark' | 'correct'
  initialOutcome?: PrivateFeedbackHandlingOutcome
  initialNote?: string | null
  onDraftChange?: FeedbackDraftChange
  mutation: Readonly<{ isPending: boolean; error: unknown }>
  blockedReason?: string
  retryRead?: ReactNode
  onConfirm: (decision: FeedbackHandlingDecision) => Promise<unknown>
}>

export function FeedbackHandlingForm(props: Props) {
  const form = useForm({
    defaultValues: {
      outcome: props.initialOutcome ?? '',
      internalNote: props.initialNote ?? '',
    },
    listeners: {
      onChange: ({ formApi }) => {
        const { outcome, internalNote } = formApi.state.values
        props.onDraftChange?.({
          outcome: outcome ? (outcome as PrivateFeedbackHandlingOutcome) : undefined,
          internalNote,
        })
      },
    },
    validators: { onSubmit: feedbackHandlingDecisionDto },
    onSubmit: async ({ value }) => {
      if (props.blockedReason) return
      const parsed = feedbackHandlingDecisionDto.parse(value)
      await props.onConfirm({
        outcome: parsed.outcome,
        internalNote: parsed.internalNote.trim() || null,
      })
    },
  })

  return (
    <form className="grid gap-5" onSubmit={submitHandler(form)}>
      <form.Field name="outcome">
        {(field) => (
          <Field data-invalid={!field.state.meta.isValid}>
            <FieldLabel htmlFor="feedback-handling-outcome">Outcome</FieldLabel>
            <Select
              value={field.state.value}
              onValueChange={(value) =>
                field.handleChange(value as PrivateFeedbackHandlingOutcome)
              }
              onOpenChange={(open) => {
                if (!open) field.handleBlur()
              }}
              disabled={props.mutation.isPending}
            >
              <SelectTrigger id="feedback-handling-outcome">
                <SelectValue placeholder="Choose an outcome" />
              </SelectTrigger>
              <SelectContent>
                {PRIVATE_FEEDBACK_HANDLING_OUTCOMES.map((outcome) => (
                  // A MENU ITEM, so it keeps a 44 px floor below `md` while
                  // the trigger above and the footer's buttons are 36:
                  // five options stacked edge to edge with no gap, where a thumb
                  // that misses one records the neighbouring outcome. These
                  // options render into a Radix portal at `document.body`, so
                  // they are NOT descendants of `DialogContent` and no call-site
                  // selector on the dialog can reach them — the class has to sit
                  // on the item itself. `min-h-`, not `h-`, because `Reviewed —
                  // no additional step` wraps at 320 px. Same spelling as
                  // `inbox-reopen-dialog.tsx`.
                  <SelectItem key={outcome} value={outcome}>
                    {feedbackHandlingOutcomeLabel(outcome)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError
              errors={field.state.meta.errors as Array<{ message?: string } | undefined>}
            />
          </Field>
        )}
      </form.Field>
      <form.Field name="internalNote">
        {(field) => (
          <FormTextarea
            field={field}
            id="feedback-handling-note"
            label="Internal note"
            optional
            maxLength={2_000}
            rows={4}
            placeholder="Add context that will help other managers"
            disabled={props.mutation.isPending}
            description="Only managers with access to this property can see this note. It is never shown to the customer."
          />
        )}
      </form.Field>
      {/* A read can already be in progress at mount. The dialog owns its own
          refusal, so every message passed here belongs to this opening. */}
      <FormErrorBanner error={props.blockedReason ?? props.mutation.error} />
      {props.retryRead}
      <DialogFooter>
        <DialogCancel />
        <SubmitButton
          mutation={props.mutation}
          form={form}
          disabled={!!props.blockedReason}
        >
          {props.mode === 'mark' ? 'Mark as handled' : 'Save correction'}
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}
