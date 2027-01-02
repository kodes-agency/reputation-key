import { useEffect, useId, useState } from 'react'
import { FormFieldFrame } from '#/components/forms/form-field-frame'
import { FormNumberField } from '#/components/forms/form-number-field'
import { InheritedSetting } from '#/components/forms/inherited-setting'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { SegmentedControl } from '#/components/ui/segmented-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { chosenLabel } from '#/components/ui/select-chosen-label'
import type {
  ScenarioScope,
  ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import type { ResolvedScenarioVoice } from '#/shared/reply-library/scenario-voice'
import { controlValue, lengthProblem } from './reply-scenario-choices'
import {
  detailChoices,
  fieldChoices,
  type FieldChoice,
  type FieldView,
} from './reply-scenario-fields'

export type FieldActions = Readonly<{
  choose: (field: FieldView['field'], value: string) => void
  blockLength: (blocked: boolean) => void
  chooseLength: (min: number, max: number) => void
  /** Follow the inherited value: removes a saved override or drops an unsaved edit. */
  inherit: (field: FieldView['field']) => void
  /** Undo the unsaved edit only, keeping whatever is saved. */
  undo: (field: FieldView['field']) => void
}>

const PENDING_WORDS: Readonly<Record<NonNullable<FieldView['pending']>, string>> = {
  changed: 'Your change',
  reset: 'Will follow the inherited value',
  proposed: 'Proposed by the starting point',
}

const ON_OFF: readonly FieldChoice[] = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
]

function choicesFor(
  view: FieldView,
  scope: ScenarioScope,
  prospective: ScenarioState,
): readonly FieldChoice[] {
  if (view.field === 'variety' || view.field === 'useFirstName') return ON_OFF
  if (view.field === 'contact' || view.field === 'signature') {
    const kind = view.field === 'contact' ? 'contact' : 'signer'
    return [
      ...detailChoices(prospective, kind, scope),
      { value: 'omit', label: 'Leave out' },
    ]
  }
  return fieldChoices(view.field, scope)
}

function ChoiceControl({
  id,
  label,
  value,
  choices,
  disabled,
  onChange,
}: Readonly<{
  id: string
  label: string
  value: string
  choices: readonly FieldChoice[]
  disabled: boolean
  onChange: (value: string) => void
}>) {
  if (choices.length <= 4 && choices.every((choice) => choice.label.length <= 16)) {
    return (
      <SegmentedControl
        aria-label={label}
        value={value}
        options={choices}
        disabled={disabled}
        onValueChange={onChange}
      />
    )
  }
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label}>
        <SelectValue placeholder="Choose">{chosenLabel(choices, value)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function LengthControl({
  blockLength,
  id,
  scope,
  voice,
  disabled,
  onChange,
}: Readonly<{
  id: string
  scope: ScenarioScope
  voice: ResolvedScenarioVoice
  disabled: boolean
  blockLength: FieldActions['blockLength']
  onChange: (min: number, max: number) => void
}>) {
  const [range, setRange] = useState(voice.style.length)
  const problem = lengthProblem(scope, range.min, range.max)
  useEffect(() => {
    blockLength(problem !== null)
    return () => blockLength(false)
  }, [problem, blockLength])
  const field = (key: 'min' | 'max') => ({
    state: {
      value: range[key],
      meta: { errors: key === 'max' && problem ? [{ message: problem }] : [] },
    },
    handleBlur: () => {
      if (
        problem === null &&
        (voice.style.length.min !== range.min || voice.style.length.max !== range.max)
      )
        onChange(range.min, range.max)
    },
    handleChange: (value: number) =>
      setRange((current) => ({ ...current, [key]: value })),
  })
  return (
    <div className="grid grid-cols-2 gap-3">
      <FormNumberField
        id={`${id}-min`}
        label="Shortest"
        min={1}
        field={field('min')}
        disabled={disabled}
      />
      <FormNumberField
        id={`${id}-max`}
        label="Longest"
        min={1}
        field={field('max')}
        disabled={disabled}
      />
    </div>
  )
}

/** One field: where its value comes from, the control, and the way back to inherited. */
export function ScenarioFieldRow({
  view,
  scope,
  voice,
  prospective,
  disabled,
  actions,
}: Readonly<{
  view: FieldView
  scope: ScenarioScope
  voice: ResolvedScenarioVoice
  prospective: ScenarioState
  disabled: boolean
  actions: FieldActions
}>) {
  const id = useId()
  const overridden =
    view.pending === 'reset' ? false : view.direct || view.pending !== null
  // Following an empty default and deliberately leaving a part out must
  // remain different choices, even before a property has added any details.
  const part = ['greeting', 'signature', 'contact', 'closing'].includes(view.field)
  const offered = choicesFor(view, scope, prospective)
  const choices = part ? [{ value: 'inherit', label: 'Inherit' }, ...offered] : offered
  return (
    <div data-slot="scenario-field" className="flex min-w-0 flex-col gap-2">
      <FormFieldFrame id={id} label={view.label} invalid={false}>
        {view.field === 'length' ? (
          <LengthControl
            key={controlValue('length', voice)}
            id={id}
            scope={scope}
            voice={voice}
            disabled={disabled}
            blockLength={actions.blockLength}
            onChange={actions.chooseLength}
          />
        ) : choices.length > 1 ? (
          <ChoiceControl
            id={id}
            label={view.label}
            value={part && !overridden ? 'inherit' : controlValue(view.field, voice)}
            choices={choices}
            disabled={disabled}
            onChange={(value) =>
              value === 'inherit'
                ? actions.inherit(view.field)
                : actions.choose(view.field, value)
            }
          />
        ) : (
          <p id={id} className="text-sm">
            {view.value}
          </p>
        )}
      </FormFieldFrame>
      {part && offered.length === 1 ? (
        <p className="text-sm text-muted-foreground">
          To use a different {view.label.toLowerCase()}, confirm one below for the
          selected languages.
        </p>
      ) : null}
      {view.pending ? (
        <Badge variant="neutral" wrap>
          {PENDING_WORDS[view.pending]}
        </Badge>
      ) : null}
      <InheritedSetting
        commit="deferred"
        source={overridden ? view.inheritedSource : view.source}
        value={overridden ? view.inherited : view.value}
        overridden={overridden}
        disabled={disabled}
        inheritAccessibleName={`Use the inherited ${view.label.toLowerCase()}`}
        onInherit={() => actions.inherit(view.field)}
      >
        {view.pending === 'changed' || view.pending === 'reset' ? (
          <UndoButton
            label={view.label}
            disabled={disabled}
            onUndo={() => actions.undo(view.field)}
          />
        ) : null}
      </InheritedSetting>
    </div>
  )
}

function UndoButton({
  label,
  disabled,
  onUndo,
}: Readonly<{ label: string; disabled: boolean; onUndo: () => void }>) {
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      aria-label={`Undo the change to ${label.toLowerCase()}`}
      onClick={onUndo}
    >
      Undo
    </Button>
  )
}
