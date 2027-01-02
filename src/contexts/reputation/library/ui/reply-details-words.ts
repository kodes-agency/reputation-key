import { SCENARIO_LANGUAGE_LABEL } from '#/shared/reply-library/scenario-settings'
// The words a property admin reads for situations, languages and sources of a choice.
import {
  RATING_GROUPS,
  SCENARIO_LANGUAGES,
  SPLIT_STARS,
  type ScenarioField,
  type ScenarioScope,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import { SCENARIO_TOPICS, WRITTEN_SCENARIOS } from '#/shared/reply/reply-scenario-cases'

export type ScenarioLanguage = (typeof SCENARIO_LANGUAGES)[number]
export type DetailKind = VoiceDetail['kind']

export const SCENARIO_LABEL: Readonly<Record<ScenarioScope['scenario'], string>> = {
  serious: 'Serious concern',
  money: 'Billing dispute',
  complaint: 'Complaint',
  mixed: 'Mixed review',
  praise_with_issue: 'Praise with a small issue',
  praise: 'Praise',
  unclear: 'Unclear review',
  stars_1_2: '1–2 stars, no text',
  stars_3: '3 stars, no text',
  stars_4_5: '4–5 stars, no text',
  star_1: '1 star, no text',
  star_2: '2 stars, no text',
  star_4: '4 stars, no text',
  star_5: '5 stars, no text',
}

export const LANGUAGE_LABEL = SCENARIO_LANGUAGE_LABEL

const TOPIC_LABEL: Readonly<Record<ScenarioScope['topic'], string>> = {
  base: 'Any topic',
  parking: 'Parking',
  waiting_time: 'Waiting time',
  room_cleanliness: 'Room cleanliness',
}

export const KIND_LABEL: Readonly<Record<DetailKind, string>> = {
  signer: 'Signature',
  contact: 'Contact',
}

export const KIND_NOUN: Readonly<Record<DetailKind, string>> = {
  signer: 'signature',
  contact: 'contact',
}

export const IMPACT_FIELD_LABEL: Readonly<Record<ScenarioField | 'split', string>> = {
  mode: 'Writing style',
  register: 'Formality',
  detail: 'Level of detail',
  opening: 'Opening',
  order: 'Order',
  length: 'Length',
  variety: 'Varied wording',
  emojiMode: 'Emoji',
  useFirstName: 'Customer’s first name',
  namePlacement: 'Where the name goes',
  greeting: 'Greeting',
  contact: 'Contact',
  closing: 'Closing',
  signature: 'Signature',
  split: 'Separate star ratings',
}

const SCENARIO_ORDER: readonly ScenarioScope['scenario'][] = [
  ...WRITTEN_SCENARIOS,
  ...RATING_GROUPS,
  ...SPLIT_STARS,
]
const TOPIC_ORDER: readonly ScenarioScope['topic'][] = ['base', ...SCENARIO_TOPICS]

/** Case first, then language with All languages first, then topic. */
export function compareScopes(a: ScenarioScope, b: ScenarioScope): number {
  return (
    SCENARIO_ORDER.indexOf(a.scenario) - SCENARIO_ORDER.indexOf(b.scenario) ||
    SCENARIO_LANGUAGES.indexOf(a.language) - SCENARIO_LANGUAGES.indexOf(b.language) ||
    TOPIC_ORDER.indexOf(a.topic) - TOPIC_ORDER.indexOf(b.topic)
  )
}

/** Reads “Billing dispute · Spanish · Parking”. A topic is named only when it has one. */
export function scopeLabel(scope: ScenarioScope): string {
  return [
    SCENARIO_LABEL[scope.scenario],
    LANGUAGE_LABEL[scope.language],
    scope.topic === 'base' ? null : TOPIC_LABEL[scope.topic],
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

function scopeFromKey(key: string): ScenarioScope | null {
  const [scenario, language, topic, extra] = key.split('/')
  const found = SCENARIO_ORDER.find((value) => value === scenario)
  const tongue = SCENARIO_LANGUAGES.find((value) => value === language)
  const subject = TOPIC_ORDER.find((value) => value === topic)
  if (extra !== undefined || !found || !tongue || !subject) return null
  return { scenario: found, language: tongue, topic: subject }
}

const LAYER_LABEL: Readonly<Record<string, string>> = {
  builtin: 'Reputation Key default',
  property: 'This property’s reply voice',
  account: 'Account defaults',
}

/** Where a value comes from, from the source the comparison names. */
export function sourceLabel(source: string): string {
  const scope = scopeFromKey(source)
  if (scope) return `Set for ${scopeLabel(scope)}`
  return LAYER_LABEL[source] ?? 'Another saved setting'
}

const LANGUAGE_PREFIX: Readonly<Record<string, string>> = {
  en: 'English',
  es: 'Spanish',
  bg: 'Bulgarian',
}

/** The property's default reply language, from its full tag. */
export function languageTagLabel(tag: string): string {
  return LANGUAGE_PREFIX[tag.split('-')[0] ?? ''] ?? tag
}

export function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`
}
