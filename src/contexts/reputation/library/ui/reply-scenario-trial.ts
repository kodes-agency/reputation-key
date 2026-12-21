import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import {
  incompatibleOrder,
  scenarioOptions,
  scopeKey,
  type ScenarioMode,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import {
  chosenMode,
  explicitSettings,
  scopeDraft,
  setField,
  type ScenarioDraft,
  type Versions,
} from './reply-scenario-model'
import { savedRow } from './reply-scenario-situations'
import type { TrialField } from './reply-voice-examples'

/** One field tried beside a shared answer. Trying it selects and saves nothing. */
export type ScenarioTrial = Readonly<{
  scope: ScenarioScope
  mode: ScenarioMode
  field: TrialField
  from: string
  to: string
  basis: string
}>

export type TrialUse =
  | Readonly<{ status: 'staged'; draft: ScenarioDraft }>
  | Readonly<{ status: 'needs_mode'; mode: ScenarioMode }>
  | Readonly<{ status: 'stale' | 'invalid'; message: string }>

/**
 * What a trial was built on: the versions, the saved row, the admin's explicit edits,
 * details and splits. A staged mode is left out, so choosing the trial's mode keeps it.
 */
export function trialBasis(
  state: ScenarioState,
  draft: ScenarioDraft,
  scope: ScenarioScope,
  versions: Versions,
  examplesVersion: string,
): string {
  return canonicalizeRfc8785({
    versions,
    examplesVersion,
    scope: scopeKey(scope),
    saved: savedRow(state, scope)?.settings ?? null,
    explicit: explicitSettings(state, draft, scope),
    reset: scopeDraft(draft, scope).reset,
    details: draft.details,
    splitLow: draft.splitLow ?? state.splitLow,
    splitHigh: draft.splitHigh ?? state.splitHigh,
  })
}

function pick<T extends string>(list: readonly T[], value: string): T | undefined {
  return list.find((item) => item === value)
}

const UNAVAILABLE: TrialUse = {
  status: 'invalid',
  message: 'This choice is not available here.',
}

function stageField(
  draft: ScenarioDraft,
  state: ScenarioState,
  trial: ScenarioTrial,
): TrialUse {
  const options = scenarioOptions(trial.scope.scenario)
  const at = (next: ScenarioDraft): TrialUse => ({ status: 'staged', draft: next })
  if (trial.field === 'register') {
    const register = pick(options.registers, trial.to)
    return register
      ? at(setField(draft, state, trial.scope, 'register', register))
      : UNAVAILABLE
  }
  if (trial.field === 'detail') {
    const detail = pick(options.details, trial.to)
    return detail
      ? at(setField(draft, state, trial.scope, 'detail', detail))
      : UNAVAILABLE
  }
  const opening = pick(options.openings, trial.to)
  if (!opening) return UNAVAILABLE
  const order = explicitSettings(state, draft, trial.scope).order ?? null
  if (incompatibleOrder(opening, order))
    return { status: 'invalid', message: 'This opening does not fit the chosen order.' }
  return at(setField(draft, state, trial.scope, 'opening', opening))
}

/**
 * Keep a tried field for this situation. The trial's mode must already be the chosen
 * one. The admin selects it first and sees its own proposed changes. Only the displayed
 * field is staged, on top of that mode.
 */
export function stageTrial(
  draft: ScenarioDraft,
  state: ScenarioState,
  trial: ScenarioTrial,
  basis: string,
): TrialUse {
  if (trial.basis !== basis)
    return {
      status: 'stale',
      message: 'The choices changed after this example was tried. Try it again.',
    }
  if (chosenMode(state, draft, trial.scope) !== trial.mode)
    return { status: 'needs_mode', mode: trial.mode }
  return stageField(draft, state, trial)
}
