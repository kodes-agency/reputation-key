import {
  SCENARIO_TOPICS,
  WRITTEN_SCENARIOS,
  type ReplyScenario,
  type ScenarioTopic,
  type WrittenScenario,
} from '#/shared/reply/reply-scenario-cases'
import {
  isWrittenScenario,
  RATING_GROUPS,
  SCENARIO_LANGUAGES,
  SCENARIO_LANGUAGE_LABEL,
  scopeKey,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import type { BuiltinReplyVoiceLanguageGroup } from '#/shared/reply-library/reply-voice-language-groups'

export type ScenarioLanguage = ScenarioScope['language']
export type SplitSide = 'low' | 'high'

export const SITUATION_LABEL: Readonly<Record<ReplyScenario, string>> = {
  serious: 'Serious concern',
  money: 'Billing dispute',
  complaint: 'Complaint',
  mixed: 'Mixed review',
  praise_with_issue: 'Praise with a small issue',
  praise: 'Praise',
  unclear: 'Unclear review',
  stars_1_2: 'Rating only, 1–2 stars',
  stars_3: 'Rating only, 3 stars',
  stars_4_5: 'Rating only, 4–5 stars',
  star_1: 'Rating only, 1 star',
  star_2: 'Rating only, 2 stars',
  star_4: 'Rating only, 4 stars',
  star_5: 'Rating only, 5 stars',
}

export { SCENARIO_LANGUAGE_LABEL as LANGUAGE_LABEL } from '#/shared/reply-library/scenario-settings'

export const LANGUAGE_SHORT: Readonly<Record<ScenarioLanguage, string>> = {
  all: 'All',
  'en-Latn': 'EN',
  'es-Latn': 'ES',
  'bg-Cyrl': 'BG',
}

export const TOPIC_LABEL: Readonly<Record<ScenarioScope['topic'], string>> = {
  base: 'Any subject',
  parking: 'Parking',
  waiting_time: 'Waiting time',
  room_cleanliness: 'Room cleanliness',
}

const ALL_SITUATIONS: readonly ReplyScenario[] = [
  ...WRITTEN_SCENARIOS,
  ...RATING_GROUPS,
  'star_1',
  'star_2',
  'star_4',
  'star_5',
]

export const SCENARIO_LANGUAGE_OPTIONS: readonly ScenarioLanguage[] = SCENARIO_LANGUAGES
export const SCENARIO_TOPIC_OPTIONS: readonly ScenarioScope['topic'][] = [
  'base',
  ...SCENARIO_TOPICS,
]

export { sampleRating } from '#/shared/reply-library/scenario-settings'

const SPLIT_CHILDREN: Readonly<Record<SplitSide, readonly ReplyScenario[]>> = {
  low: ['star_1', 'star_2'],
  high: ['star_4', 'star_5'],
}

export function splitSideOf(scenario: ReplyScenario): SplitSide | null {
  if (scenario === 'stars_1_2' || scenario === 'star_1' || scenario === 'star_2')
    return 'low'
  if (scenario === 'stars_4_5' || scenario === 'star_4' || scenario === 'star_5')
    return 'high'
  return null
}

export function isSplitChild(scenario: ReplyScenario): boolean {
  return SPLIT_CHILDREN.low.includes(scenario) || SPLIT_CHILDREN.high.includes(scenario)
}

export function splitChildren(side: SplitSide): readonly ReplyScenario[] {
  return SPLIT_CHILDREN[side]
}

export function isSplit(state: ScenarioState, side: SplitSide): boolean {
  return side === 'low' ? state.splitLow : state.splitHigh
}

export type SituationGroup = Readonly<{
  label: string
  situations: readonly ReplyScenario[]
}>

/** The situations an admin can choose, with single stars only inside a split group. */
export function situationGroups(state: ScenarioState): readonly SituationGroup[] {
  const ratings = RATING_GROUPS.flatMap((group): ReplyScenario[] => {
    const side = splitSideOf(group)
    return side !== null && isSplit(state, side)
      ? [group, ...splitChildren(side)]
      : [group]
  })
  return [
    { label: 'Written reviews', situations: WRITTEN_SCENARIOS },
    { label: 'Ratings without text', situations: ratings },
  ]
}

export function scopeLabel(scope: ScenarioScope): string {
  const parts = [SITUATION_LABEL[scope.scenario]]
  if (scope.topic !== 'base') parts.push(TOPIC_LABEL[scope.topic])
  parts.push(SCENARIO_LANGUAGE_LABEL[scope.language])
  return parts.join(' · ')
}

const LAYER_LABEL: Readonly<Record<string, string>> = {
  builtin: 'the built-in default',
  property: 'this property’s reply voice',
  account: 'the account defaults',
}

/** Where an effective value comes from, in words. */
export function sourceLabel(source: string): string {
  const layer = LAYER_LABEL[source]
  if (layer !== undefined) return layer
  const [scenario, language, topic] = source.split('/')
  const scope = parseScope(scenario, language, topic)
  return scope === null ? 'another saved choice' : scopeLabel(scope)
}

function parseScope(
  scenario: string | undefined,
  language: string | undefined,
  topic: string | undefined,
): ScenarioScope | null {
  const situation = ALL_SITUATIONS.find((key) => key === scenario)
  const lang = SCENARIO_LANGUAGES.find((key) => key === language)
  const subject = SCENARIO_TOPIC_OPTIONS.find((key) => key === topic)
  if (situation === undefined || lang === undefined || subject === undefined) return null
  return { scenario: situation, language: lang, topic: subject }
}

/** The single language an example is shown in: the scope's own or the one picked for all. */
export function exampleGroup(
  scope: ScenarioScope,
  picked: BuiltinReplyVoiceLanguageGroup,
): BuiltinReplyVoiceLanguageGroup {
  return scope.language === 'all' ? picked : scope.language
}

export function writtenOf(scope: ScenarioScope): WrittenScenario | null {
  return isWrittenScenario(scope.scenario) ? scope.scenario : null
}

export function topicOf(scope: ScenarioScope): ScenarioTopic | null {
  return scope.topic === 'base' ? null : scope.topic
}

/** A situation's own saved row, if it has one. */
export function savedRow(state: ScenarioState, scope: ScenarioScope) {
  const key = scopeKey(scope)
  return state.rows.find((row) => scopeKey(row) === key)
}
