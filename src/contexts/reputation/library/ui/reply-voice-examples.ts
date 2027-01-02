import { splitStar, starGroup } from '#/shared/reply/reply-scenario-cases'
import {
  manualExample,
  type ManualExample,
} from '#/shared/reply-library/scenario-examples'
import {
  RATING_GROUPS,
  SCENARIO_MODES,
  isWrittenScenario,
  scenarioOptions,
  scenarioRowSchema,
  scopeKey,
  type BodyStyle,
  type ScenarioMode,
  type ScenarioScope,
  type ScenarioSettings,
} from '#/shared/reply-library/scenario-settings'
import {
  modeChanges,
  resolveScenarioVoice,
  type ResolvedScenarioVoice,
  type ScenarioInput,
} from '#/shared/reply-library/scenario-voice'

/**
 * Manual examples for the three modes at one scope. Settings and setup show them before
 * a change is staged. Nothing here reads history, writes a setting or calls a model.
 */
export type CompareManualExamplesInput = {
  base: ScenarioInput
  propertyName: string
  scope: ScenarioScope
  explicit: ScenarioSettings
  second?: boolean
}

export type ModeExample = {
  mode: ScenarioMode
  set: ScenarioSettings
  example: ManualExample | null
  differences: readonly string[]
  error: string | null
}

export type SharedAnswer = { example: ManualExample; modes: readonly ScenarioMode[] }

export type TrialField = 'register' | 'opening' | 'detail'
export type ExampleTrial = {
  mode: ScenarioMode
  field: TrialField
  from: string
  to: string
  example: ManualExample
}

export type ManualExampleComparison = {
  modes: readonly ModeExample[]
  answers: readonly SharedAnswer[]
  trials: readonly ExampleTrial[]
}

type Context = {
  input: CompareManualExamplesInput
  example: ScenarioInput
  current: ResolvedScenarioVoice
}
type Tried =
  | { status: 'ready'; resolved: ResolvedScenarioVoice; example: ManualExample }
  | { status: 'invalid'; reason: string }
type ModeResult = { entry: ModeExample; resolved: ResolvedScenarioVoice | null }

const REGISTER_ORDER_FIRST = 'conversational'
const OPENING: Record<BodyStyle['opening'], string> = {
  regret: 'an apology',
  thanks: 'thanks',
  acknowledgement: 'an acknowledgement',
  neutral: 'a neutral line',
}

/** The case, star and topic the scope edits, shown for the review's language. */
function exampleInput(input: CompareManualExamplesInput): ScenarioInput {
  const { base, scope } = input
  return {
    state: base.state,
    voice: base.voice,
    rating: base.rating,
    scenario: base.scenario,
    topic: scope.topic === 'base' ? null : scope.topic,
    languageTag: base.languageTag,
    ...(base.includeContact === undefined ? {} : { includeContact: base.includeContact }),
    groupOnly: RATING_GROUPS.some((group) => group === scope.scenario),
  }
}

function scopeProblem(input: CompareManualExamplesInput, current: ResolvedScenarioVoice) {
  const { base, scope } = input
  const sameCase = isWrittenScenario(scope.scenario)
    ? base.scenario === scope.scenario
    : base.scenario === null &&
      (scope.scenario === starGroup(current.rating) ||
        scope.scenario === splitStar(current.rating))
  if (!sameCase) return 'This example is for a different kind of review.'
  if (scope.language !== 'all' && scope.language !== current.languageGroup)
    return 'This example is in a different language.'
  if (scope.topic !== 'base' && scope.topic !== base.topic)
    return 'This example is about a different topic.'
  return null
}

function tryChoices(context: Context, settings: ScenarioSettings): Tried {
  const { state } = context.example
  const key = scopeKey(context.input.scope)
  const saved = state.rows.find((row) => scopeKey(row) === key)
  const row = scenarioRowSchema.safeParse({
    ...context.input.scope,
    settings: { ...saved?.settings, ...settings },
  })
  if (!row.success)
    return {
      status: 'invalid',
      reason: row.error.issues[0]?.message ?? 'Invalid choice.',
    }
  const rows = [...state.rows.filter((item) => scopeKey(item) !== key), row.data]
  const resolved = resolveScenarioVoice({ ...context.example, state: { ...state, rows } })
  if (resolved.status !== 'ready') return resolved
  const example = manualExample({
    resolved,
    voice: context.input.base.voice,
    propertyName: context.input.propertyName,
    ...(context.input.second === undefined ? {} : { second: context.input.second }),
  })
  return { status: 'ready', resolved, example }
}

function words(length: BodyStyle['length']): string {
  return length.min === length.max
    ? `exactly ${length.min} words`
    : `${length.min} to ${length.max} words`
}

function styleDifferences(from: BodyStyle, to: BodyStyle): string[] {
  return [
    from.register !== to.register &&
      `Changes the wording from ${from.register} to ${to.register}.`,
    from.opening !== to.opening &&
      `Changes the opening from ${OPENING[from.opening]} to ${OPENING[to.opening]}.`,
    from.detail !== to.detail &&
      (to.detail === 'specific'
        ? 'Adds one specific point from the review.'
        : 'Keeps the reply brief, without a specific point.'),
    from.order !== to.order &&
      to.order !== null &&
      (to.order === 'praise_first'
        ? 'Puts the praise first.'
        : 'Puts the problem first.'),
    (from.length.min !== to.length.min || from.length.max !== to.length.max) &&
      `Changes the length from ${words(from.length)} to ${words(to.length)}.`,
    from.variety !== to.variety &&
      (to.variety
        ? 'Varies the opening between replies. This affects later replies.'
        : 'Stops varying the opening between replies. This affects later replies.'),
  ].filter((text): text is string => typeof text === 'string')
}

