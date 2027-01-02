import type { ReactNode } from 'react'
import { useForm } from '@tanstack/react-form'
import { FormActions } from '#/components/forms/form-actions'
import { FormSelectField } from '#/components/forms/form-select-field'
import { submitHandler } from '#/components/forms/form-submit'
import { SubmitButton } from '#/components/forms/submit-button'
import type { Action } from '#/components/hooks/use-action'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { updatePropertyInputSchema } from '#/contexts/property/profile/contracts'
import { formatLongDate } from '#/shared/format/format'
import {
  DEFAULT_INBOX_HISTORY,
  INBOX_HISTORY_CHOICES,
  INBOX_HISTORY_LABEL,
  type InboxHistoryChoice,
} from '../../inbox-history.contracts'

const inboxStartFormSchema = updatePropertyInputSchema
  .pick({ inboxHistory: true })
  .required()

const CHOICES = INBOX_HISTORY_CHOICES.map((value) => ({
  value,
  label: INBOX_HISTORY_LABEL[value],
}))

type Props = Readonly<{
  property: Readonly<{
    id: string
    timezone: string
    createdAt: Date
    inboxStartsAt?: Date | null
    inboxHistory?: InboxHistoryChoice | null
  }>
  canEdit: boolean
  updateProperty: Action<
    Readonly<{
      data: Readonly<{ propertyId: string; inboxHistory: InboxHistoryChoice }>
    }>,
    unknown
  >
}>

/**
 * Where the Inbox of this property starts, and the answer that moves it. It says
 * what the date does and reads no count, so it holds for a property without older
 * reviews too.
 */
export function PropertyInboxStartCard({ property, canEdit, updateProperty }: Props) {
  if (canEdit)
    return <InboxStartForm property={property} updateProperty={updateProperty} />
  return (
    <InboxStartFrame property={property}>
      <p className="text-sm text-muted-foreground">
        Ask an account admin or a manager of this property to change this.
      </p>
    </InboxStartFrame>
  )
}

function InboxStartFrame({
  property,
  actions,
  children,
}: Pick<Props, 'property'> & Readonly<{ actions?: ReactNode; children: ReactNode }>) {
  const startsOn = formatLongDate(property.inboxStartsAt, property.timezone)
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle as="h2">Inbox start</CardTitle>
        <CardDescription>
          {startsOn
            ? `The Inbox starts on ${startsOn}. A review from before that day that still needs a reply waits under Older, unless it was edited or reopened, or someone marked it escalated or urgent. You can still reply to it.`
            : 'Reviews of any date are in the Inbox. None are under Older.'}
        </CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
      {actions ? <CardFooter className="border-t">{actions}</CardFooter> : null}
    </Card>
  )
}

function InboxStartForm({
  property,
  updateProperty,
}: Pick<Props, 'property' | 'updateProperty'>) {
  const form = useForm({
    defaultValues: { inboxHistory: property.inboxHistory ?? DEFAULT_INBOX_HISTORY },
    validators: { onSubmit: inboxStartFormSchema },
    onSubmit: async ({ value: { inboxHistory } }) => {
      if (updateProperty.isPending) return
      await updateProperty({ data: { propertyId: property.id, inboxHistory } })
    },
  })

  return (
    <form onSubmit={submitHandler(form)}>
      <InboxStartFrame
        property={property}
        actions={
          <FormActions form={form} error={updateProperty.error}>
            <form.Subscribe selector={(state) => state.isDefaultValue}>
              {(unchanged) => (
                <SubmitButton form={form} mutation={updateProperty} disabled={unchanged}>
                  Save Inbox start
                </SubmitButton>
              )}
            </form.Subscribe>
          </FormActions>
        }
      >
        {/* The label says from where the choice counts: "Last 30 days" alone would
            read like a period that moves. */}
        <form.Field name="inboxHistory">
          {(field) => (
            <FormSelectField
              id="property-inbox-start"
              label="Reviews to include from before this property was added"
              description={`This property was added on ${formatLongDate(property.createdAt, property.timezone)}.`}
              options={CHOICES}
              value={field.state.value}
              disabled={updateProperty.isPending}
              onValueChange={field.handleChange}
              onBlur={field.handleBlur}
            />
          )}
        </form.Field>
      </InboxStartFrame>
    </form>
  )
}
