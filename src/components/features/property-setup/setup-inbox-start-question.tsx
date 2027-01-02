import {
  QuestionnaireChoice,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireItem,
  QuestionnaireTitle,
} from '#/components/ui/questionnaire'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import {
  DEFAULT_INBOX_HISTORY,
  INBOX_HISTORY_CHOICES,
  INBOX_HISTORY_LABEL,
  type InboxHistoryChoice,
} from '#/contexts/property/profile/inbox-history.contracts'
import { ApplyToAllOverride, ApplyToAllToggle } from './apply-to-all-toggle'
import type { InboxStartAnswer, SetupPropertyFacts } from './setup-plan'

type Props = Readonly<{
  properties: readonly SetupPropertyFacts[]
  answer: InboxStartAnswer | null
  onAnswerChange: (answer: InboxStartAnswer | null) => void
  disabled: boolean
}>

/** One property's own choice, in the list under "Same answer for all". */
function InboxStartOverride({
  property,
  value,
  onValueChange,
  disabled,
}: Readonly<{
  property: SetupPropertyFacts
  value: InboxHistoryChoice
  onValueChange: (value: InboxHistoryChoice) => void
  disabled: boolean
}>) {
  return (
    <ApplyToAllOverride propertyName={property.propertyName}>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => onValueChange(next as InboxHistoryChoice)}
      >
        <SelectTrigger
          aria-label={`Inbox start for ${property.propertyName}`}
          className="w-full"
        >
          <SelectValue>{INBOX_HISTORY_LABEL[value]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {INBOX_HISTORY_CHOICES.map((choice) => (
            <SelectItem key={choice} value={choice}>
              {INBOX_HISTORY_LABEL[choice]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ApplyToAllOverride>
  )
}

/** How far back the Inbox goes: the last 30 days until the merchant says otherwise. */
export function SetupInboxStartQuestion({
  properties,
  answer,
  onAnswerChange,
  disabled,
}: Props) {
  const choose = (patch: Partial<InboxStartAnswer>) =>
    onAnswerChange({
      applyToAll: true,
      history: DEFAULT_INBOX_HISTORY,
      overrides: {},
      ...answer,
      ...patch,
    })

  return (
    <QuestionnaireItem
      name="inbox-start"
      onStatusChange={(status) => {
        if (status === 'skipped') onAnswerChange(null)
      }}
    >
      <QuestionnaireTitle>How far back should your Inbox go?</QuestionnaireTitle>
      <QuestionnaireDescription>
        Older reviews wait in a separate list. You can still reply to them.
      </QuestionnaireDescription>
      <QuestionnaireChoices>
        {INBOX_HISTORY_CHOICES.map((history) => (
          <QuestionnaireChoice
            key={history}
            value={history}
            checked={answer?.history === history}
            disabled={disabled}
            onChange={() => choose({ history })}
          >
            {INBOX_HISTORY_LABEL[history]}
          </QuestionnaireChoice>
        ))}
      </QuestionnaireChoices>
      {answer && properties.length > 1 ? (
        <ApplyToAllToggle
          id="setup-inbox-start-all"
          checked={answer.applyToAll}
          propertyCount={properties.length}
          disabled={disabled}
          onCheckedChange={(applyToAll) => choose({ applyToAll })}
        >
          {properties.map((property) => (
            <InboxStartOverride
              key={property.propertyId}
              property={property}
              value={answer.overrides[property.propertyId] ?? answer.history}
              disabled={disabled}
              onValueChange={(history) =>
                choose({
                  overrides: { ...answer.overrides, [property.propertyId]: history },
                })
              }
            />
          ))}
        </ApplyToAllToggle>
      ) : null}
      <QuestionnaireError />
    </QuestionnaireItem>
  )
}
