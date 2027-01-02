// The private rating switch and the threshold for offering an optional note.
// Both save through the editor's autosave.

import { useState, type ReactNode } from 'react'
import { ArrowUpRight, Star } from 'lucide-react'
import { FormErrorBanner } from '#/components/forms/form-error-banner'
import { useForm } from '@tanstack/react-form'
import type { z } from 'zod/v4'
import { updatePortalSettingsInputSchema } from '#/contexts/portal/publication/portal-intents.contracts'
import type { Action } from '#/components/hooks/use-action'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import { RatingThresholdField } from '#/components/forms/rating-threshold-field'
import { useRatingModePreview } from '../../look/ui/portal-look-preview-context'
import { usePortalFormAutosave } from './use-portal-form-autosave'
import type {
  PortalData,
  UpdatePortalVariables,
} from '#/contexts/portal/workspace/ui/shared/types'

const privateNoteFormSchema = updatePortalSettingsInputSchema
  .pick({ privateFeedbackThreshold: true, skipPrivateRating: true })
  .required()
type FormValues = z.infer<typeof privateNoteFormSchema>

type Props = Readonly<{
  section: 'rating' | 'private-note'
  portal: PortalData
  mutation: Action<UpdatePortalVariables>
  disabled?: boolean
  /** Controls that follow the draft rating mode, even before autosave. */
  afterRating?: (skip: boolean) => ReactNode
}>

export function PortalPrivateNoteForm({
  section,
  portal,
  mutation,
  disabled = false,
  afterRating,
}: Props) {
  const previewRating = useRatingModePreview()
  const [error, setError] = useState<unknown>(null)
  const defaults = {
    privateFeedbackThreshold: portal.privateFeedbackThreshold,
    skipPrivateRating: portal.skipPrivateRating,
  } satisfies FormValues
  const autosave = usePortalFormAutosave(section, defaults)

  const form = useForm({
    defaultValues: defaults,
    listeners: autosave.listeners,
    validators: { onSubmit: privateNoteFormSchema },
    onSubmit: async ({ value }) => {
      setError(null)
      try {
        await mutation({
          data: {
            portalId: portal.id,
            ...(section === 'rating'
              ? { skipPrivateRating: value.skipPrivateRating }
              : { privateFeedbackThreshold: value.privateFeedbackThreshold }),
          },
        })
      } catch (failure) {
        setError(failure)
        throw failure
      }
    },
  })

  return (
    <>
      <form
        data-reload-safe
        className="flex flex-col gap-6"
        onSubmit={(event) => event.preventDefault()}
      >
        {section === 'rating' ? (
          <form.Field name="skipPrivateRating">
            {(field) => (
              <SettingSwitchRow
                id="edit-skip-private-rating"
                label="How customers reach Google"
                layout="choices"
                choices={{
                  off: {
                    label: 'Start with a private rating',
                    description: 'Then offer a Google review to every customer.',
                    icon: <Star className="size-4" />,
                  },
                  on: {
                    label: 'Go straight to the Google button',
                    description: 'Customers skip private ratings and notes.',
                    icon: <ArrowUpRight className="size-4" />,
                  },
                }}
                checked={field.state.value}
                onCheckedChange={(skip) => {
                  previewRating(skip)
                  field.handleChange(skip)
                }}
                commit="deferred"
                unsaved={field.state.value !== portal.skipPrivateRating}
                disabled={disabled}
              />
            )}
          </form.Field>
        ) : portal.skipPrivateRating ? null : (
          <form.Field name="privateFeedbackThreshold">
            {(field) => (
              <RatingThresholdField
                id="edit-private-feedback-threshold"
                label="Offer a private note at"
                value={field.state.value}
                onValueChange={field.handleChange}
                onBlur={field.handleBlur}
                invalid={!field.state.meta.isValid}
                errors={field.state.meta.errors}
                disabled={disabled}
                description="Customers who rate this low are offered a private note to the team. Every customer is still offered a Google review."
              />
            )}
          </form.Field>
        )}
        <FormErrorBanner error={error} />
      </form>
      {afterRating ? (
        <form.Subscribe selector={(state) => state.values.skipPrivateRating}>
          {(skip) => <>{afterRating(skip)}</>}
        </form.Subscribe>
      ) : null}
    </>
  )
}
