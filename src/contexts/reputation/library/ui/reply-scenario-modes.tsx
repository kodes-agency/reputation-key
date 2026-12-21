import { useState } from 'react'
import { Button } from '#/components/ui/button'
import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import type { BuiltinReplyVoiceLanguageGroup } from '#/shared/reply-library/reply-voice-language-groups'
import { SCENARIO_EXAMPLES_VERSION } from '#/shared/reply-library/scenario-examples'
import type { ScenarioMode } from '#/shared/reply-library/scenario-settings'
import type { ResolvedScenarioVoice } from '#/shared/reply-library/scenario-voice'
import type { useScenarioEditor } from './reply-scenario-editor-state'
import { choiceWord, FIELD_LABEL, MODE_LABEL } from './reply-scenario-fields'
import {
  chosenMode,
  clearMode,
  explicitSettings,
  prospectiveState,
  selectMode,
  toChanges,
} from './reply-scenario-model'
import { ScenarioModeComparison, type ManualTrial } from './reply-scenario-preview'
import { resolveScope, scopeInput } from './reply-scenario-resolve'
import { stageTrial, trialBasis, type ScenarioTrial } from './reply-scenario-trial'
import { compareManualExamples } from './reply-voice-examples'

type Editor = ReturnType<typeof useScenarioEditor>
type Open = Readonly<{ trial: ScenarioTrial; shown: ManualTrial }>

/** The three starting points for the selected situation, with optional one-field trials. */
export function ScenarioModes({
  editor,
  library,
  propertyName,
  group,
  current,
}: Readonly<{
  editor: Editor
  library: ReplyLibraryDto
  propertyName: string
  group: BuiltinReplyVoiceLanguageGroup
  current: ResolvedScenarioVoice
}>) {
  const { latest, draft, scope, prospect, session } = editor
  const [second, setSecond] = useState(false)
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState('')
  const shown = prospect.status === 'ready' ? prospect.state : latest
  const base = scopeInput({ state: shown, voice: library.voice, scope, group })
  const comparison = compareManualExamples({
    base,
    propertyName,
    scope,
    explicit: explicitSettings(latest, draft, scope),
    second,
  })
  const basis = trialBasis(
    latest,
    draft,
    scope,
    library.voiceVersion,
    SCENARIO_EXAMPLES_VERSION,
  )
  const live = open !== null && open.trial.basis === basis ? open : null
  const disabled = session.step === 'previewing'

  // A mode's changes are prepared from the situation as it stands without an earlier mode choice.
  const choose = (mode: ScenarioMode) => {
    const without = clearMode(draft, scope)
    const before = prospectiveState(latest, toChanges(latest, without))
    const resolved =
      before.status === 'ready'
        ? resolveScope({ state: before.state, voice: library.voice, scope, group })
        : current
    const start = resolved.status === 'ready' ? resolved : current
    editor.edit((now) => selectMode(now, latest, scope, mode, start))
    setSaid(`${MODE_LABEL[mode]} chosen. Its proposed changes are marked below.`)
  }

  const tryOne = (trial: ManualTrial) => {
    setOpen({ shown: trial, trial: { ...trial, scope, basis } })
    setSaid(
      `Showing ${FIELD_LABEL[trial.field].toLowerCase()} ${choiceWord(trial.to)}. Nothing is selected.`,
    )
  }

  const keepTrial = () => {
    if (live === null) return
    const result = stageTrial(draft, latest, live.trial, basis)
    switch (result.status) {
      case 'staged':
        editor.edit((now) => {
          const again = stageTrial(now, latest, live.trial, basis)
          return again.status === 'staged' ? again.draft : now
        })
        setOpen(null)
        setSaid(
          `${FIELD_LABEL[live.trial.field]} set to ${choiceWord(live.trial.to)} for this situation. Review changes to save it.`,
        )
        return
      case 'needs_mode':
        setSaid(
          `Choose ${MODE_LABEL[result.mode]} first. Its own proposed changes appear before this one is added.`,
        )
        return
      default:
        setOpen(null)
        setSaid(result.message)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ScenarioModeComparison
        comparison={comparison}
        chosen={chosenMode(latest, draft, scope)}
        inheritedMode={current.mode}
        trial={live?.shown ?? null}
        disabled={disabled}
        onChoose={choose}
        onTry={tryOne}
        onUseTrial={keepTrial}
        onCloseTrial={() => {
          setOpen(null)
          setSaid('Illustration closed. Nothing changed.')
        }}
      />
      <Button
        type="button"
        variant="outline"
        aria-pressed={second}
        wrap
        disabled={disabled}
        onClick={() => {
          setOpen(null)
          setSaid('')
          setSecond((value) => !value)
        }}
      >
        {second ? 'Show the first example review' : 'Try a second example review'}
      </Button>
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {said}
      </p>
    </div>
  )
}
