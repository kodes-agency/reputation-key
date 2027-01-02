import { useForm } from '@tanstack/react-form'
import { FormActions } from '#/components/forms/form-actions'
import { submitHandler } from '#/components/forms/form-submit'
import { FormTextField } from '#/components/forms/form-text-field'
import type { BaseFieldApi } from '#/components/forms/form-text-field'
import { FormTextarea } from '#/components/forms/form-textarea'
import type { BaseFieldApiTextarea } from '#/components/forms/form-textarea'
import { SubmitButton } from '#/components/forms/submit-button'
import { FieldGroup } from '#/components/ui/field'
import { propertyPortalBrandContentInputSchema } from '#/contexts/portal/editor/portal-experience.contracts'
import type { OfferedGuestLocale } from '#/shared/domain/guest-locale'
import type { PortalExperienceActions } from './portal-experience-settings-types'
import { useExplicitDraftGuard } from '#/contexts/portal/editor/ui/use-portal-form-autosave'

const propertyContentFormSchema = propertyPortalBrandContentInputSchema
  .pick({ title: true, shortDescription: true })
  .required()

/**
 * The property's welcome line and link preview in one language: what every
 * portal of the property starts from. Property-wide, so it keeps an explicit
 * Save, and only an account admin may change it.
 */
export function PortalPropertyContentForm({
  locale,
  propertyId,
  initialTitle,
  initialDescription,
  action,
  readOnly,
}: Readonly<{
  locale: OfferedGuestLocale
  propertyId: string
  initialTitle: string
  initialDescription: string
  action: PortalExperienceActions['saveContent']
  readOnly: boolean
}>) {
  const form = useForm({
    defaultValues: { title: initialTitle, shortDescription: initialDescription },
    validators: { onSubmit: propertyContentFormSchema },
    onSubmit: async ({ value }) => {
      const parsed = propertyContentFormSchema.parse(value)
      await action({ data: { propertyId, locale, ...parsed } })
      // The saved wording is the trimmed one; a space left in a field would read as an edit.
      form.setFieldValue('title', parsed.title)
      form.setFieldValue('shortDescription', parsed.shortDescription)
    },
  })
  useExplicitDraftGuard(`content-${locale}`, form)
  return (
    <form className="space-y-3" onSubmit={submitHandler(form)}>
      <FieldGroup>
        <form.Field name="title">
          {(field: BaseFieldApi) => (
            <FormTextField
              field={field}
              id={`portal-content-title-${locale}`}
              label="Welcome line for every portal"
              maxLength={120}
              readOnly={readOnly}
              disabled={action.isPending}
            />
          )}
        </form.Field>
        <form.Field name="shortDescription">
          {(field: BaseFieldApiTextarea) => (
            <FormTextarea
              field={field}
              id={`portal-content-description-${locale}`}
              label="Link preview for every portal"
              rows={2}
              maxLength={500}
              readOnly={readOnly}
              disabled={action.isPending}
            />
          )}
        </form.Field>
      </FieldGroup>
      {!readOnly ? (
        <FormActions form={form} error={action.error}>
          <SubmitButton mutation={action} form={form} variant="outline" requireChange>
            Save property wording
          </SubmitButton>
        </FormActions>
      ) : null}
    </form>
  )
}
