import { Building2 } from 'lucide-react'
import { InlineLink } from '#/components/ui/inline-link'
import { useForm } from '@tanstack/react-form'
import { CountryCombobox } from '#/components/forms/country-combobox'
import { FormActions } from '#/components/forms/form-actions'
import { FormFieldFrame } from '#/components/forms/form-field-frame'
import { submitHandler } from '#/components/forms/form-submit'
import { FormTextField, type BaseFieldApi } from '#/components/forms/form-text-field'
import { SubmitButton } from '#/components/forms/submit-button'
import { TimezoneCombobox } from '#/components/forms/timezone-combobox'
import type { Action } from '#/components/hooks/use-action'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { FieldGroup } from '#/components/ui/field'
import { updatePropertyInputSchema } from '#/contexts/property/profile/contracts'
import { PROPERTY_COUNTRY_OPTIONS } from './property-profile-options'

const profileFormSchema = updatePropertyInputSchema
  .pick({ name: true, countryCode: true, timezone: true })
  .required()

export type PropertyProfileUpdateAction = Action<
  Readonly<{
    data: Readonly<{
      propertyId: string
      expectedProfile: Readonly<{
        profileVersion: number
        sourceEpoch: number
        countryCode: string | null
      }>
      name: string
      countryCode: string
      timezone: string
    }>
  }>
>

type Props = Readonly<{
  property: Readonly<{
    id: string
    name: string
    countryCode: string | null
    timezone: string
    address: string | null
    profileVersion: number
    sourceEpoch: number
  }>
  canEdit: boolean
  updateProperty: PropertyProfileUpdateAction
}>

/**
 * The facts RepKey keeps about the business itself. Editing country or
 * timezone changes business facts only — it moves no data — so both are
 * ordinary edits. The address comes from Google and is shown, not edited.
 */
export function PropertyProfileCard({ property, canEdit, updateProperty }: Props) {
  const form = useForm({
    defaultValues: {
      name: property.name,
      countryCode: property.countryCode ?? '',
      timezone: property.timezone,
    },
    validators: { onSubmit: profileFormSchema },
    onSubmit: async ({ value }) => {
      if (!canEdit || updateProperty.isPending) return
      await updateProperty({
        data: {
          propertyId: property.id,
          ...value,
          expectedProfile: {
            profileVersion: property.profileVersion,
            sourceEpoch: property.sourceEpoch,
            countryCode: property.countryCode,
          },
        },
      })
    },
  })
  const disabled = !canEdit || updateProperty.isPending

  return (
    <form onSubmit={submitHandler(form)}>
      <Card>
        <CardHeader>
          <CardTitle as="h2">{property.name}</CardTitle>
          <CardDescription>
            Edit how this property appears in Reputation Key. The address comes from
            Google.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 p-4 text-sm">
            <Building2 aria-hidden className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 basis-44 wrap-anywhere">
              {property.address ?? 'No address on the Business Profile'}
            </span>
            <InlineLink
              standalone
              to="/properties/$propertyId/settings/google"
              params={{ propertyId: property.id }}
            >
              Google connection
            </InlineLink>
          </div>
          <FieldGroup>
            <form.Field name="name">
              {(field: BaseFieldApi) => (
                <FormTextField
                  field={field}
                  id="property-profile-name"
                  label="Property name"
                  maxLength={100}
                  disabled={disabled}
                />
              )}
            </form.Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <form.Field name="countryCode">
                {(field) => {
                  const invalid = field.state.meta.isTouched && !field.state.meta.isValid
                  return (
                    <FormFieldFrame
                      id="property-profile-country"
                      label="Country"
                      invalid={invalid}
                      errors={invalid ? field.state.meta.errors : undefined}
                    >
                      <CountryCombobox
                        id="property-profile-country"
                        value={field.state.value}
                        countries={PROPERTY_COUNTRY_OPTIONS}
                        disabled={disabled}
                        aria-invalid={invalid}
                        onBlur={field.handleBlur}
                        onValueChange={field.handleChange}
                      />
                    </FormFieldFrame>
                  )
                }}
              </form.Field>
              <form.Field name="timezone">
                {(field) => {
                  const invalid = field.state.meta.isTouched && !field.state.meta.isValid
                  return (
                    <FormFieldFrame
                      id="property-profile-timezone"
                      label="Timezone"
                      invalid={invalid}
                      errors={invalid ? field.state.meta.errors : undefined}
                    >
                      <form.Subscribe selector={(state) => state.values.countryCode}>
                        {(countryCode) => (
                          <TimezoneCombobox
                            id="property-profile-timezone"
                            value={field.state.value}
                            countryCode={countryCode || null}
                            disabled={disabled}
                            aria-invalid={invalid}
                            onBlur={field.handleBlur}
                            onValueChange={field.handleChange}
                          />
                        )}
                      </form.Subscribe>
                    </FormFieldFrame>
                  )
                }}
              </form.Field>
            </div>
          </FieldGroup>
          {!canEdit ? (
            <p className="text-sm text-muted-foreground">
              Ask an account admin or a manager of this property to change these details.
            </p>
          ) : null}
        </CardContent>
        {canEdit ? (
          <CardFooter className="border-t">
            <FormActions form={form} error={updateProperty.error}>
              <form.Subscribe selector={(state) => state.isDefaultValue}>
                {(unchanged) => (
                  <SubmitButton
                    disabled={unchanged}
                    mutation={updateProperty}
                    form={form}
                  >
                    Save changes
                  </SubmitButton>
                )}
              </form.Subscribe>
            </FormActions>
          </CardFooter>
        ) : null}
      </Card>
    </form>
  )
}
