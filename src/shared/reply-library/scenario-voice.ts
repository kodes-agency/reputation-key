import { parseCanonicalReplyLanguageTag } from '../reply-language-catalogue'
import {
  splitStar,
  starGroup,
  type ReplyScenario,
  type ScenarioTopic,
  type WrittenScenario,
} from '../reply/reply-scenario-cases'
import type { GreetingStyle, ReplyBand, ResolvedReplyVoice } from './reply-voice'
import {
  isBuiltinReplyVoiceLanguageGroup,
  type BuiltinReplyVoiceLanguageGroup,
} from './reply-voice-language-groups'
import {
  incompatibleOrder,
  scenarioOptions,
  scopeKey,
  type BodyStyle,
  type ScenarioField,
  type ScenarioMode,
  type ScenarioOptions,
  type ScenarioScope,
  type ScenarioSettings,
  type ScenarioState,
  type SignerForm,
} from './scenario-settings'

type ScenarioTone = 'professional' | 'friendly' | 'casual'

export type ScenarioInput = {
  state: ScenarioState
  voice: ResolvedReplyVoice
  rating: number
  scenario: WrittenScenario | null
  topic?: ScenarioTopic | null
  languageTag: string
  guestWords?: number
  tone?: ScenarioTone
  shorter?: number
  includeContact?: boolean
  groupOnly?: boolean
}

export type ResolvedScenarioVoice = {
  status: 'ready'
  scope: ScenarioScope
  languageTag: string
  languageGroup: BuiltinReplyVoiceLanguageGroup
  rating: number
  style: BodyStyle
  mode: ScenarioMode
  tone: ScenarioTone
  positive: boolean
  allowCelebration: boolean
  useFirstName: boolean
  namePlacement: 'greeting' | 'in_sentence'
  emojiMode: 'positive' | 'off'
  greeting: GreetingStyle | null
  closing: 'neutral' | 'return' | 'legacy' | null
  contact: string | null
  signer: SignerForm | 'team' | null
  contactId: string | null
  signerId: string | null
  sources: Record<ScenarioField, string>
}

type Invalid = { status: 'invalid'; reason: string }
type Layer = { key: string; settings: ScenarioSettings }
type Found<F extends ScenarioField> = {
  value: NonNullable<ScenarioSettings[F]>
  source: string
}
type Resolved<T> = { value: T; source: string }
type StyleField = keyof BodyStyle
type LanguageForms<T> = Partial<Record<BuiltinReplyVoiceLanguageGroup | 'all', T>>

const BUILTIN = 'builtin'
const MIN_STARS = 1
const MAX_STARS = 5
const CELEBRATION_STARS = 4
const SHORT_INPUT_WORDS = 8
const SHORT_INPUT_MIN = 5
const SHORTER_FLOOR = 8
const SHORTER_CEILING = 80
const TONE_REGISTER: Record<ScenarioTone, BodyStyle['register']> = {
  professional: 'formal',
  friendly: 'neutral',
  casual: 'conversational',
}
const REGISTER_TONE: Record<BodyStyle['register'], ScenarioTone> = {
  formal: 'professional',
  neutral: 'friendly',
  conversational: 'casual',
}
// The saved closing band each written case may reuse. Praise also accepts the
// built-in wording. Every other case keeps only a closing an admin saved.
const CLOSING_BAND: Record<WrittenScenario, ReplyBand> = {
  serious: 'negative',
  money: 'negative',
  complaint: 'negative',
  mixed: 'threeStar',
  unclear: 'threeStar',
  praise_with_issue: 'positiveText',
  praise: 'positiveText',
}

export function writtenScenarioBand(scenario: WrittenScenario): ReplyBand {
  return CLOSING_BAND[scenario]
}

function invalid(reason: string): Invalid {
  return { status: 'invalid', reason }
}

function lookup<F extends ScenarioField>(
  layers: readonly Layer[],
  field: F,
): Found<F> | null {
  for (const layer of layers) {
    const value = layer.settings[field]
    if (value != null) return { value, source: layer.key }
  }
  return null
}

