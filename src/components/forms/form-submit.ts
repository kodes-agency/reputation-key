import type { FormEventHandler } from 'react'
import type { AnyFormApi } from '@tanstack/react-form'

type SubmittableForm = Readonly<{
  handleSubmit: () => Promise<void>
}>

/** A caller may hand over only a `handleSubmit`, such as one that queues the submit. */
function isFormApi(form: SubmittableForm): form is AnyFormApi {
  return 'setFieldMeta' in form
}

/**
 * Forgets what the last submit said about each field. TanStack keeps such an error until
 * its own field is edited and stops a submit before the form's schema runs again, so a
 * rule about two fields, corrected in the other one, would leave Save doing nothing.
 * The submit that follows judges every value again, so a wrong one is still refused.
 */
function forgetLastSubmitErrors(form: AnyFormApi): void {
  for (const name of Object.keys(form.state.fieldMeta)) {
    if (form.getFieldMeta(name)?.errorMap.onSubmit === undefined) continue
    form.setFieldMeta(name, (meta) => ({
      ...meta,
      errorMap: { ...meta.errorMap, onSubmit: undefined },
      errorSourceMap: { ...meta.errorSourceMap, onSubmit: undefined },
    }))
  }
}

export function submitForm(form: SubmittableForm): Promise<void> {
  if (isFormApi(form)) {
    // After a refused attempt TanStack no longer stops a second submit by itself.
    if (form.state.isSubmitting) return Promise.resolve()
    forgetLastSubmitErrors(form)
  }
  return form.handleSubmit().catch(() => undefined)
}

/**
 * Prevents native submission and consumes TanStack Form's final rejection. The one
 * wiring for a form's `onSubmit`: a form that spells its own copy drifts.
 *
 * It stops the event too: a React event bubbles through portals, so a form in a dialog
 * opened from inside another form would otherwise submit that form as well.
 *
 * The action already retains rejection state for FormErrorBanner, while handleSubmit
 * rethrows it; leaving that promise unawaited turns every designed refusal into an
 * unhandled rejection. This also hides errors thrown before or beside the action inside
 * onSubmit, but validators.onSubmit limits that trade-off to already-validated values.
 */
export function submitHandler(form: SubmittableForm): FormEventHandler<HTMLFormElement> {
  return (event) => {
    event.preventDefault()
    event.stopPropagation()
    void submitForm(form)
  }
}
