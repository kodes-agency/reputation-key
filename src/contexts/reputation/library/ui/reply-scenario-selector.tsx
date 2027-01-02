import { useId, type ReactNode } from 'react'
import { SettingSwitchRow } from '#/components/forms/setting-switch-row'
import { descriptionIdOf, FormFieldFrame } from '#/components/forms/form-field-frame'
import { SegmentedControl } from '#/components/ui/segmented-control'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import type { ReplyScenario } from '#/shared/reply/reply-scenario-cases'
import {
  scopeKey,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import { mergeLosses } from './reply-scenario-model'
import {
  LANGUAGE_LABEL,
  LANGUAGE_SHORT,
  SCENARIO_LANGUAGE_OPTIONS,
  SCENARIO_TOPIC_OPTIONS,
  SITUATION_LABEL,
  scopeLabel,
  situationGroups,
  splitSideOf,
  TOPIC_LABEL,
  writtenOf,
  type SplitSide,
} from './reply-scenario-situations'

export type SituationMarks = Readonly<{
  /** Situations with a saved setting of their own. */
  customised: ReadonlySet<ReplyScenario>
  /** Situations with unsaved work. */
  changed: ReadonlySet<ReplyScenario>
}>

/** A situation with its mark, in the list and once chosen. */
function situationWords(scenario: ReplyScenario, marks: SituationMarks): string {
  const name = SITUATION_LABEL[scenario]
  if (marks.changed.has(scenario)) return `${name} · unsaved change`
  return marks.customised.has(scenario) ? `${name} · customized` : name
}

/** Choose one situation, its subject and its language. */
export function ScenarioSelector({
  scope,
  prospective,
  marks,
  exampleLanguage,
  disabled,
  onSelect,
}: Readonly<{
  scope: ScenarioScope
  prospective: ScenarioState
  marks: SituationMarks
  exampleLanguage: ReactNode
  disabled: boolean
  onSelect: (scope: ScenarioScope) => void
}>) {
  const id = useId()
  const written = writtenOf(scope) !== null
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormFieldFrame
        id={`${id}-situation`}
        label="Situation"
        invalid={false}
        description={
          written
            ? null
            : 'Closings for written reviews stay out. A rating alone says nothing about a visit. You can choose a neutral closing here.'
        }
      >
        <Select
          value={scope.scenario}
          disabled={disabled}
          onValueChange={(value) => {
            const scenario = situationGroups(prospective)
              .flatMap((group) => group.situations)
              .find((item) => item === value)
            if (scenario === undefined) return
            const topic =
              writtenOf({ ...scope, scenario }) === null ? 'base' : scope.topic
            onSelect({ ...scope, scenario, topic })
          }}
        >
          <SelectTrigger
            id={`${id}-situation`}
            aria-describedby={written ? undefined : descriptionIdOf(`${id}-situation`)}
          >
            <SelectValue>{situationWords(scope.scenario, marks)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {situationGroups(prospective).map((group) => (
              <SelectGroup key={group.label}>
                <SelectLabel>{group.label}</SelectLabel>
                {group.situations.map((scenario) => (
                  <SelectItem key={scenario} value={scenario}>
                    {situationWords(scenario, marks)}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </FormFieldFrame>
      {written ? (
        <FormFieldFrame
          id={`${id}-topic`}
          label="Subject"
          description="Use a subject for exceptions such as parking."
          invalid={false}
        >
          <Select
            value={scope.topic}
            disabled={disabled}
            onValueChange={(value) => {
              const topic = SCENARIO_TOPIC_OPTIONS.find((item) => item === value)
              if (topic !== undefined) onSelect({ ...scope, topic })
            }}
          >
            <SelectTrigger
              id={`${id}-topic`}
              aria-describedby={descriptionIdOf(`${id}-topic`)}
            >
              <SelectValue>{TOPIC_LABEL[scope.topic]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {SCENARIO_TOPIC_OPTIONS.map((topic) => (
                <SelectItem key={topic} value={topic}>
                  {TOPIC_LABEL[topic]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormFieldFrame>
      ) : null}
      <FormFieldFrame
        id={`${id}-language`}
        label="Apply settings to"
        description="A setting for one language takes priority over All."
        invalid={false}
        className="min-w-0"
      >
        <SegmentedControl
          aria-label="Language"
          aria-describedby={descriptionIdOf(`${id}-language`)}
          value={scope.language}
          disabled={disabled}
          options={SCENARIO_LANGUAGE_OPTIONS.map((language) => ({
            value: language,
            label: LANGUAGE_SHORT[language],
            ...(language === 'all' ? {} : { accessibleLabel: LANGUAGE_LABEL[language] }),
          }))}
          onValueChange={(value) => {
            const language = SCENARIO_LANGUAGE_OPTIONS.find((item) => item === value)
            if (language !== undefined) onSelect({ ...scope, language })
          }}
        />
      </FormFieldFrame>
      {exampleLanguage}
    </div>
  )
}

const SPLIT_WORDS: Readonly<Record<SplitSide, { label: string; on: string }>> = {
  low: {
    label: 'Set 1 and 2 stars separately',
    on: 'Each star starts with the 1–2 star settings and can then differ.',
  },
  high: {
    label: 'Set 4 and 5 stars separately',
    on: 'Each star starts with the 4–5 star settings and can then differ.',
  },
}

/** Split a rating group or join it again, showing what joining removes. */
export function ScenarioSplit({
  scope,
  state,
  split,
  disabled,
  onSplit,
}: Readonly<{
  scope: ScenarioScope
  state: ScenarioState
  split: (side: SplitSide) => boolean
  disabled: boolean
  onSplit: (side: SplitSide, on: boolean) => void
}>) {
  const id = useId()
  const side = splitSideOf(scope.scenario)
  if (side === null) return null
  const words = SPLIT_WORDS[side]
  const on = split(side)
  const losses = on ? [] : mergeLosses(state, side)
  return (
    <div className="flex flex-col gap-2">
      <SettingSwitchRow
        id={id}
        label={words.label}
        description={words.on}
        commit="deferred"
        checked={on}
        unsaved={on !== (side === 'low' ? state.splitLow : state.splitHigh)}
        disabled={disabled}
        onCheckedChange={(value) => onSplit(side, value)}
      />
      {losses.length > 0 ? (
        <div role="status" className="text-sm text-muted-foreground">
          <p>Joining the group again removes these single-star settings:</p>
          <ul className="list-disc pl-5">
            {losses.map((row) => (
              <li key={scopeKey(row)}>
                {scopeLabel(row)}: {Object.keys(row.settings).length} saved choices
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
