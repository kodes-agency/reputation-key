// Shared form building block: a submit Button wired to a mutation and a form.
// Used in every form in the app. The pending state (spinner, aria-busy, disabled,
// reduced motion) and the touch height belong to the Button; this only decides
// when the Button is pending or blocked.

import type { ReactNode } from 'react'
import { useStore, type AnyFormApi } from '@tanstack/react-form'
import { Button, type ButtonProps } from '#/components/ui/button'

// Minimal type for any mutation — we only read isPending/error
type AnyMutation = { isPending: boolean; error: unknown }

// Minimal type for the form shape we need — avoids heavy FormApi generics
type FormLike = Readonly<{
  state: Readonly<{
    canSubmit: boolean
    isSubmitting: boolean
  }>
}>

type Shared = Readonly<{
  mutation: AnyMutation
  children: ReactNode
  /** The label while the mutation is pending. Without it the label stays. */
  pendingLabel?: string
  disabled?: boolean
}> &
  Pick<ButtonProps, 'variant' | 'size' | 'className'>

type OfAnyForm = Shared & Readonly<{ form?: FormLike; requireChange?: undefined }>

type OfSavedForm = Shared &
  Readonly<{
    form: AnyFormApi
    /**
     * True: disabled while the form holds only its saved values (its `defaultValues`).
     * False: a settings group whose values may be saved as they are.
     */
    requireChange: boolean
  }>

export function SubmitButton(props: OfAnyForm | OfSavedForm) {
  return props.requireChange === undefined ? (
    <FormButton {...props} />
  ) : (
    <SavedFormButton {...props} />
  )
}

/**
 * Reads the form's store, so the button follows each edit without a render of its parent.
 * An error of the last submit does not block it: such an error leaves only with an edit
 * of its own field, also when another edit made the values right.
 */
function SavedFormButton({
  form,
  requireChange,
  disabled = false,
  ...props
}: OfSavedForm) {
  const blocked = useStore(
    form.store,
    (current) => (requireChange && current.isDefaultValue) || current.isSubmitting,
  )
  return <FormButton {...props} disabled={disabled || blocked} />
}

function FormButton({
  mutation,
  form,
  children,
  pendingLabel,
  disabled = false,
  variant,
  size,
  className,
}: Shared & Readonly<{ form?: FormLike }>) {
  const isInvalid = form ? !form.state.canSubmit || form.state.isSubmitting : false

  return (
    <Button
      type="submit"
      variant={variant}
      size={size}
      className={className}
      pending={mutation.isPending}
      pendingLabel={pendingLabel}
      disabled={disabled || isInvalid}
    >
      {children}
    </Button>
  )
}