function partChange(name: string, from: unknown, to: unknown): string | false {
  if (JSON.stringify(from) === JSON.stringify(to)) return false
  if (from === null) return `Adds the ${name}.`
  return to === null ? `Leaves out the ${name}.` : `Changes the ${name}.`
}

/** What a mode would change compared with the currently approved instructions. */
function differences(from: ResolvedScenarioVoice, to: ResolvedScenarioVoice): string[] {
  return [
    ...styleDifferences(from.style, to.style),
    partChange('greeting', from.greeting, to.greeting),
    partChange(
      'contact line',
      from.contactId ?? from.contact,
      to.contactId ?? to.contact,
    ),
    partChange('closing', from.closing, to.closing),
    partChange('signature', from.signerId ?? from.signer, to.signerId ?? to.signer),
    from.emojiMode !== to.emojiMode &&
      (to.emojiMode === 'positive'
        ? 'Adds an emoji to happy replies.'
        : 'Leaves out emoji.'),
    from.useFirstName !== to.useFirstName &&
      (to.useFirstName
        ? 'Uses the customer’s first name.'
        : 'Leaves out the customer’s first name.'),
    from.namePlacement !== to.namePlacement &&
      (to.namePlacement === 'in_sentence'
        ? 'Puts the first name in the sentence.'
        : 'Puts the first name in the greeting.'),
  ].filter((text): text is string => typeof text === 'string')
}

function modeResult(context: Context, mode: ScenarioMode): ModeResult {
  const { explicit } = context.input
  const set = { ...explicit, ...modeChanges(mode, context.current, explicit) }
  const tried = tryChoices(context, set)
  if (tried.status !== 'ready')
    return {
      entry: { mode, set, example: null, differences: [], error: tried.reason },
      resolved: null,
    }
  return {
    entry: {
      mode,
      set,
      example: tried.example,
      differences: differences(context.current, tried.resolved),
      error: null,
    },
    resolved: tried.resolved,
  }
}

/** Identical complete replies are shown once, linked from every matching mode. */
function sharedAnswers(modes: readonly ModeExample[]): SharedAnswer[] {
  return modes.reduce<SharedAnswer[]>((answers, { mode, example }) => {
    if (example === null || !example.exact || example.reply === null) return answers
    const index = answers.findIndex((answer) => answer.example.reply === example.reply)
    if (index === -1) return [...answers, { example, modes: [mode] }]
    return answers.map((answer, position) =>
      position === index ? { ...answer, modes: [...answer.modes, mode] } : answer,
    )
  }, [])
}

type TrialValue = { field: TrialField; to: string; settings: ScenarioSettings }

function trialValues(resolved: ResolvedScenarioVoice): readonly TrialValue[] {
  const options = scenarioOptions(resolved.scope.scenario)
  const { style } = resolved
  const registers: readonly BodyStyle['register'][] = options.registers.includes(
    REGISTER_ORDER_FIRST,
  )
    ? [
        REGISTER_ORDER_FIRST,
        ...options.registers.filter((r) => r !== REGISTER_ORDER_FIRST),
      ]
    : options.registers
  return [
    ...registers
      .filter((to) => to !== style.register)
      .map((to) => ({ field: 'register' as const, to, settings: { register: to } })),
    ...options.openings
      .filter((to) => to !== style.opening)
      .map((to) => ({ field: 'opening' as const, to, settings: { opening: to } })),
    ...options.details
      .filter((to) => to !== style.detail)
      .map((to) => ({ field: 'detail' as const, to, settings: { detail: to } })),
  ]
}

/**
 * The first single-field change, in B's order, that gives a different reviewed body for
 * the same guest under the same length, parts and safeguards.
 */
function trialFor(context: Context, result: ModeResult): ExampleTrial | null {
  const { entry, resolved } = result
  if (resolved === null || entry.example === null) return null
  for (const { field, to, settings } of trialValues(resolved)) {
    const tried = tryChoices(context, { ...entry.set, ...settings })
    if (
      tried.status === 'ready' &&
      tried.resolved.style[field] === to &&
      tried.example.exact &&
      tried.example.body !== entry.example.body
    )
      return {
        mode: entry.mode,
        field,
        from: resolved.style[field],
        to,
        example: tried.example,
      }
  }
  return null
}

function refused(input: CompareManualExamplesInput, reason: string) {
  return {
    modes: SCENARIO_MODES.map((mode) => ({
      mode,
      set: { ...input.explicit, mode },
      example: null,
      differences: [],
      error: reason,
    })),
    answers: [],
    trials: [],
  }
}

export function compareManualExamples(
  input: CompareManualExamplesInput,
): ManualExampleComparison {
  const example = exampleInput(input)
  const current = resolveScenarioVoice(example)
  if (current.status !== 'ready') return refused(input, current.reason)
  const problem = scopeProblem(input, current)
  if (problem !== null) return refused(input, problem)
  const context: Context = { input, example, current }
  const results = SCENARIO_MODES.map((mode) => modeResult(context, mode))
  const modes = results.map((result) => result.entry)
  const answers = sharedAnswers(modes)
  const shared = new Set(
    answers.filter((answer) => answer.modes.length > 1).flatMap((answer) => answer.modes),
  )
  const trials = results
    .filter((result) => shared.has(result.entry.mode))
    .flatMap((result) => trialFor(context, result) ?? [])
  return { modes, answers, trials }
}
