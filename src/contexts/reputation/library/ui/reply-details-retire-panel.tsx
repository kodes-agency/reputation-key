// Removing a detail asks first. While it is still chosen anywhere the admin picks
// what takes its place there, another detail of the same type or nothing at all.
import { FormSelectField } from '#/components/forms/form-select-field'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import type { VoiceDetail } from '#/shared/reply-library/scenario-settings'
import { KIND_NOUN, count } from './reply-details-words'

export const LEAVE_OUT = 'omit'

type Props = Readonly<{
  id: string
  detail: VoiceDetail
  /** True for an entry that was never saved. */
  isNew: boolean
  places: number
  choices: readonly VoiceDetail[]
  choice: string
  message: string | null
  disabled: boolean
  onChoice: (choice: string) => void
  onConfirm: () => void
  onKeep: () => void
}>

export function ReplyDetailsRetirePanel({
  id,
  detail,
  isNew,
  places,
  choices,
  choice,
  message,
  disabled,
  onChoice,
  onConfirm,
  onKeep,
}: Props) {
  const noun = KIND_NOUN[detail.kind]
  const action = isNew ? 'Discard' : 'Remove'
  const options = [
    ...choices.map((entry) => ({ value: entry.id, label: `Use ${entry.label}` })),
    { value: LEAVE_OUT, label: `Leave the ${noun} out` },
  ]
  return (
    <section
      aria-labelledby={`${id}-retire-title`}
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <p id={`${id}-retire-title`} className="text-sm font-medium">
        {action} {detail.label}?
      </p>
      {places === 0 ? (
        <p className="text-sm text-muted-foreground">No reply chooses it now.</p>
      ) : (
        <FormSelectField
          id={`${id}-retire-choice`}
          label={`Instead, in ${count(places, 'setting', 'settings')} that ${places === 1 ? 'chooses' : 'choose'} it`}
          description={
            choices.length === 0
              ? `No other ${noun} has a version for every language these settings use.`
              : `Every reply situation that inherits from these settings follows this choice.`
          }
          placeholder="Choose what replies use"
          value={choice}
          options={options}
          disabled={disabled}
          onValueChange={onChoice}
        />
      )}
      {message ? (
        <Alert variant="destructive">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={disabled} onClick={onKeep}>
          Keep {noun}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={disabled}
          onClick={onConfirm}
        >
          {action} {noun}
        </Button>
      </div>
    </section>
  )
}
