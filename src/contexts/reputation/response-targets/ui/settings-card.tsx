import { Button } from '#/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#/components/ui/collapsible'
import { SectionTitle } from '#/components/ui/section-title'
import { ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useForm } from '@tanstack/react-form'
import type { Action } from '#/components/hooks/use-action'
import { FormActions } from '#/components/forms/form-actions'
import { submitHandler } from '#/components/forms/form-submit'
import { SubmitButton } from '#/components/forms/submit-button'
import { FormNumberField } from '#/components/forms/form-number-field'
import { RatingThresholdField } from '#/components/forms/rating-threshold-field'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { Badge } from '#/components/ui/badge'
import {
  organizationResponseTargetFormDto,
  type SetResponseTargetPolicyDtoInput,
} from '#/contexts/reputation/inbox/contracts'
import type {
  ResponseTargetPolicySettings,
  ResponseTargetPolicyWriteResult,
} from '#/contexts/reputation/public-api'

type UpdatePolicyAction = Action<
  Readonly<{ data: SetResponseTargetPolicyDtoInput }>,
  ResponseTargetPolicyWriteResult
>

type OrganizationPolicy =
  ResponseTargetPolicySettings['organization']['googleReviewResponse']

/**
 * The day the release that counts a Google response at its time on Google went
 * live. Responses closed earlier were counted at the time RepKey read them, and
 * no column records which rule closed a target, so the sentence needs this date.
 * Set it to the actual deploy date before the release goes out.
 */
const GOOGLE_TIME_CUTOVER_DATE = '21 October 2026'

/**
 * Google reviews only. A low-rated review is the work that goes wrong fastest,
 * so an Organization may give it a shorter target and therefore an earlier
 * halfway and target-time reminder. Off leaves one clock for every review,
 * which is what every Organization had before this control existed.
 */
function LowRatingTargetFields({
  form,
}: Readonly<{ form: ReturnType<typeof useLowRatingForm> }>) {
  return (
    <div className="sm:col-span-2">
      <form.Field name="shortenForLowRatings">
        {(field) => (
          <SettingSwitchRow
            id="shorten-for-low-ratings"
            label="Answer low-rated reviews sooner"
            description="A review at or below the rating you choose gets a shorter target, so its reminders come earlier."
            commit="deferred"
            checked={field.state.value === true}
            unsaved={!field.state.meta.isDefaultValue}
            onCheckedChange={field.handleChange}
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.shortenForLowRatings === true}>
        {(enabled) =>
          enabled ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-[9rem_9rem] sm:items-end">
              <form.Field name="lowRatingThreshold">
                {(field) => (
                  <RatingThresholdField
                    id="low-rating-threshold"
                    label="Low rating"
                    value={field.state.value}
                    onValueChange={field.handleChange}
                    onBlur={field.handleBlur}
                    invalid={field.state.meta.errors.length > 0}
                    errors={field.state.meta.errors}
                  />
                )}
              </form.Field>
              <form.Field name="lowRatingHours">
                {(field) => (
                  <FormNumberField
                    id="low-rating-hours"
                    label="Within (hours)"
                    min={1}
                    max={720}
                    field={field}
                  />
                )}
              </form.Field>
            </div>
          ) : null
        }
      </form.Subscribe>
    </div>
  )
}

/** The form shape both target cards share; only Google fills the last three. */
const useLowRatingForm = (
  policy: OrganizationPolicy,
  updatePolicy: UpdatePolicyAction,
  offersLowRating: boolean,
  onFailure: (error: unknown) => void,
) =>
  useForm({
    defaultValues: {
      durationHours: policy.durationMinutes / 60,
      shortenForLowRatings: policy.lowRating !== null,
      lowRatingThreshold: policy.lowRating?.threshold ?? 2,
      lowRatingHours: (policy.lowRating?.durationMinutes ?? 240) / 60,
    },
    validators: { onSubmit: organizationResponseTargetFormDto },
    onSubmit: async ({ value }) => {
      onFailure(null)
      try {
        await updatePolicy({
          data: {
            scope: 'organization',
            targetKind: policy.targetKind,
            durationMinutes: value.durationHours * 60,
            expectedPolicyVersion: policy.policyVersion,
            // Only the Google card may say anything about low ratings; the
            // private-feedback card leaves the stored value untouched.
            ...(offersLowRating
              ? {
                  lowRating: value.shortenForLowRatings
                    ? {
                        threshold: value.lowRatingThreshold,
                        durationMinutes: value.lowRatingHours * 60,
                      }
                    : null,
                }
              : {}),
          },
        })
      } catch (error) {
        onFailure(error)
        throw error
      }
    },
  })

