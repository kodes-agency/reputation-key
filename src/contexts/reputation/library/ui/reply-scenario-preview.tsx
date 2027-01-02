import { useEffect, useId, useRef } from 'react'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { SectionTitle } from '#/components/ui/section-title'
import type { ScenarioMode } from '#/shared/reply-library/scenario-settings'
import {
  RATING_REVIEW_NOTE,
  type ManualExample,
} from '#/shared/reply-library/scenario-examples'
import {
  choiceWord,
  FIELD_LABEL,
  MODE_DESCRIPTION,
  MODE_LABEL,
} from './reply-scenario-fields'
import type { compareManualExamples } from './reply-voice-examples'

export type ManualComparison = ReturnType<typeof compareManualExamples>
export type ManualTrial = ManualComparison['trials'][number]

function ExampleText({ example }: Readonly<{ example: ManualExample }>) {
  if (example.reply === null)
    return <p className="text-sm text-muted-foreground">{example.message}</p>
  return (
    <>
      <p className="text-sm whitespace-pre-line">{example.reply}</p>
      {example.previewOnly ? (
        <p className="text-sm text-muted-foreground">{RATING_REVIEW_NOTE}</p>
      ) : null}
      {example.exact ? null : (
        <p className="text-sm text-muted-foreground">
          {example.message ?? 'No reviewed example at this length.'}
        </p>
      )}
    </>
  )
}

function ModeChoice({
  answerPrefix,
  entry,
  chosen,
  inherited,
  disabled,
  onChoose,
}: Readonly<{
  answerPrefix: string
  entry: ManualComparison['modes'][number]
  chosen: boolean
  inherited: boolean
  disabled: boolean
  onChoose: (mode: ScenarioMode) => void
}>) {
  const label = MODE_LABEL[entry.mode]
  const described = entry.example ? `${answerPrefix}-${entry.example.id}` : undefined
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{label}</span>
        {chosen ? (
          <Badge variant="positive">Chosen</Badge>
        ) : inherited ? (
          <Badge variant="neutral">Default</Badge>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">{MODE_DESCRIPTION[entry.mode]}</p>
      {entry.error ? <p className="text-sm text-negative">{entry.error}</p> : null}
      {entry.differences.length > 0 ? (
        <ul className="list-disc pl-5 text-sm">
          {entry.differences.map((difference) => (
            <li key={difference}>{difference}</li>
          ))}
        </ul>
      ) : null}
      <Button
        wrap
        type="button"
        variant={chosen ? 'secondary' : 'outline'}
        disabled={disabled || chosen || entry.error !== null}
        aria-pressed={chosen}
        className="mt-auto"
        aria-describedby={described}
        onClick={() => onChoose(entry.mode)}
      >
        {chosen ? `${label} chosen` : `Choose ${label}`}
      </Button>
    </li>
  )
}

function TrialPanel({
  trial,
  disabled,
  onUse,
  onClose,
}: Readonly<{
  trial: ManualTrial
  disabled: boolean
  onUse: () => void
  onClose: () => void
}>) {
  return (
    <section
      aria-label="Illustration only"
      aria-live="polite"
      className="flex flex-col gap-2 rounded-md border p-3"
    >
      <p className="text-sm font-medium">Illustration only • {choiceWord(trial.to)}</p>
      <p className="text-sm text-muted-foreground">
        {MODE_LABEL[trial.mode]} with {FIELD_LABEL[trial.field].toLowerCase()} changed
        from {choiceWord(trial.from)} to {choiceWord(trial.to)}. Nothing is selected yet.
      </p>
      <ExampleText example={trial.example} />
      <div className="flex flex-wrap gap-2">
        <Button wrap type="button" disabled={disabled} onClick={onUse}>
          Use for this situation
        </Button>
        <Button wrap type="button" variant="ghost" onClick={onClose}>
          Close illustration
        </Button>
      </div>
    </section>
  )
}

/**
 * The three starting points side by side, with each different example shown once.
 * Every example is a written illustration of the settings, not a live draft.
 */
export function ScenarioModeComparison({
  comparison,
  chosen,
  inheritedMode,
  trial,
  disabled,
  onChoose,
  onTry,
  onUseTrial,
  onCloseTrial,
}: Readonly<{
  comparison: ManualComparison
  chosen: ScenarioMode | null
  inheritedMode: ScenarioMode
  trial: ManualTrial | null
  disabled: boolean
  onChoose: (mode: ScenarioMode) => void
  onTry: (trial: ManualTrial) => void
  onUseTrial: () => void
  onCloseTrial: () => void
}>) {
  const id = useId()
  const guest = comparison.answers[0]?.example.guest ?? null
  const opener = useRef<HTMLButtonElement | null>(null)
  // Closing an illustration returns focus to the control that opened it.
  useEffect(() => {
    if (trial !== null || opener.current === null) return
    opener.current.focus()
    opener.current = null
  }, [trial])
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <SectionTitle level={3} id={id}>
        Starting point
      </SectionTitle>
      <p className="text-sm text-muted-foreground">
        These examples show how your choices sound. The wording is for illustration only.
        No past replies were analyzed.
      </p>
      <ul className="grid gap-3 md:grid-cols-3">
        {comparison.modes.map((entry) => (
          <ModeChoice
            key={entry.mode}
            answerPrefix={id}
            entry={entry}
            chosen={chosen === entry.mode}
            inherited={chosen === null && inheritedMode === entry.mode}
            disabled={disabled}
            onChoose={onChoose}
          />
        ))}
      </ul>
      {guest ? (
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">Example customer review</span>
          <blockquote className="border-l-2 pl-3 text-sm">{guest}</blockquote>
        </div>
      ) : null}
      <ul className="flex flex-col gap-3">
        {comparison.answers.map((answer) => (
          <li
            key={answer.example.id}
            id={`${id}-${answer.example.id}`}
            className="flex flex-col gap-2 rounded-md border p-3"
          >
            <p className="text-sm font-medium">
              {answer.modes.map((mode) => MODE_LABEL[mode]).join(' · ')}
            </p>
            {answer.modes.length > 1 ? (
              <p className="text-sm text-muted-foreground">
                These choices give the same example here.
              </p>
            ) : null}
            <ExampleText example={answer.example} />
          </li>
        ))}
      </ul>
      <TrialOffers
        comparison={comparison}
        disabled={disabled || trial !== null}
        onTry={(next, button) => {
          opener.current = button
          onTry(next)
        }}
      />
      {trial ? (
        <TrialPanel
          trial={trial}
          disabled={disabled}
          onUse={onUseTrial}
          onClose={onCloseTrial}
        />
      ) : null}
    </section>
  )
}

function TrialOffers({
  comparison,
  disabled,
  onTry,
}: Readonly<{
  comparison: ManualComparison
  disabled: boolean
  onTry: (trial: ManualTrial, button: HTMLButtonElement) => void
}>) {
  const shared = comparison.answers.some((answer) => answer.modes.length > 1)
  if (!shared) return null
  if (comparison.trials.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        The reviewed examples show no contrast for this situation. You can still change
        any setting yourself.
      </p>
    )
  return (
    <div className="grid gap-2 md:grid-cols-3">
      {comparison.trials.map((trial) => (
        <Button
          wrap
          key={`${trial.mode}-${trial.field}-${trial.to}`}
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={(event) => onTry(trial, event.currentTarget)}
        >
          Try {MODE_LABEL[trial.mode]} · {choiceWord(trial.to)}
        </Button>
      ))}
    </div>
  )
}