type Context = {
  input: ScenarioInput
  layers: readonly Layer[]
  options: ScenarioOptions
  group: BuiltinReplyVoiceLanguageGroup
  allowCelebration: boolean
}

function effectiveScenario(input: ScenarioInput): ReplyScenario {
  if (input.scenario !== null) return input.scenario
  const group = starGroup(input.rating)
  const star = splitStar(input.rating)
  const split = group === 'stars_1_2' ? input.state.splitLow : input.state.splitHigh
  return star !== null && split && !input.groupOnly ? star : group
}

// Narrowest scope first. A topic comes before its case, the exact group before all languages
// and a split star before its group.
function scopeChain(input: ScenarioInput, scope: ScenarioScope): ScenarioScope[] {
  const languages = [scope.language, 'all'] as const
  const at = (
    scenario: ScenarioScope['scenario'],
    topic: ScenarioScope['topic'],
  ): ScenarioScope[] => languages.map((language) => ({ scenario, language, topic }))
  if (input.scenario !== null) {
    const base = at(input.scenario, 'base')
    return scope.topic === 'base' ? base : [...at(input.scenario, scope.topic), ...base]
  }
  const group = starGroup(input.rating)
  return scope.scenario === group
    ? at(group, 'base')
    : [...at(scope.scenario, 'base'), ...at(group, 'base')]
}

function layersFor(
  state: ScenarioState,
  chain: readonly ScenarioScope[],
): Layer[] | Invalid {
  const saved = new Map<string, ScenarioSettings>()
  for (const row of state.rows) {
    const key = scopeKey(row)
    if (saved.has(key))
      return invalid('Two saved choices cover the same situation. Remove one of them.')
    saved.set(key, row.settings)
  }
  return chain.flatMap((scope) => {
    const key = scopeKey(scope)
    const settings = saved.get(key)
    return settings === undefined ? [] : [{ key, settings }]
  })
}

function resolveOpeningAndOrder(
  context: Context,
):
  | { opening: Resolved<BodyStyle['opening']>; order: Resolved<BodyStyle['order']> }
  | Invalid {
  const { layers, options } = context
  const foundOpening = lookup(layers, 'opening')
  const foundOrder = options.orders.length > 0 ? lookup(layers, 'order') : null
  if (
    foundOpening !== null &&
    foundOrder !== null &&
    incompatibleOrder(foundOpening.value, foundOrder.value)
  )
    return invalid(
      'The saved opening and order do not fit together. Choose them together.',
    )
  const opening = foundOpening ?? {
    value: firstOpening(options, foundOrder?.value ?? null),
    source: BUILTIN,
  }
  const order = foundOrder ?? {
    value: firstOrder(options, opening.value),
    source: BUILTIN,
  }
  return { opening, order }
}

function firstOpening(
  options: ScenarioOptions,
  order: BodyStyle['order'],
): BodyStyle['opening'] {
  return (
    options.openings.find((item) => !incompatibleOrder(item, order)) ??
    options.openings[0]!
  )
}

function firstOrder(
  options: ScenarioOptions,
  opening: BodyStyle['opening'],
): BodyStyle['order'] {
  return (
    options.orders.find((item) => !incompatibleOrder(opening, item)) ??
    options.orders[0] ??
    null
  )
}

function resolveLength(context: Context): Resolved<BodyStyle['length']> | Invalid {
  const { input, layers, options } = context
  const found = lookup(layers, 'length')
  let length = found?.value ?? options.length
  const shortInput =
    found === null &&
    input.scenario !== null &&
    input.guestWords !== undefined &&
    input.guestWords <= SHORT_INPUT_WORDS
  if (shortInput) length = { ...length, min: Math.min(length.min, SHORT_INPUT_MIN) }
  if (input.shorter !== undefined) {
    if (!Number.isInteger(input.shorter) || input.shorter < 1)
      return invalid('A shorter reply needs a whole number of words.')
    const cap = Math.min(
      Math.max(input.shorter, SHORTER_FLOOR),
      SHORTER_CEILING,
      length.max,
    )
    length = { min: Math.min(length.min, cap), max: cap }
  }
  return { value: length, source: found?.source ?? BUILTIN }
}

