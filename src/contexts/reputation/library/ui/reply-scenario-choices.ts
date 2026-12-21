import {
  scenarioOptions,
  type ScenarioField,
  type ScenarioScope,
  type ScenarioSettings,
  type ScenarioState,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import type { ResolvedScenarioVoice } from '#/shared/reply-library/scenario-voice'
import { setField, type ScenarioDraft } from './reply-scenario-model'

const CONTROL_VALUE: Record<ScenarioField, (voice: ResolvedScenarioVoice) => string> = {
  mode: (voice) => voice.mode,
  register: (voice) => voice.style.register,
  detail: (voice) => voice.style.detail,
  opening: (voice) => voice.style.opening,
  order: (voice) => voice.style.order ?? '',
  length: ({ style }) => `${style.length.min}-${style.length.max}`,
  variety: (voice) => (voice.style.variety ? 'on' : 'off'),
  useFirstName: (voice) => (voice.useFirstName ? 'on' : 'off'),
  namePlacement: (voice) => voice.namePlacement,
  emojiMode: (voice) => voice.emojiMode,
  greeting: (voice) => voice.greeting ?? 'omit',
  closing: (voice) => voice.closing ?? 'omit',
  contact: (voice) => voice.contactId ?? (voice.contact === null ? 'omit' : ''),
  signature: (voice) => voice.signerId ?? (voice.signer === null ? 'omit' : ''),
}

/** The value a field's control shows: what the situation gives now. */
export function controlValue(field: ScenarioField, voice: ResolvedScenarioVoice): string {
  return CONTROL_VALUE[field](voice)
}

function pick<T extends string>(list: readonly T[], value: string): T | undefined {
  return list.find((item) => item === value)
}

const GREETINGS = ['hi', 'hello', 'dear'] as const
const CLOSINGS = ['neutral', 'return'] as const
const PLACEMENTS = ['greeting', 'in_sentence'] as const
const EMOJI = ['positive', 'off'] as const

export type ChoiceInput = Readonly<{
  draft: ScenarioDraft
  state: ScenarioState
  scope: ScenarioScope
  field: Exclude<ScenarioField, 'mode' | 'length'>
  value: string
  /** The details as they would be with the directory's changes, new entries included. */
  details: readonly VoiceDetail[]
}>

function part<T extends string>(list: readonly T[], value: string) {
  if (value === 'omit') return { action: 'omit' as const }
  const found = pick(list, value)
  return found === undefined ? undefined : { action: 'use' as const, value: found }
}

/**
 * Stage the admin's choice from a control. A value the situation does not offer leaves
 * the draft as it was. Modes and lengths have their own actions.
 */
export function chooseValue({
  draft,
  state,
  scope,
  field,
  value,
  details,
}: ChoiceInput): ScenarioDraft {
  const options = scenarioOptions(scope.scenario)
  const stage = <F extends ScenarioField>(
    key: F,
    next: NonNullable<ScenarioSettings[F]> | undefined,
  ) => (next === undefined ? draft : setField(draft, state, scope, key, next))
  switch (field) {
    case 'register':
      return stage('register', pick(options.registers, value))
    case 'detail':
      return stage('detail', pick(options.details, value))
    case 'opening':
      return stage('opening', pick(options.openings, value))
    case 'order':
      return stage('order', pick(options.orders, value))
    case 'variety':
    case 'useFirstName':
      return value === 'on' || value === 'off' ? stage(field, value === 'on') : draft
    case 'namePlacement':
      return stage('namePlacement', pick(PLACEMENTS, value))
    case 'emojiMode':
      return stage('emojiMode', pick(EMOJI, value))
    case 'greeting':
      return stage('greeting', part(GREETINGS, value))
    case 'closing':
      return stage(
        'closing',
        part(scope.scenario === 'praise' ? CLOSINGS : (['neutral'] as const), value),
      )
    case 'contact':
    case 'signature': {
      const kind = field === 'contact' ? 'contact' : 'signer'
      const ids = details.filter((item) => item.kind === kind).map((item) => item.id)
      return stage(field, part(ids, value))
    }
  }
}

/** A length the situation allows, or the reason it does not. */
export function lengthProblem(
  scope: ScenarioScope,
  min: number,
  max: number,
): string | null {
  const bounds = scenarioOptions(scope.scenario).length
  if (!Number.isInteger(min) || !Number.isInteger(max))
    return 'Enter whole numbers of words.'
  if (min > max) return 'The shortest length cannot be longer than the longest.'
  if (min < bounds.min || max > bounds.max)
    return `Choose between ${bounds.min} and ${bounds.max} words.`
  return null
}

export function chooseLength(
  input: Omit<ChoiceInput, 'field' | 'value' | 'details'> & { min: number; max: number },
): ScenarioDraft {
  const { draft, state, scope, min, max } = input
  if (lengthProblem(scope, min, max) !== null) return draft
  return setField(draft, state, scope, 'length', { min, max })
}
