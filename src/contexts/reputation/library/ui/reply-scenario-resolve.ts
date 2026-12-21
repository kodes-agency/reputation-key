import type { ResolvedReplyVoice } from '#/shared/reply-library/reply-voice'
import type { BuiltinReplyVoiceLanguageGroup } from '#/shared/reply-library/reply-voice-language-groups'
import {
  scopeKey,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import {
  resolveScenarioVoice,
  type ResolvedScenarioVoice,
  type ScenarioInput,
} from '#/shared/reply-library/scenario-voice'
import {
  exampleGroup,
  isSplitChild,
  sampleRating,
  topicOf,
  writtenOf,
} from './reply-scenario-situations'

export type ScopeResolution =
  | ResolvedScenarioVoice
  | { status: 'invalid'; reason: string }

type ResolveInput = Readonly<{
  state: ScenarioState
  voice: ResolvedReplyVoice
  scope: ScenarioScope
  /** The language shown when the scope covers all languages. */
  group: BuiltinReplyVoiceLanguageGroup
}>

// A row that would win over the selected scope only because it is narrower. Editing
// "All languages" shows what that scope gives, not what an English row puts on top.
function narrower(row: ScenarioScope, scope: ScenarioScope): boolean {
  return (
    scope.language === 'all' &&
    row.language !== 'all' &&
    row.scenario === scope.scenario &&
    row.topic === scope.topic
  )
}

function withoutNarrower(state: ScenarioState, scope: ScenarioScope): ScenarioState {
  return { ...state, rows: state.rows.filter((row) => !narrower(row, scope)) }
}

/** The input the shared resolver needs to show one situation. */
export function scopeInput({ state, voice, scope, group }: ResolveInput): ScenarioInput {
  const rating = sampleRating(scope.scenario)
  const groupOnly = !isSplitChild(scope.scenario) && writtenOf(scope) === null
  return {
    state: withoutNarrower(state, scope),
    voice,
    rating,
    scenario: writtenOf(scope),
    topic: topicOf(scope),
    languageTag: exampleGroup(scope, group),
    ...(groupOnly ? { groupOnly: true } : {}),
  }
}

/** What this situation gives, with the same resolver used for drafting and preview. */
export function resolveScope(input: ResolveInput): ScopeResolution {
  return resolveScenarioVoice(scopeInput(input))
}

/** What this situation would follow if it had no row of its own. */
export function resolveInherited(input: ResolveInput): ScopeResolution {
  const key = scopeKey(input.scope)
  const state = {
    ...input.state,
    rows: input.state.rows.filter((row) => scopeKey(row) !== key),
  }
  return resolveScope({ ...input, state })
}
