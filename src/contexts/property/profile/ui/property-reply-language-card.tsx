import { useForm } from '@tanstack/react-form'
import { StatusBadge } from '#/components/ui/status-badge'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { FieldGroup } from '#/components/ui/field'
import { FormActions } from '#/components/forms/form-actions'
import { FormSelectField } from '#/components/forms/form-select-field'
import { submitHandler } from '#/components/forms/form-submit'
import { SubmitButton } from '#/components/forms/submit-button'
import type { Action } from '#/components/hooks/use-action'
import { updatePropertyInputSchema } from '#/contexts/property/profile/contracts'
import { PROPERTY_REPLY_LANGUAGE_OPTIONS } from './property-reply-language-options'

const UNCONFIGURED = '__not_configured__'
const UNCONFIGURED_LABEL = 'Not configured'
const CHOICES = [
  { value: UNCONFIGURED, label: UNCONFIGURED_LABEL },
  ...PROPERTY_REPLY_LANGUAGE_OPTIONS.map(({ tag, label }) => ({ value: tag, label })),
]
const DEFAULT_LANGUAGE_HELP =
  'This choice is explicit and is never inferred from the property country or timezone.'
const replyLanguageFormSchema = updatePropertyInputSchema
  .pick({ defaultReplyLanguage: true })
  .required()

type UpdateInput = Readonly<{
  data: Readonly<{
    propertyId: string
    defaultReplyLanguage: string | null
  }>
}>

export type PropertyReplyLanguageUpdateAction = Action<UpdateInput, unknown>

type Props = Readonly<{
  property: Readonly<{
    id: string
    name: string
    defaultReplyLanguage?: string | null
  }>
  updateProperty: PropertyReplyLanguageUpdateAction
}>

export function PropertyReplyLanguageCard({ property, updateProperty }: Props) {
  const configuredLanguage = property.defaultReplyLanguage ?? null
  const form = useForm({
    defaultValues: { defaultReplyLanguage: configuredLanguage },
    validators: { onSubmit: replyLanguageFormSchema },
    onSubmit: async ({ value }) => {
      await updateProperty({
        data: {
          propertyId: property.id,
          defaultReplyLanguage: value.defaultReplyLanguage,
        },
      })
    },
  })

  return (
    <form onSubmit={submitHandler(form)}>
      <Card className="min-w-0">
        <CardHeader className="border-b">
          <CardTitle as="h2">Reply language</CardTitle>
          <CardDescription>
            Default for public replies and AI drafts at {property.name}. Each review can
            still use the customer&apos;s language instead.
          </CardDescription>
          <CardAction>
            <StatusBadge
              tone={configuredLanguage ? 'positive' : 'neutral'}
              label={configuredLanguage ? 'Configured' : UNCONFIGURED_LABEL}
            />
          </CardAction>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <FieldGroup>
            <form.Field name="defaultReplyLanguage">
              {(field) => {
                const invalid = field.state.meta.isTouched && !field.state.meta.isValid
                return (
                  <FormSelectField
                    id="property-reply-language"
                    label="Property default"
                    description={DEFAULT_LANGUAGE_HELP}
                    options={CHOICES}
                    value={field.state.value ?? UNCONFIGURED}
                    invalid={invalid}
                    errors={field.state.meta.errors}
                    disabled={updateProperty.isPending}
                    triggerClassName="max-w-md"
                    onValueChange={(value) =>
                      field.handleChange(value === UNCONFIGURED ? null : value)
                    }
                    onBlur={field.handleBlur}
                  />
                )
              }}
            </form.Field>
          </FieldGroup>
        </CardContent>

        <CardFooter className="border-t">
          <FormActions form={form} error={updateProperty.error}>
            <SubmitButton mutation={updateProperty} form={form} requireChange>
              Save reply language
            </SubmitButton>
          </FormActions>
        </CardFooter>
      </Card>
    </form>
  )
}
