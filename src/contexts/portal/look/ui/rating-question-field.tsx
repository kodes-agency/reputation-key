import { QUESTION_LABELS as LABELS } from './presentation-summary'
import { useId } from 'react'
import { FormSelectField } from '#/components/forms/form-select-field'
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import {
  PORTAL_RATING_QUESTIONS,
  type PortalPresentation,
} from '#/contexts/portal/application/portal-management-contracts'

type Question = PortalPresentation['ratingQuestion']
// This is an editor hint only. Changing a category never changes a draft,
// published copy, or what options are available.
const SUGGESTIONS = {
  lodging: 'stay',
  food_drink: 'visit',
  beauty_wellness: 'appointment',
} as const satisfies Record<BusinessFamily, Question>

const OPTIONS = PORTAL_RATING_QUESTIONS.map((value) => ({ value, label: LABELS[value] }))

type Props = Readonly<{
  disabled?: boolean
  question: Question | null
  hasLayout: boolean
}> &
  (
    | Readonly<{
        scope: 'portal'
        propertyQuestion: Question
        onChange: (question: Question | null) => void
      }>
    | Readonly<{
        scope: 'property'
        businessFamily?: BusinessFamily | null
        onChange: (question: Question) => void
      }>
  )

export function RatingQuestionField(props: Props) {
  const id = useId()
  const common = { id, label: 'Question on the page', disabled: props.disabled }
  // A question alone opts into the Heritage layout at publication. The editor
  // has the draft choices, not the live snapshot, so describe the result.
  const layoutHint =
    !props.hasLayout && !props.disabled ? (
      <span className="block">
        {props.scope === 'portal'
          ? 'If you choose a question here, customers will see the Heritage layout when you publish.'
          : 'When you publish, portals using this question will use the Heritage layout unless they have their own layout.'}
      </span>
    ) : null
  if (props.scope === 'portal') {
    return (
      <FormSelectField
        {...common}
        value={props.question ?? 'inherit'}
        options={[{ value: 'inherit', label: 'Same as the property' }, ...OPTIONS]}
        onValueChange={(value) => props.onChange(value === 'inherit' ? null : value)}
        description={
          <>
            {props.question === null
              ? LABELS[props.propertyQuestion]
              : 'Changes here apply only to this portal.'}
            {layoutHint}
          </>
        }
      />
    )
  }
  const suggestion = props.businessFamily
    ? SUGGESTIONS[props.businessFamily]
    : 'experience'
  return (
    <FormSelectField
      {...common}
      value={props.question ?? ''}
      options={OPTIONS}
      placeholder={LABELS.experience}
      onValueChange={(value) => {
        if (value) props.onChange(value)
      }}
      description={
        <>
          {props.question === null
            ? `Customers see “${LABELS.experience}” now. Suggested for this property: ${LABELS[suggestion]}`
            : 'Shown above the stars in each customer language.'}
          {layoutHint}
        </>
      }
    />
  )
}
