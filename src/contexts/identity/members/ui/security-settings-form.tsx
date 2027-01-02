import { useForm } from '@tanstack/react-form'
import { ControlSize } from '#/components/ui/control-size'
import { FieldGroup } from '#/components/ui/field'
import { FormActions } from '#/components/forms/form-actions'
import { submitHandler } from '#/components/forms/form-submit'
import { FormTextField } from '#/components/forms/form-text-field'
import { SubmitButton } from '#/components/forms/submit-button'
import type { BaseFieldApi } from '#/components/forms/form-text-field'
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { changePasswordSchema } from '#/contexts/identity/members/change-password.contracts'
import type { ChangePasswordInput } from '#/contexts/identity/members/change-password.contracts'
import type { Action } from '#/components/hooks/use-action'

type Props = Readonly<{
  changePassword: Action<{ data: { currentPassword: string; newPassword: string } }>
  staff?: boolean
}>

export function SecuritySettingsForm({ changePassword, staff = false }: Props) {
  const form = useForm({
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    } satisfies ChangePasswordInput,
    validators: { onSubmit: changePasswordSchema },
    onSubmit: async ({ value }) => {
      await changePassword({
        data: {
          currentPassword: value.currentPassword,
          newPassword: value.newPassword,
        },
      })
      form.reset()
    },
  })

  return (
    <ControlSize value="touch">
      <form method="post" onSubmit={submitHandler(form)} className="max-w-xl">
        <Card>
          {!staff && (
            <CardHeader>
              <CardTitle as="h2">Change password</CardTitle>
            </CardHeader>
          )}
          <CardContent className="space-y-6">
            <FieldGroup>
              <form.Field name="currentPassword">
                {(field: BaseFieldApi) => (
                  <FormTextField
                    field={field}
                    label="Current password"
                    id="current-password"
                    revealPassword="current password"
                    type="password"
                    autoComplete="current-password"
                  />
                )}
              </form.Field>
              <form.Field name="newPassword">
                {(field: BaseFieldApi) => (
                  <FormTextField
                    field={field}
                    label="New password"
                    id="new-password"
                    revealPassword="new password"
                    description="At least 8 characters."
                    type="password"
                    autoComplete="new-password"
                  />
                )}
              </form.Field>
              <form.Field name="confirmPassword">
                {(field: BaseFieldApi) => (
                  <FormTextField
                    field={field}
                    label="Confirm new password"
                    id="confirm-password"
                    revealPassword="confirmation"
                    type="password"
                    autoComplete="new-password"
                  />
                )}
              </form.Field>
            </FieldGroup>
          </CardContent>
          <CardFooter>
            <FormActions form={form} error={changePassword.error}>
              <SubmitButton mutation={changePassword} form={form} requireChange>
                Update password
              </SubmitButton>
            </FormActions>
          </CardFooter>
        </Card>
      </form>
    </ControlSize>
  )
}
