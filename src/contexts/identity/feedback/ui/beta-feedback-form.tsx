import { useMemo, useState } from 'react'
import { useForm, useStore } from '@tanstack/react-form'
import { Bug, Lightbulb } from 'lucide-react'
import { DialogErrorBanner } from '#/components/forms/dialog-error-banner'
import { submitForm, submitHandler } from '#/components/forms/form-submit'
import { FormTextarea } from '#/components/forms/form-textarea'
import type { BaseFieldApiTextarea } from '#/components/forms/form-textarea'
import { SubmitButton } from '#/components/forms/submit-button'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { DialogCancel, DialogFooter } from '#/components/ui/dialog'
import { useDialogBusy } from '#/components/ui/dialog-dismissal'
import { Kbd } from '#/components/ui/kbd'
import { useShortcutModifier } from '#/components/hooks/use-shortcut-modifier'
import { betaFeedbackInputSchema } from '#/shared/beta-feedback/beta-feedback-contract'
import type {
  BetaFeedbackImpact,
  BetaFeedbackType,
} from '#/shared/beta-feedback/beta-feedback-contract'
import type { MaskedLayout } from '#/shared/beta-feedback/beta-feedback-layout'
import { latestRecordedError } from '#/shared/observability/recorded-browser-errors'
import { captureCurrentMaskedLayout } from './beta-feedback-capture'
import { BetaFeedbackChoiceGroup, type BetaFeedbackChoice } from './beta-feedback-choice'
import { BetaFeedbackErrorNotice } from './beta-feedback-error-notice'
import { BetaFeedbackLayoutConsent } from './beta-feedback-layout-consent'
import { BetaFeedbackScreenshotField } from './beta-feedback-screenshot-field'
import {
  firstImageFile,
  useBetaFeedbackScreenshot,
} from './beta-feedback-screenshot-state'
import {
  type BetaFeedbackFormProps,
  currentBetaFeedbackContext,
} from './beta-feedback-form-context'
import {
  betaFeedbackFormSchema,
  emptyBetaFeedbackForm,
  impactForType,
  impactOptionsFor,
  toBetaFeedbackInput,
} from './beta-feedback-form-model'

const TYPE_OPTIONS: ReadonlyArray<BetaFeedbackChoice<BetaFeedbackType>> = [
  {
    value: 'bug',
    label: 'Something is broken',
    hint: 'An error, a wrong result, or a step that will not complete',
    icon: <Bug className="size-4" />,
  },
  {
    value: 'suggestion',
    label: 'I have an idea',
    hint: 'A change that would make your work easier',
    icon: <Lightbulb className="size-4" />,
  },
]