function resolveStyle(
  context: Context,
):
  | { style: BodyStyle; tone: ScenarioTone; sources: Record<StyleField, string> }
  | Invalid {
  const { input, layers, options } = context
  const register = lookup(layers, 'register') ?? {
    value: options.registers[0]!,
    source: BUILTIN,
  }
  const detail = lookup(layers, 'detail') ?? {
    value: options.details[0]!,
    source: BUILTIN,
  }
  const variety = lookup(layers, 'variety') ?? { value: false, source: BUILTIN }
  const sequence = resolveOpeningAndOrder(context)
  if ('status' in sequence) return sequence
  const length = resolveLength(context)
  if ('status' in length) return length
  const requested = input.tone === undefined ? register.value : TONE_REGISTER[input.tone]
  if (!options.registers.includes(requested))
    return invalid(
      'This tone is not available for this kind of review. Choose another tone.',
    )
  return {
    style: {
      register: requested,
      detail: detail.value,
      opening: sequence.opening.value,
      order: sequence.order.value,
      length: length.value,
      variety: variety.value,
    },
    tone: input.tone ?? REGISTER_TONE[requested],
    sources: {
      register: register.source,
      detail: detail.source,
      opening: sequence.opening.source,
      order: sequence.order.source,
      length: length.source,
      variety: variety.source,
    },
  }
}

function resolveGreeting(context: Context): Resolved<GreetingStyle | null> {
  const found = lookup(context.layers, 'greeting')
  if (found !== null)
    return {
      value: found.value.action === 'use' ? found.value.value : null,
      source: found.source,
    }
  const legacy = context.input.voice.greetingStyle
  return {
    value: legacy.value[context.options.positive ? 'positive' : 'negative'],
    source: legacy.source,
  }
}

function resolveNameAndEmoji(context: Context) {
  const { input, layers, options, allowCelebration } = context
  const voice = input.voice
  const placement = lookup(layers, 'namePlacement') ?? {
    value: 'greeting' as const,
    source: BUILTIN,
  }
  const named = lookup(layers, 'useFirstName') ?? voice.useFirstName
  const emoji = lookup(layers, 'emojiMode') ?? voice.emojiMode
  // An in-sentence name needs a celebrating reply without privacy mode. Otherwise the reply stays unnamed.
  const nameAllowed =
    options.allowName &&
    (placement.value === 'greeting' || (allowCelebration && !voice.privacyMode.value))
  const useFirstName =
    named.value && !nameAllowed ? { value: false, source: BUILTIN } : named
  const emojiMode =
    emoji.value === 'positive' && !allowCelebration
      ? { value: 'off' as const, source: BUILTIN }
      : emoji
  return { placement, useFirstName, emojiMode }
}

function resolveClosing(context: Context): Resolved<ResolvedScenarioVoice['closing']> {
  const { input, layers, group, allowCelebration } = context
  const found = lookup(layers, 'closing')
  if (found !== null) {
    if (found.value.action === 'omit') return { value: null, source: found.source }
    if (found.value.value === 'return' && !allowCelebration)
      return { value: null, source: BUILTIN }
    return { value: found.value.value, source: found.source }
  }
  // A rating alone gives no evidence of a visit, so it closes only by explicit choice.
  if (input.scenario === null) return { value: null, source: BUILTIN }
  const band = writtenScenarioBand(input.scenario)
  if (band === 'positiveText' && input.rating < CELEBRATION_STARS)
    return { value: null, source: BUILTIN }
  const legacy = input.voice.localized[group].closings[band]
  const usable = legacy.source !== BUILTIN || input.scenario === 'praise'
  if (!usable) return { value: null, source: BUILTIN }
  return { value: legacy.value.length > 0 ? 'legacy' : null, source: legacy.source }
}