function TargetPolicyForm({
  label,
  description,
  policy,
  updatePolicy,
  offersLowRating = false,
}: Readonly<{
  label: string
  description: string
  policy: OrganizationPolicy
  updatePolicy: UpdatePolicyAction
  offersLowRating?: boolean
}>) {
  // Two forms share one action, so each keeps the failure of its own last
  // attempt: the refusal shows beside the Save that was pressed, not on both.
  const [failure, setFailure] = useState<unknown>(null)
  const form = useLowRatingForm(policy, updatePolicy, offersLowRating, setFailure)

  return (
    <form
      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-end"
      onSubmit={submitHandler(form)}
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{label}</p>
          {policy.policySource === 'builtin_default' ? (
            <Badge variant="outline">Default</Badge>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <form.Field name="durationHours">
        {(field) => (
          <FormNumberField
            id={`${policy.targetKind}-hours`}
            label="Hours"
            min={1}
            max={720}
            field={field}
          />
        )}
      </form.Field>
      {offersLowRating ? <LowRatingTargetFields form={form} /> : null}
      <FormActions form={form} error={failure} className="sm:col-span-2">
        <SubmitButton mutation={updatePolicy} form={form} requireChange>
          Save target
        </SubmitButton>
      </FormActions>
    </form>
  )
}

/**
 * How a target is being kept, closed until someone asks: the page is for setting
 * targets, and its figures are read only when opened.
 */
function PerformanceDisclosure({
  trigger,
  title,
  method,
  children,
}: Readonly<{
  trigger: string
  title: string
  method: string
  children: ReactNode
}>) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" wrap>
          {trigger}
          <ChevronDown aria-hidden="true" className={open ? 'rotate-180' : undefined} />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pt-3">
        <div>
          <SectionTitle level={3}>{title}</SectionTitle>
          <p className="text-sm text-muted-foreground">{method}</p>
        </div>
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}

export function ResponseTargetSettingsCard({
  settings,
  updatePolicy,
  privateFeedbackSummary,
  googleReviewSummary,
}: Readonly<{
  settings: ResponseTargetPolicySettings
  updatePolicy: UpdatePolicyAction
  privateFeedbackSummary: ReactNode
  googleReviewSummary: ReactNode
}>) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Response targets</CardTitle>
        <CardDescription>
          Working targets help managers prioritize follow-up. They measure timing but do
          not close or escalate an Inbox item automatically.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <TargetPolicyForm
          key={`google:${settings.organization.googleReviewResponse.policyVersion ?? 'default'}`}
          label="Google review response"
          description="The time from a new, changed or reopened review to your answer on Google. Reviews that were already there when you connected Google count only after they change or are opened again."
          policy={settings.organization.googleReviewResponse}
          updatePolicy={updatePolicy}
          offersLowRating
        />
        <PerformanceDisclosure
          trigger="Show Google review performance"
          title="Google review response performance"
          method={`Currently open leaves out reviews that were already there when you connected Google, unless they changed or were opened again. An answer counts at its time on Google. Answers from before ${GOOGLE_TIME_CUTOVER_DATE} count at the time RepKey saw them. A review that is opened again counts again.`}
        >
          {googleReviewSummary}
        </PerformanceDisclosure>
        <TargetPolicyForm
          key={`feedback:${settings.organization.privateFeedbackHandling.policyVersion ?? 'default'}`}
          label="Private feedback handling"
          description="Applies to new feedback handling cycles unless a Property override is enabled."
          policy={settings.organization.privateFeedbackHandling}
          updatePolicy={updatePolicy}
        />
        <PerformanceDisclosure
          trigger="Show private feedback performance"
          title="Private feedback performance"
          method="Only feedback with a saved target is counted. Feedback that is opened again counts again."
        >
          {privateFeedbackSummary}
        </PerformanceDisclosure>
      </CardContent>
    </Card>
  )
}