export function BetaFeedbackForm({ submitFeedback, onSubmitted }: BetaFeedbackFormProps) {
  const submit = useActionMutation(submitFeedback)
  // This body owns the request, the launcher owns the dialog: the report is not
  // lost to an Escape while it is on its way.
  useDialogBusy(submit.isPending)
  // Read once on mount: the list must not shift while the reporter is typing.
  const [recordedError] = useState(() => latestRecordedError())
  // Captured once, when the dialog opens over the page the reporter is
  // describing. Re-capturing later would picture the form, not the bug.
  const [maskedLayout, setMaskedLayout] = useState<MaskedLayout | null>(() =>
    captureCurrentMaskedLayout(),
  )
  const screenshot = useBetaFeedbackScreenshot()

  const form = useForm({
    defaultValues: emptyBetaFeedbackForm,
    validators: { onSubmit: betaFeedbackFormSchema },
    onSubmit: async ({ value }) => {
      // The keyboard shortcut can submit without pressing the disabled button.
      if (screenshot.state.status === 'preparing') return
      const values = betaFeedbackFormSchema.parse(value)
      const data = betaFeedbackInputSchema.parse(
        toBetaFeedbackInput(
          values,
          currentBetaFeedbackContext(),
          recordedError?.eventId ?? null,
          maskedLayout,
          screenshot.state.status === 'ready'
            ? screenshot.state.prepared.screenshot
            : null,
        ),
      )
      const receipt = await submit({ data })
      onSubmitted(receipt.reference)
    },
  })

  const kind = useStore(form.store, (state) => state.values.kind) as BetaFeedbackType
  const isBug = kind === 'bug'
  const impactOptions = useMemo(() => impactOptionsFor(kind), [kind])

  const modifier = useShortcutModifier()
  const onKeyDown = (event: React.KeyboardEvent<HTMLFormElement>): void => {
    // The attachment preview lives in a portal. Its keys are not form commands.
    if (!event.currentTarget.contains(event.target as Node)) return
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      void submitForm(form)
    }
  }

  // A screenshot pasted anywhere in the form attaches; pasted text still lands
  // in the field it was pasted into.
  const onPaste = (event: React.ClipboardEvent<HTMLFormElement>): void => {
    if (submit.isPending || !event.currentTarget.contains(event.target as Node)) return
    const image = firstImageFile(event.clipboardData.files)
    if (!image) return
    event.preventDefault()
    void screenshot.attach(image)
  }

  return (
    <form
      onSubmit={submitHandler(form)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      className="space-y-5"
    >
      <form.Field name="kind">
        {(field) => (
          <BetaFeedbackChoiceGroup
            legend="What would you like to tell us?"
            name="beta-feedback-kind"
            layout="cards"
            value={field.state.value as BetaFeedbackType}
            options={TYPE_OPTIONS}
            disabled={submit.isPending}
            onChange={(next) => {
              field.handleChange(next)
              // Impact scales differ per type; keep the form in a valid state.
              form.setFieldValue(
                'impact',
                impactForType(next, form.getFieldValue('impact') as BetaFeedbackImpact),
              )
            }}
          />
        )}
      </form.Field>

      {isBug && recordedError && (
        <form.Field name="includeRecordedError">
          {(field) => (
            <BetaFeedbackErrorNotice
              eventId={recordedError.eventId}
              checked={field.state.value === true}
              onCheckedChange={field.handleChange}
              disabled={submit.isPending}
            />
          )}
        </form.Field>
      )}

      {isBug && maskedLayout && (
        <form.Field name="includeMaskedLayout">
          {(field) => (
            <BetaFeedbackLayoutConsent
              layout={maskedLayout}
              included={field.state.value === true}
              onIncludedChange={field.handleChange}
              onRemove={() => {
                // Removal discards the capture outright, so a later re-consent
                // cannot resurrect a picture the reporter chose to drop.
                field.handleChange(false)
                setMaskedLayout(null)
              }}
              disabled={submit.isPending}
            />
          )}
        </form.Field>
      )}

      <div className="space-y-4">
        {isBug && (
          <form.Field name="context">
            {(field: BaseFieldApiTextarea) => (
              <FormTextarea
                field={field}
                id="beta-feedback-context"
                label="What were you doing?"
                placeholder="Opening the Reviews page for a property…"
                rows={2}
                maxLength={2_000}
                disabled={submit.isPending}
              />
            )}
          </form.Field>
        )}

        <form.Field name="observed">
          {(field: BaseFieldApiTextarea) => (
            <FormTextarea
              field={field}
              id="beta-feedback-observed"
              label={isBug ? 'What happened?' : 'What would make your work easier?'}
              placeholder={
                isBug
                  ? 'The page stayed empty and nothing loaded.'
                  : 'Tell us what you would change, and what it would let you do.'
              }
              rows={isBug ? 3 : 5}
              maxLength={2_000}
              disabled={submit.isPending}
            />
          )}
        </form.Field>

        {isBug && (
          <form.Field name="expected">
            {(field: BaseFieldApiTextarea) => (
              <FormTextarea
                field={field}
                id="beta-feedback-expected"
                label="What did you expect instead?"
                placeholder="The reviews for that property should have appeared."
                rows={2}
                maxLength={2_000}
                disabled={submit.isPending}
              />
            )}
          </form.Field>
        )}
      </div>

      <BetaFeedbackScreenshotField
        state={screenshot.state}
        onAttach={(file) => void screenshot.attach(file)}
        onRemove={screenshot.remove}
        disabled={submit.isPending}
      />

      <form.Field name="impact">
        {(field) => (
          <BetaFeedbackChoiceGroup
            legend={isBug ? 'How much did this affect you?' : 'How much would this help?'}
            name="beta-feedback-impact"
            layout="rows"
            value={field.state.value as BetaFeedbackImpact}
            options={impactOptions}
            disabled={submit.isPending}
            onChange={field.handleChange}
          />
        )}
      </form.Field>

      <DialogErrorBanner error={submit.error} />
      <DialogFooter
        noteClassName="text-xs max-sm:hidden"
        note={
          <span>
            <Kbd>{modifier}</Kbd> <Kbd>↵</Kbd> to send
          </span>
        }
      >
        <DialogCancel />
        <SubmitButton
          mutation={submit}
          form={form}
          disabled={screenshot.state.status === 'preparing'}
        >
          Send report
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}