// The exact language group first, then a form confirmed for all languages. Never another language.
function formFor<T>(
  forms: LanguageForms<T>,
  group: BuiltinReplyVoiceLanguageGroup,
): T | null {
  return forms[group] ?? forms.all ?? null
}

function contactForm(context: Context, id: string): string | null {
  const entry = context.input.state.details.find(
    (detail) => detail.kind === 'contact' && detail.id === id,
  )
  return entry?.kind === 'contact' ? formFor(entry.forms, context.group) : null
}

function signerForm(context: Context, id: string): SignerForm | null {
  const entry = context.input.state.details.find(
    (detail) => detail.kind === 'signer' && detail.id === id,
  )
  return entry?.kind === 'signer' ? formFor(entry.forms, context.group) : null
}

// A legacy invitation keeps its original stars: one and two when the case starts it on,
// three only when included. Four and five stars never inherit one.
function legacyContactAllowed(context: Context): boolean {
  const { input, options } = context
  if (input.rating <= 2) return options.contactIfSet
  if (input.rating === 3)
    return options.contactIfSet
      ? input.includeContact !== false
      : input.includeContact === true
  return false
}

function resolveContact(
  context: Context,
): Resolved<{ text: string | null; id: string | null }> | Invalid {
  const found = lookup(context.layers, 'contact')
  if (found !== null) {
    if (found.value.action === 'omit')
      return { value: { text: null, id: null }, source: found.source }
    const text = contactForm(context, found.value.value)
    if (text === null)
      return invalid(
        'The contact chosen for this reply is not available in this language. Choose another contact or leave it out.',
      )
    return { value: { text, id: found.value.value }, source: found.source }
  }
  if (!legacyContactAllowed(context))
    return { value: { text: null, id: null }, source: BUILTIN }
  const legacy = context.input.voice.contact
  return {
    value: { text: legacy.value?.trim() || null, id: null },
    source: legacy.source,
  }
}

// A legacy signer and title keep their original ceiling of three stars and negative cases.
function legacySigner(context: Context): Resolved<SignerForm | 'team'> {
  const { input, options } = context
  const name = input.voice.signerName.value?.trim()
  if (options.positive || input.rating > 3 || !name)
    return { value: 'team', source: BUILTIN }
  const title = input.voice.signerTitle.value?.trim()
  return {
    value: title ? { name, title } : { name },
    source: input.voice.signerName.source,
  }
}

function resolveSigner(
  context: Context,
): Resolved<{ form: SignerForm | 'team' | null; id: string | null }> | Invalid {
  const found = lookup(context.layers, 'signature')
  if (found === null) {
    const legacy = legacySigner(context)
    return { value: { form: legacy.value, id: null }, source: legacy.source }
  }
  if (found.value.action === 'omit')
    return { value: { form: null, id: null }, source: found.source }
  const form = signerForm(context, found.value.value)
  if (form === null)
    return invalid(
      'The signature chosen for this reply is not available in this language. Choose another signature or leave it out.',
    )
  return { value: { form, id: found.value.value }, source: found.source }
}

function parseInput(
  input: ScenarioInput,
): { scope: ScenarioScope; group: BuiltinReplyVoiceLanguageGroup } | Invalid {
  const language = parseCanonicalReplyLanguageTag(input.languageTag)
  if (language === null || !isBuiltinReplyVoiceLanguageGroup(language.templateGroup))
    return invalid('Saved reply choices are not available for this review language.')
  if (
    !Number.isInteger(input.rating) ||
    input.rating < MIN_STARS ||
    input.rating > MAX_STARS
  )
    return invalid('A rating must be a whole number of stars from one to five.')
  const topic = input.topic ?? null
  if (topic !== null && input.scenario === null)
    return invalid('Only written reviews can have a topic.')
  const group = language.templateGroup
  return {
    group,
    scope: {
      scenario: effectiveScenario(input),
      language: group,
      topic: topic ?? 'base',
    },
  }
}

