import { useId, useState } from 'react'
import { FormFieldFrame } from '#/components/forms/form-field-frame'
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '#/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import type { EffectiveScenarioChoice } from '../scenario-voice.contracts'
import { scopeKey } from '#/shared/reply-library/scenario-settings'
import { choiceWord, MODE_LABEL } from './reply-scenario-fields'
import {
  LANGUAGE_LABEL,
  SITUATION_LABEL,
  TOPIC_LABEL,
  sampleRating,
} from './reply-scenario-situations'

type Choice = EffectiveScenarioChoice

function key(choice: Choice) {
  return `${scopeKey(choice.scope)}/${choice.rating}`
}

/** Narrow by one dimension at a time. A split star or subject may exist in only one language. */
function Filter({
  label,
  current,
  choices,
  valueOf,
  onChoose,
}: Readonly<{
  label: string
  current: Choice
  choices: readonly Choice[]
  valueOf: (choice: Choice) => string
  onChoose: (key: string) => void
}>) {
  const id = useId()
  const labels = [...new Set(choices.map(valueOf))]
  return (
    <FormFieldFrame id={id} label={label} invalid={false}>
      <Select
        disabled={labels.length === 1}
        value={valueOf(current)}
        onValueChange={(label) => {
          const matches = choices.filter((choice) => valueOf(choice) === label)
          const next =
            matches.find(
              (choice) =>
                choice.scope.language === current.scope.language &&
                choice.scope.topic === current.scope.topic &&
                choice.rating === current.rating,
            ) ??
            matches.find(
              (choice) =>
                choice.scope.language === current.scope.language &&
                choice.rating === sampleRating(choice.scope.scenario),
            ) ??
            matches[0]
          if (next) onChoose(key(next))
        }}
      >
        <SelectTrigger variant="property" id={id}>
          <SelectValue>{valueOf(current)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {labels.map((label) => (
            <SelectItem key={label} value={label}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormFieldFrame>
  )
}

/** Only server-resolved choices are shown. Never expose the editor or directory to a manager. */
export function ReplyScenarioSummary({
  choices,
}: Readonly<{ choices: readonly Choice[] }>) {
  const [picked, setPicked] = useState<string | null>(null)
  const current =
    choices.find((choice) => key(choice) === picked) ??
    choices.find(({ scope, rating }) => scope.scenario === 'praise' && rating === 5) ??
    choices[0]
  if (!current) return null
  const { scope, mode, style, parts, namePlacement } = current
  const situation = choices.filter(({ scope: item }) => item.scenario === scope.scenario)
  const language = situation.filter(({ scope: item }) => item.language === scope.language)
  const topic = language.filter(({ scope: item }) => item.topic === scope.topic)
  const filter = { current, onChoose: setPicked }
  const fields = [
    ['Starting point', MODE_LABEL[mode]],
    ['Tone', choiceWord(style.register)],
    ['Detail', choiceWord(style.detail)],
    ['Opening', choiceWord(style.opening) + (style.variety ? ' · vary the wording' : '')],
    ...(style.order ? [['Order', choiceWord(style.order)]] : []),
    ['Body length', `${style.length.min}–${style.length.max} words`],
    [
      'Customer’s first name',
      namePlacement ? choiceWord(namePlacement) + ' when available' : null,
    ],
    ['Greeting', parts.greeting],
    ['Contact', parts.contact],
    ['Closing line', parts.closing],
    ['Signature', parts.signature],
    ['Emoji', parts.emoji],
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Replies by situation</CardTitle>
        <CardDescription>
          See this property’s choices for each situation. You can edit an individual reply
          in Inbox. An account admin can change these settings.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <Filter
            {...filter}
            label="Situation"
            choices={choices}
            valueOf={({ scope }) => SITUATION_LABEL[scope.scenario]}
          />
          <Filter
            {...filter}
            label="Language"
            choices={situation}
            valueOf={({ scope }) => LANGUAGE_LABEL[scope.language]}
          />
          {language.some(({ scope }) => scope.topic !== 'base') ? (
            <Filter
              {...filter}
              label="Subject"
              choices={language}
              valueOf={({ scope }) => TOPIC_LABEL[scope.topic]}
            />
          ) : null}
          <Filter
            {...filter}
            label="Rating"
            choices={topic}
            valueOf={({ rating }) => (rating === 1 ? '1 star' : rating + ' stars')}
          />
        </div>
        <dl
          aria-live="polite"
          className="grid min-w-0 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3"
        >
          {fields.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="whitespace-pre-line wrap-anywhere">{value ?? 'Left out'}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}
