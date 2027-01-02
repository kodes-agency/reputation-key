import { BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS } from '#/shared/reply-library/reply-voice-language-groups'
import {
  scenarioOptions,
  type ScenarioField,
  type ScenarioMode,
  type ScenarioScope,
  type ScenarioState,
  type SignerForm,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import type { ResolvedScenarioVoice } from '#/shared/reply-library/scenario-voice'
import { scopeDraft, type ScenarioDraft } from './reply-scenario-model'
import { savedRow, sourceLabel } from './reply-scenario-situations'

export type FieldSection = 'writing' | 'name' | 'parts'

export type FieldChoice = Readonly<{ value: string; label: string }>

/** How a field stands at the selected situation, in words. */
export type FieldView = Readonly<{
  field: ScenarioField
  label: string
  section: FieldSection
  /** Saved at this situation itself. */
  direct: boolean
  /** The admin's unsaved work: their own value, a return to inherited, or a mode proposal. */
  pending: 'changed' | 'reset' | 'proposed' | null
  value: string
  source: string
  /** What the situation follows when it has no value of its own. */
  inherited: string
  inheritedSource: string
}>

export const MODE_LABEL: Readonly<Record<ScenarioMode, string>> = {
  close_match: 'Close match',
  refine: 'Refine',
  new_style: 'New style',
}

export const MODE_DESCRIPTION: Readonly<Record<ScenarioMode, string>> = {
  close_match: 'Keeps your current choices and structure.',
  refine: 'Keeps your choices and adds one safe detail and varied openings.',
  new_style: 'Starts again from the recommended choices for this situation.',
}

export const FIELD_LABEL: Readonly<Record<ScenarioField, string>> = {
  mode: 'Starting point',
  register: 'Tone of voice',
  detail: 'Level of detail',
  opening: 'First sentence',
  order: 'Order',
  length: 'Length of the main text',
  variety: 'Vary the first sentence',
  emojiMode: 'Emoji',
  useFirstName: 'Customer’s first name',
  namePlacement: 'Where the name goes',
  greeting: 'Greeting',
  contact: 'Contact',
  closing: 'Closing line',
  signature: 'Signature',
}

const SECTION: Readonly<Record<ScenarioField, FieldSection>> = {
  mode: 'writing',
  register: 'writing',
  detail: 'writing',
  opening: 'writing',
  order: 'writing',
  length: 'writing',
  variety: 'writing',
  useFirstName: 'name',
  namePlacement: 'name',
  emojiMode: 'name',
  greeting: 'name',
  contact: 'parts',
  closing: 'parts',
  signature: 'parts',
}

const FIELD_ORDER: readonly ScenarioField[] = [
  'register',
  'detail',
  'opening',
  'order',
  'length',
  'variety',
  'greeting',
  'useFirstName',
  'namePlacement',
  'emojiMode',
  'contact',
  'closing',
  'signature',
]

const WORDS: Readonly<Record<string, string>> = {
  formal: 'Formal',
  neutral: 'Neutral',
  conversational: 'Conversational',
  brief: 'Brief',
  specific: 'Specific',
  thanks: 'Thanks',
  acknowledgement: 'Acknowledgement',
  regret: 'Regret',
  issue_first: 'Issue first',
  praise_first: 'Praise first',
  hi: 'Hi',
  hello: 'Hello',
  dear: 'Dear',
  greeting: 'In the greeting',
  in_sentence: 'In a sentence',
  positive: 'On for positive replies',
  off: 'Off',
  return: 'Invite another visit',
  legacy: 'Your saved closing wording',
}

export function choiceWord(value: string): string {
  return Object.hasOwn(WORDS, value) ? (WORDS[value] ?? value) : value
}

function signerWords(form: SignerForm | 'team' | null): string {
  if (form === null) return 'Left out'
  if (form === 'team') return 'Team signature'
  return [form.name, form.title, form.team].filter(Boolean).join(', ')
}

/** The effective value of a field in words. */
function valueWords(field: ScenarioField, voice: ResolvedScenarioVoice): string {
  switch (field) {
    case 'mode':
      return MODE_LABEL[voice.mode]
    case 'length':
      return `${voice.style.length.min}–${voice.style.length.max} words`
    case 'variety':
      return voice.style.variety ? 'On' : 'Off'
    case 'order':
      return voice.style.order === null ? 'Not used' : choiceWord(voice.style.order)
    case 'register':
    case 'detail':
    case 'opening':
      return choiceWord(voice.style[field])
    case 'useFirstName':
      return voice.useFirstName ? 'Used' : 'Not used'
    case 'namePlacement':
      return choiceWord(voice.namePlacement)
    case 'emojiMode':
      return choiceWord(voice.emojiMode)
    case 'greeting':
      return voice.greeting === null ? 'Left out' : choiceWord(voice.greeting)
    case 'closing':
      return voice.closing === null ? 'Left out' : choiceWord(voice.closing)
    case 'contact':
      return voice.contact ?? 'Left out'
    case 'signature':
      return signerWords(voice.signer)
  }
}

/** Whether a field can be chosen in this situation. Others are never sent. */
export function fieldAvailable(field: ScenarioField, scope: ScenarioScope): boolean {
  const options = scenarioOptions(scope.scenario)
  switch (field) {
    case 'order':
      return options.orders.length > 1
    case 'useFirstName':
      return options.allowName
    case 'namePlacement':
      return options.allowName && options.allowCelebration
    case 'emojiMode':
      return options.allowCelebration
    default:
      return true
  }
}

/** The fixed choices a field offers here. Details are listed by `detailChoices`. */
export function fieldChoices(
  field: ScenarioField,
  scope: ScenarioScope,
): readonly FieldChoice[] {
  const options = scenarioOptions(scope.scenario)
  const list = (values: readonly string[]) =>
    values.map((value) => ({ value, label: choiceWord(value) }))
  switch (field) {
    case 'register':
      return list(options.registers)
    case 'detail':
      return list(options.details)
    case 'opening':
      return list(options.openings)
    case 'order':
      return list(options.orders)
    case 'greeting':
      return [...list(['hi', 'hello', 'dear']), { value: 'omit', label: 'Leave out' }]
    case 'closing':
      return [
        { value: 'neutral', label: 'Neutral closing' },
        ...(scope.scenario === 'praise' ? list(['return']) : []),
        { value: 'omit', label: 'Leave out' },
      ]
    case 'namePlacement':
      return list(['greeting', 'in_sentence'])
    case 'emojiMode':
      return list(['positive', 'off'])
    default:
      return []
  }
}

function coversScope(detail: VoiceDetail, scope: ScenarioScope): boolean {
  const languages =
    scope.language === 'all' ? BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS : [scope.language]
  const forms: Partial<Record<string, unknown>> = detail.forms
  return languages.every(
    (language) => forms[language] !== undefined || forms.all !== undefined,
  )
}

/** Confirmed contacts or signers usable in every language this situation covers. */
export function detailChoices(
  state: ScenarioState,
  kind: VoiceDetail['kind'],
  scope: ScenarioScope,
): readonly FieldChoice[] {
  return state.details
    .filter((detail) => detail.kind === kind && coversScope(detail, scope))
    .map((detail) => ({ value: detail.id, label: detail.label }))
}

function pendingOf(
  draft: ScenarioDraft,
  scope: ScenarioScope,
  field: ScenarioField,
): FieldView['pending'] {
  const item = scopeDraft(draft, scope)
  if (Object.hasOwn(item.set, field)) return 'changed'
  if (item.reset.includes(field)) return 'reset'
  if (item.mode !== null && Object.hasOwn(item.mode.proposed, field)) return 'proposed'
  return null
}

type ViewInput = Readonly<{
  state: ScenarioState
  draft: ScenarioDraft
  scope: ScenarioScope
  effective: ResolvedScenarioVoice
  inherited: ResolvedScenarioVoice
}>

/** Every field this situation offers, with its direct or inherited value. */
export function fieldViews({
  state,
  draft,
  scope,
  effective,
  inherited,
}: ViewInput): readonly FieldView[] {
  const saved = savedRow(state, scope)?.settings ?? {}
  return FIELD_ORDER.filter((field) => fieldAvailable(field, scope)).map((field) => ({
    field,
    label: FIELD_LABEL[field],
    section: SECTION[field],
    direct: saved[field] !== undefined,
    pending: pendingOf(draft, scope, field),
    value: valueWords(field, effective),
    source: sourceLabel(effective.sources[field]),
    inherited: valueWords(field, inherited),
    inheritedSource: sourceLabel(inherited.sources[field]),
  }))
}