export function resolveScenarioVoice(
  input: ScenarioInput,
): ResolvedScenarioVoice | Invalid {
  const parsed = parseInput(input)
  if ('status' in parsed) return parsed
  const { scope, group } = parsed
  const layers = layersFor(input.state, scopeChain(input, scope))
  if ('status' in layers) return layers
  const options = scenarioOptions(scope.scenario)
  const allowCelebration = options.allowCelebration && input.rating >= CELEBRATION_STARS
  const context: Context = { input, layers, options, group, allowCelebration }
  const body = resolveStyle(context)
  if ('status' in body) return body
  const contact = resolveContact(context)
  if ('status' in contact) return contact
  const signer = resolveSigner(context)
  if ('status' in signer) return signer
  const mode = lookup(layers, 'mode') ?? { value: 'new_style' as const, source: BUILTIN }
  const greeting = resolveGreeting(context)
  const closing = resolveClosing(context)
  const { placement, useFirstName, emojiMode } = resolveNameAndEmoji(context)
  return {
    status: 'ready',
    scope,
    languageTag: input.languageTag,
    languageGroup: group,
    rating: input.rating,
    style: body.style,
    mode: mode.value,
    tone: body.tone,
    positive: options.positive,
    allowCelebration,
    useFirstName: useFirstName.value,
    namePlacement: placement.value,
    emojiMode: emojiMode.value,
    greeting: greeting.value,
    closing: closing.value,
    contact: contact.value.text,
    signer: signer.value.form,
    contactId: contact.value.id,
    signerId: signer.value.id,
    sources: {
      ...body.sources,
      mode: mode.source,
      useFirstName: useFirstName.source,
      namePlacement: placement.source,
      emojiMode: emojiMode.source,
      greeting: greeting.source,
      closing: closing.source,
      contact: contact.source,
      signature: signer.source,
    },
  }
}

type StyleProposal = Partial<Omit<BodyStyle, 'order'>> & {
  order?: NonNullable<BodyStyle['order']> | null
}

function proposedStyle(
  mode: ScenarioMode,
  current: ResolvedScenarioVoice,
  explicit: ScenarioSettings,
): StyleProposal {
  const options = scenarioOptions(current.scope.scenario)
  if (mode === 'close_match') return {}
  if (mode === 'refine')
    return {
      detail: options.details.includes('specific') ? 'specific' : undefined,
      variety: true,
    }
  const opening = explicit.opening ?? firstOpening(options, explicit.order ?? null)
  return {
    register: options.registers[0],
    detail: options.details[0],
    opening,
    order: explicit.order ?? firstOrder(options, opening),
    length: options.length,
    variety: false,
  }
}

function differs<T>(proposed: T | null | undefined, current: T | null): proposed is T {
  if (proposed == null) return false
  if (typeof proposed === 'object' && typeof current === 'object' && current !== null)
    return JSON.stringify(proposed) !== JSON.stringify(current)
  return proposed !== current
}

/**
 * The visible change set for choosing a mode at one scope. Close match keeps the current
 * choices, Refine adds specific detail and variety, New style starts from the product
 * defaults. Explicit edits, omitted parts and directory references are never touched.
 * Pass a current voice resolved without one-time tone or length requests.
 */
export function modeChanges(
  mode: ScenarioMode,
  current: ResolvedScenarioVoice,
  explicit: ScenarioSettings,
): ScenarioSettings {
  const target = proposedStyle(mode, current, explicit)
  const style = current.style
  const open = (field: StyleField) => explicit[field] === undefined
  return {
    mode,
    ...(open('register') && differs(target.register, style.register)
      ? { register: target.register }
      : {}),
    ...(open('detail') && differs(target.detail, style.detail)
      ? { detail: target.detail }
      : {}),
    ...(open('opening') && differs(target.opening, style.opening)
      ? { opening: target.opening }
      : {}),
    ...(open('order') && differs(target.order, style.order)
      ? { order: target.order }
      : {}),
    ...(open('length') && differs(target.length, style.length)
      ? { length: target.length }
      : {}),
    ...(open('variety') && differs(target.variety, style.variety)
      ? { variety: target.variety }
      : {}),
  }
}
